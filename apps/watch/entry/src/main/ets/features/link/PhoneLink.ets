/** The watch's connection to the paired phone, on top of the BLE GATT server. */
import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { BleGattServerListener, BleGattServerService } from '../ble/BleGattServerService';
import { BackgroundLink } from './BackgroundLink';
import {
  DayInfo,
  encodeFrames,
  FoodLog,
  FrameAssembler,
  LiveReps,
  SharedSession,
  SyncMessage,
  MAX_HELLO_CHARS,
  SYNC_VERSION,
  WorkoutPlan,
} from './SyncProtocol';

const TAG: string = 'PhoneLink';
/** How long a session or food message waits for the phone's ack, doubling on each try. */
const ACK_MS: number = 2000;
const ACK_MAX_MS: number = 30000;
/** The `@ohos.bluetooth` error code for Bluetooth turned off. */
const BLUETOOTH_DISABLED: number = 2900003;

interface Awaiting {
  id: number;
  due: number;
  tries: number;
}

export enum LinkState {
  OFF,
  /** Advertising, or connected to a phone that has not said hello. */
  SEARCHING,
  /** A new phone is waiting for the wearer to allow it. */
  APPROVAL,
  CONNECTED,
}

export interface PhoneLinkHandlers {
  /** The paired phone's ID; empty when the watch is not paired. */
  allowedPhone: () => string;
  /** Pairs with this phone, or updates the paired one's name. */
  allowPhone: (phone: string, name: string) => void;
  watchId: () => string;
  /** The phone is ready to receive. */
  onReady: () => void;
  /** The key of the phone's plan the watch holds, or empty. */
  planKey: () => string;
  onPlan: (plan: WorkoutPlan, key: string) => void;
  onSession: (session: SharedSession) => void;
  /** A hand edit of the count on the phone; not acked, the phone sends it again after a drop. */
  onReps: (live: LiveReps) => void;
  onDay: (day: DayInfo) => void;
  /** The phone never acked the latest 'session' or 'food' message: send that kind again. */
  onUnconfirmed: (kind: string) => void;
}

@ObservedV2
export class PhoneLink {
  @Trace state: LinkState = LinkState.OFF;
  /** The name the current phone gave itself; empty if it gave none. */
  @Trace phoneName: string = '';
  /** Bluetooth was off when the link last tried to start; the next start tries again. */
  @Trace bluetoothOff: boolean = false;
  private handlers: PhoneLinkHandlers | undefined = undefined;
  private service: BleGattServerService | undefined = undefined;
  private readonly background: BackgroundLink = new BackgroundLink();
  private assembler: FrameAssembler = new FrameAssembler();
  private deviceId: string = '';
  private pendingPhone: string = '';
  private messageId: number = 0;
  /** Frames go out one at a time, in order. */
  private sending: Promise<void> = Promise.resolve();
  /** The latest session and food message the phone has not acked yet. */
  private awaiting: Map<string, Awaiting> = new Map<string, Awaiting>();
  /** Tries so far for a kind being sent again, so the wait keeps doubling. */
  private retryTries: Map<string, number> = new Map<string, number>();
  private ackTimer: number = -1;

  start(context: common.UIAbilityContext, handlers: PhoneLinkHandlers): void {
    if (this.service) {
      return;
    }
    this.handlers = handlers;
    this.bluetoothOff = false;
    const listener: BleGattServerListener = {
      onStatus: (text: string): void => {
        // The service has given up after an error: start() tries again.
        if (text.startsWith('Adv Err') || text.startsWith('BLE Err')) {
          this.stop();
          this.bluetoothOff = text.endsWith(`: ${BLUETOOTH_DISABLED}`);
        }
      },
      onConnection: (deviceId: string): void => this.onConnection(deviceId),
      onReceived: (text: string): void => this.onFrame(text),
    };
    this.service = new BleGattServerService(listener);
    this.state = LinkState.SEARCHING;
    this.service.start(context);
    // The service may have failed at once and stopped the link again.
    if (this.service) {
      this.background.start(context);
    }
  }

  stop(): void {
    const service = this.service;
    this.service = undefined;
    service?.stop();
    this.background.stop();
    this.forgetAcks();
    this.deviceId = '';
    this.pendingPhone = '';
    this.phoneName = '';
    this.state = LinkState.OFF;
  }

  /** The wearer's answer to "Pair phone?". */
  allow(): void {
    if (this.state !== LinkState.APPROVAL) {
      return;
    }
    this.accept(this.pendingPhone);
  }

  /**
   * Drops the current phone after the wearer unpaired it. A connected one is told, so it stops
   * connecting; one out of reach is asked about like a new phone when it comes back.
   */
  unpair(): void {
    if (this.state !== LinkState.CONNECTED) {
      return;
    }
    this.forgetAcks();
    this.phoneName = '';
    this.state = LinkState.SEARCHING;
    this.welcome(false, 'unpaired');
  }

  reject(): void {
    if (this.state === LinkState.APPROVAL) {
      this.pendingPhone = '';
      this.state = LinkState.SEARCHING;
    }
  }

  /** Resolves false if the session did not go out, so the caller can send it again. */
  sendSession(session: SharedSession): Promise<boolean> {
    return this.state === LinkState.CONNECTED
      ? this.send({ t: 'session', session: session })
      : Promise.resolve(false);
  }

  /** Resolves false if the count did not go out. */
  sendReps(live: LiveReps): Promise<boolean> {
    return this.state === LinkState.CONNECTED
      ? this.send({ t: 'reps', live: live })
      : Promise.resolve(false);
  }

  sendFood(logs: FoodLog[]): void {
    if (this.state === LinkState.CONNECTED) {
      this.send({ t: 'food', logs: logs });
    }
  }

