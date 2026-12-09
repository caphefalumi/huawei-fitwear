import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { BleGattServerListener, BleGattServerService } from '../ble/BleGattServerService';
import { BackgroundLink } from './BackgroundLink';
import {
  Channel,
  KeyPair,
  bytesToHex,
  establish,
  hexToKey,
  matchesCommitment,
  newKeyPair,
} from './SecureLink';
import {
  DayInfo,
  encodeBody,
  FoodLog,
  FrameAssembler,
  HeartRateBatch,
  LiveReps,
  SharedSession,
  SyncMessage,
  MAX_HELLO_CHARS,
  splitFrames,
  SYNC_VERSION,
  WorkoutPlan,
} from './SyncProtocol';
import { randomBytes } from './WatchRandom';

const TAG: string = 'PhoneLink';
const ACK_MS: number = 2000;
const ACK_MAX_MS: number = 30000;
const BLUETOOTH_DISABLED: number = 2900003;
/** Handshakes kept while none has been proven; see `waiting`. */
const MAX_WAITING: number = 3;

interface Awaiting {
  id: number;
  due: number;
  tries: number;
}

/** A handshake a phone has started with its hello and not yet finished with its key. */
class Handshake {
  commit: Uint8Array;
  phone: string;
  name: string;
  keys: KeyPair;

  constructor(commit: Uint8Array, phone: string, name: string, keys: KeyPair) {
    this.commit = commit;
    this.phone = phone;
    this.name = name;
    this.keys = keys;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) {
      return false;
    }
  }
  return true;
}

export enum LinkState {
  OFF,
  SEARCHING,
  APPROVAL,
  CONNECTED,
}

export interface PhoneLinkHandlers {
  allowedPhone: () => string;
  allowPhone: (phone: string, name: string) => void;
  /** Hex of the secret shared with the allowed phone; empty if none was saved. */
  pairKey: () => string;
  savePairKey: (key: string) => void;
  watchId: () => string;
  onReady: () => void;
  planKey: () => string;
  onPlan: (plan: WorkoutPlan, key: string) => void;
  onSession: (session: SharedSession) => void;
  onReps: (live: LiveReps) => void;
  onDay: (day: DayInfo) => void;
  /** The phone never acked the latest 'session' or 'food' message: send that kind again. */
  onUnconfirmed: (kind: string) => void;
}

@ObservedV2
export class PhoneLink {
  @Trace state: LinkState = LinkState.OFF;
  @Trace phoneName: string = '';
  /** Six digits the wearer compares with the phone's while a phone waits to be allowed. */
  @Trace code: string = '';
  /** Bluetooth was off when the link last tried to start; the next start tries again. */
  @Trace bluetoothOff: boolean = false;
  private handlers: PhoneLinkHandlers | undefined = undefined;
  private service: BleGattServerService | undefined = undefined;
  private readonly background: BackgroundLink = new BackgroundLink();
  private assembler: FrameAssembler = this.newAssembler();
  /** Between a phone's hello and its key. */
  private handshake: Handshake | undefined = undefined;
  /** What this link is sealed with, once the phone has sealed a message that opens with it. */
  private channel: Channel | undefined = undefined;
  /**
   * What the latest handshakes derived, newest first, until a phone proves it holds the keys of
   * one by sealing a message that opens with it. Several are kept because anyone in range can
   * start a handshake in a phone's name; the real phone's is among them.
   */
  private waiting: Channel[] = [];
  /** The handshake whose code the wearer is asked about, so that Allow means that one. */
  private asked: Channel | undefined = undefined;
  private deviceId: string = '';
  private pendingPhone: string = '';
  private messageId: number = 0;
  private sending: Promise<void> = Promise.resolve();
  private awaiting: Map<string, Awaiting> = new Map<string, Awaiting>();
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
    this.forgetKeys();
    this.deviceId = '';
    this.pendingPhone = '';
    this.phoneName = '';
    this.state = LinkState.OFF;
  }

  allow(): void {
    if (this.state !== LinkState.APPROVAL) {
      return;
    }
    this.accept(this.pendingPhone, this.asked);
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
    // Sealed while the keys are still held: only this phone can read that it was unpaired.
    this.welcome(false, 'unpaired');
    this.forgetKeys();
  }

  reject(): void {
    if (this.state === LinkState.APPROVAL) {
      this.pendingPhone = '';
      this.state = LinkState.SEARCHING;
      this.forgetKeys();
    }
  }

  sendSession(session: SharedSession): Promise<boolean> {
    return this.state === LinkState.CONNECTED
      ? this.send({ t: 'session', session: session })
      : Promise.resolve(false);
  }

  sendReps(live: LiveReps): Promise<boolean> {
    return this.state === LinkState.CONNECTED
      ? this.send({ t: 'reps', live: live })
      : Promise.resolve(false);
  }

  /** Heart rate is sent only while linked: readings taken while apart are not kept for later. */
  sendHeartRate(hr: HeartRateBatch): Promise<boolean> {
    return this.state === LinkState.CONNECTED
      ? this.send({ t: 'hr', hr: hr })
      : Promise.resolve(false);
  }

  sendFood(logs: FoodLog[]): void {
    if (this.state === LinkState.CONNECTED) {
      this.send({ t: 'food', logs: logs });
    }
  }

  /**
   * `answer`: the keys of the handshake this answers, which the phone may not have proven yet.
   * Without it, the link's own keys answer.
   */
  private accept(phone: string, answer?: Channel): void {
    this.handlers?.allowPhone(phone, this.phoneName);
    // The wearer has just allowed a phone that had no key: both devices keep the one the code
    // they were shown belongs to.
    const allowed = answer ?? this.channel;
    if (allowed && this.handlers && this.handlers.pairKey() === '') {
      this.handlers.savePairKey(bytesToHex(allowed.pairKey));
    }
    this.asked = undefined;
    this.code = '';
    this.pendingPhone = '';
    this.state = LinkState.CONNECTED;
    this.welcome(true, undefined, allowed);
    this.handlers?.onReady();
  }

  /** A welcome in the clear: a refusal, or the watch's public key. Only these go unsealed. */
  private welcomeInTheClear(pub: Uint8Array | undefined, refused: string | undefined): void {
    const message: SyncMessage = {
      t: 'welcome',
      v: SYNC_VERSION,
      ok: false,
      key: '',
      watch: this.handlers?.watchId() ?? '',
      refused: refused,
      pub: pub,
    };
    this.send(message, true);
  }

  private welcome(ok: boolean, refused?: string, answer?: Channel): void {
    const message: SyncMessage = {
      t: 'welcome',
      v: SYNC_VERSION,
      ok: ok,
      key: ok ? (this.handlers?.planKey() ?? '') : '',
      watch: this.handlers?.watchId() ?? '',
      refused: refused,
    };
    this.send(message, false, answer);
  }

  private newAssembler(): FrameAssembler {
    return new FrameAssembler((sealed: string): string | undefined => this.unseal(sealed));
  }

  private forgetKeys(): void {
    this.handshake = undefined;
    this.channel = undefined;
    this.waiting = [];
    this.asked = undefined;
    this.code = '';
  }

  private bytesOf(text: string): Uint8Array {
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index++) {
      bytes[index] = text.charCodeAt(index);
    }
    return bytes;
  }

  private textOf(bytes: Uint8Array): string {
    let text = '';
    for (let index = 0; index < bytes.length; index++) {
      text += String.fromCharCode(bytes[index]);
    }
    return text;
  }

  /**
   * What a sealed message holds, if the link's keys or those of a handshake not yet proven open it.
   * A message that opens with the link's own keys means the phone never took the new ones, so
   * they are dropped; one that opens with a new set makes it the link's and drops the rest.
   */
  private unseal(sealed: string): string | undefined {
    const bytes = this.bytesOf(sealed);
    const body = this.channel?.open(bytes);
    if (body !== undefined) {
      this.waiting = [];
      return this.textOf(body);
    }
    for (const candidate of this.waiting) {
      const opened = candidate.open(bytes);
      if (opened === undefined) {
        continue;
      }
      // What was sent meanwhile may have gone with keys the phone did not hold.
      const unsure = this.channel !== undefined || this.waiting.length > 1;
      this.channel = candidate;
      this.waiting = [];
      if (unsure) {
        this.handlers?.onReady();
      }
      return this.textOf(opened);
    }
    return undefined;
  }

  private onConnection(deviceId: string): void {
    if (deviceId === this.deviceId) {
      return;
    }
    this.deviceId = deviceId;
    this.assembler = this.newAssembler();
    this.forgetKeys();
    this.forgetAcks();
    this.pendingPhone = '';
    this.phoneName = '';
    if (this.service) {
      this.state = LinkState.SEARCHING;
    }
  }

  private onFrame(text: string): void {
    // Nothing is decoded in the clear but what a handshake takes, so a stranger's message is cut
    // short: the watch's protobuf.js has no limit on how deeply nested the input may be.
    const message = this.assembler.push(text, MAX_HELLO_CHARS);
    if (!message || !this.handlers) {
      return;
    }
    if (!this.assembler.lastSealed) {
      if (message.t === 'hello') {
        this.onOpeningHello(message);
      } else if (message.t === 'key') {
        this.onKey(message);
      }
      return;
    }
    // With the phone's own timing log, shows how long each message takes on the device.
    hilog.info(0x0000, TAG, 'got %{public}s', message.t);
    if (message.t === 'hello') {
      // Sealed, so the phone holds keys of this link: a heartbeat, or a wearer still deciding.
      const phone = message.phone as string;
      if (this.state === LinkState.CONNECTED && phone === this.handlers.allowedPhone()) {
        this.accept(phone);
      } else if (this.state === LinkState.APPROVAL && phone === this.pendingPhone) {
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

  /**
   * The first hello of a link, in the clear. It starts a handshake and changes nothing else, so a
   * stranger's hello cannot disturb a link under way: the answer carries the watch's public key.
   */
  private onOpeningHello(message: SyncMessage): void {
    const phone = message.phone as string;
    const paired = this.handlers?.allowedPhone() ?? '';
    if (message.v !== SYNC_VERSION) {
      // The welcome tells the phone which version this watch runs.
      this.welcomeInTheClear(undefined, undefined);
      return;
    }
    if (paired !== '' && phone !== paired) {
      // Pairing with another phone starts with the wearer unpairing this one.
      this.welcomeInTheClear(undefined, 'paired-elsewhere');
      return;
    }
    const commit = message.commit as Uint8Array;
    if (commit.length === 0) {
      return;
    }
    // A hello sent again until the answer arrives keeps the keys it was first answered with.
    const open = this.handshake;
    if (!open || open.phone !== phone || !sameBytes(open.commit, commit)) {
      const name = typeof message.name === 'string' ? message.name.slice(0, 40) : '';
      this.handshake = new Handshake(commit, phone, name, newKeyPair(randomBytes));
    }
    this.welcomeInTheClear(this.handshake?.keys.pub, undefined);
  }

  /** The phone revealed its key: the keys of this link follow, and the wearer is asked if need be. */
  private onKey(message: SyncMessage): void {
    const handshake = this.handshake;
    const theirs = message.pub as Uint8Array;
    if (!handshake || !this.handlers || !matchesCommitment(theirs, handshake.commit)) {
      return;
    }
    const paired = this.handlers.allowedPhone();
    if (paired !== '' && paired !== handshake.phone) {
      return;
    }
    // A phone allowed before holds the secret saved then; without it, there is a new pairing.
    const saved = paired === handshake.phone ? hexToKey(this.handlers.pairKey()) : undefined;
    const channel = establish(true, handshake.keys, theirs, saved);
    if (!channel) {
      return;
    }
    this.handshake = undefined;
    const newest: Channel[] = [channel];
    for (const older of this.waiting) {
      newest.push(older);
    }
    this.waiting = newest.slice(0, MAX_WAITING);
    this.phoneName = handshake.name;
    if (saved !== undefined) {
      this.accept(handshake.phone, channel);
    } else {
      this.pendingPhone = handshake.phone;
      this.asked = channel;
      this.code = channel.code;
      this.state = LinkState.APPROVAL;
      this.welcome(false, undefined, channel);
    }
  }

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

  /**
   * What goes on the air for a message: sealed with the newest keys, unless it is one of the two
   * that open a handshake. undefined if there are no keys to seal with, or nothing to send.
   */
  private bodyOf(
    message: SyncMessage,
    inTheClear: boolean,
    answer: Channel | undefined,
  ): string | undefined {
    const body = encodeBody(message);
    if (body === '') {
      return undefined;
    }
    if (inTheClear) {
      return body;
    }
    // A link held before keeps carrying everything but the answer to a handshake, until the phone
    // proves it holds the keys of one.
    const channel = answer ?? this.channel ?? this.waiting[0];
    const sealed = channel?.seal(this.bytesOf(body));
    return sealed !== undefined ? this.textOf(sealed) : undefined;
  }

  private send(
    message: SyncMessage,
    inTheClear: boolean = false,
    answer?: Channel,
  ): Promise<boolean> {
    const service = this.service;
    if (!service) {
      return Promise.resolve(false);
    }
    this.messageId++;
    const id = this.messageId;
    // Sealed here, in call order, so that the counters reach the phone in the order they were made.
    const body = this.bodyOf(message, inTheClear, answer);
    if (body === undefined) {
      return Promise.resolve(false);
    }
    const frames = splitFrames(body, service.getEffectiveMaxPayload(), id);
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