  private accept(phone: string): void {
    this.handlers?.allowPhone(phone, this.phoneName);
    this.pendingPhone = '';
    this.state = LinkState.CONNECTED;
    this.welcome(true);
    this.handlers?.onReady();
  }

  private welcome(ok: boolean, refused?: string): void {
    this.send({
      t: 'welcome',
      v: SYNC_VERSION,
      ok: ok,
      key: ok ? (this.handlers?.planKey() ?? '') : '',
      watch: this.handlers?.watchId() ?? '',
      refused: refused,
    });
  }

  private onConnection(deviceId: string): void {
    if (deviceId === this.deviceId) {
      return;
    }
    this.deviceId = deviceId;
    this.assembler = new FrameAssembler();
    this.forgetAcks();
    this.pendingPhone = '';
    this.phoneName = '';
    if (this.service) {
      this.state = LinkState.SEARCHING;
    }
  }

  private onFrame(text: string): void {
    // A phone not yet allowed gets only as many bytes decoded as a hello takes: the watch's
    // protobuf.js has no limit on how deeply nested the input may be.
    const message =
      this.state === LinkState.CONNECTED
        ? this.assembler.push(text)
        : this.assembler.push(text, MAX_HELLO_CHARS);
    if (!message || !this.handlers) {
      return;
    }
    // With the phone's own timing log, shows how long each message takes on the device.
    hilog.info(0x0000, TAG, 'got %{public}s', message.t);
    if (message.t === 'hello') {
      const phone = message.phone as string;
      if (message.v !== SYNC_VERSION) {
        // The welcome tells the phone which version this watch runs.
        this.state = LinkState.SEARCHING;
        this.welcome(false);
        return;
      }
      this.phoneName = typeof message.name === 'string' ? message.name.slice(0, 40) : '';
      const paired = this.handlers.allowedPhone();
      if (phone === paired) {
        this.accept(phone);
      } else if (paired !== '') {
        // Pairing with another phone starts with the wearer unpairing this one.
        this.state = LinkState.SEARCHING;
        this.welcome(false, 'paired-elsewhere');
      } else {
        this.pendingPhone = phone;
        this.state = LinkState.APPROVAL;
        this.welcome(false);
      }
    } else if (this.state !== LinkState.CONNECTED) {
      // Nothing else is accepted from a phone that has not been allowed.
      return;
    } else if (message.t === 'ack') {
      this.onAck(message.id as number);
    } else if (message.t === 'plan') {
      this.ack();
      this.handlers.onPlan(message.plan as WorkoutPlan, message.key ?? '');
    } else if (message.t === 'session') {
      this.ack();
      this.handlers.onSession(message.session as SharedSession);
    } else if (message.t === 'day') {
      this.ack();
      this.handlers.onDay(message.day as DayInfo);
    } else if (message.t === 'reps') {
      this.handlers.onReps(message.live as LiveReps);
    }
  }

  /** Tells the phone that the message just put together arrived. */
  private ack(): void {
    this.send({ t: 'ack', id: this.assembler.lastId });
  }

  private onAck(id: number): void {
    this.awaiting.forEach((entry: Awaiting, kind: string) => {
      if (entry.id === id) {
        this.awaiting.delete(kind);
        this.retryTries.delete(kind);
      }
    });
  }

  /** Waits for the phone to ack the message just sent, if it is one the phone acks. */
  private awaitAck(kind: string, id: number): void {
    if (kind !== 'session' && kind !== 'food') {
      return;
    }
    const tries = this.retryTries.get(kind) ?? 0;
    this.retryTries.delete(kind);
    const entry: Awaiting = {
      id: id % 1000,
      due: Date.now() + Math.min(ACK_MAX_MS, ACK_MS * Math.pow(2, tries)),
      tries: tries,
    };
    this.awaiting.set(kind, entry);
    this.scheduleAckCheck();
  }

  private scheduleAckCheck(): void {
    clearTimeout(this.ackTimer);
    this.ackTimer = -1;
    let due = Number.POSITIVE_INFINITY;
    this.awaiting.forEach((entry: Awaiting) => {
      due = Math.min(due, entry.due);
    });
    if (Number.isFinite(due)) {
      this.ackTimer = setTimeout(() => this.checkAcks(), Math.max(0, due - Date.now()));
    }
  }

  /** The page sends the current state again on its next tick. */
  private checkAcks(): void {
    if (this.state !== LinkState.CONNECTED || !this.handlers) {
      return;
    }
    const now = Date.now();
    const late: string[] = [];
    this.awaiting.forEach((entry: Awaiting, kind: string) => {
      if (entry.due <= now) {
        late.push(kind);
        this.retryTries.set(kind, entry.tries + 1);
      }
    });
    late.forEach((kind: string) => {
      this.awaiting.delete(kind);
      hilog.warn(0x0000, TAG, 'no ack for %{public}s', kind);
      this.handlers?.onUnconfirmed(kind);
    });
    this.scheduleAckCheck();
  }

  private forgetAcks(): void {
    clearTimeout(this.ackTimer);
    this.ackTimer = -1;
    this.awaiting.clear();
    this.retryTries.clear();
  }

  private send(message: SyncMessage): Promise<boolean> {
    const service = this.service;
    if (!service) {
      return Promise.resolve(false);
    }
    this.messageId++;
    const id = this.messageId;
    const frames = encodeFrames(message, service.getEffectiveMaxPayload(), id);
    const sent = this.sending.then(async (): Promise<boolean> => {
      for (const frame of frames) {
        if (!(await service.sendFrame(frame))) {
          hilog.warn(0x0000, TAG, 'send failed: %{public}s', message.t);
          return false;
        }
      }
      this.awaitAck(message.t, id);
      return true;
    });
    this.sending = sent.then((): void => {});
    return sent;
  }
}
