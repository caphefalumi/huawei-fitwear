import * as Crypto from "expo-crypto"

import { BLE_MAX_MESSAGE_BYTES, WatchBleClient, type WatchBleStatus } from "@/features/ble"
import {
  base64ToBytes,
  binaryToBytes,
  bytesToBase64,
  bytesToBinary,
} from "@/features/ble/utils/codec"

import { usePairing } from "./pairing.store"
import {
  encodeBody,
  FrameAssembler,
  planKey,
  splitFrames,
  SYNC_VERSION,
  type SyncMessage,
  type WireDay,
  type WireFoodLog,
} from "./protocol"
import { Channel, commitment, establish, newKeyPair, type KeyPair } from "./secure-link"
import { toWirePlan, useWatchStore } from "./store"
import { LinkStats, reportSync } from "./telemetry"

const RETRY_MS = 6000
const RECONNECT_MS = 1000
/** After a watch that will not or must not pair, so it stays free for the phone it belongs to. */
const REFUSED_RETRY_MS = 30_000
const HELLO_MS = 1000
/** After this long with nothing from the watch, the phone checks that it is still listening. */
const QUIET_MS = 10_000
/** How long the watch has to answer that check before the link is started again. */
const ANSWER_MS = 5000
/** How long the watch has to answer the phone's key before the link is given up. */
const HANDSHAKE_MS = 6000
/** Payload of the smallest ATT MTU, accepted by every link. */
const MIN_PAYLOAD = 20
/** After a send fails on a link that stays up, everything is sent again this much later. */
const RESYNC_MS = 2000
/** How long a message waits for the watch's ack before it is sent again, doubling each time. */
const ACK_MS = 2000
const ACK_MAX_MS = 30_000

type Confirmed = "plan" | "session" | "day"
const isConfirmed = (t: SyncMessage["t"]): t is Confirmed =>
  t === "plan" || t === "session" || t === "day"

type Awaiting = { id: number; sentAt: number; due: number; tries: number }

export type WatchNutrition = {
  day: () => Promise<WireDay | null>
  /** Saves the watch's quick logs. Ones that fail stay on the watch and come again. */
  save: (logs: WireFoodLog[]) => Promise<void>
}

export class WatchLink {
  private client: WatchBleClient
  private assembler = new FrameAssembler()
  private state: WatchBleStatus = "disconnected"
  private retry: ReturnType<typeof setTimeout> | null = null
  private hello: ReturnType<typeof setInterval> | null = null
  private unsubscribe: (() => void) | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private heardAt = 0
  /** When the watch was asked whether it is still there; 0 once it has said anything. */
  private askedAt = 0
  private queue: Promise<void> = Promise.resolve()
  private messageId = 0
  private sentPlan = ""
  private sentDay = ""
  /** The favorites the watch holds, as JSON; days leave them out while they are the same. */
  private sentFavorites = ""
  private awaiting = new Map<Confirmed, Awaiting>()
  private retryTries = new Map<Confirmed, number>()
  private ackTimer: ReturnType<typeof setTimeout> | null = null
  private stats: LinkStats | null = null
  private connectingAt = 0
  private dayRun: Promise<void> | null = null
  /** Asked for again while `dayRun` was reading, so it reads once more. */
  private dayAgain = false
  private food: Promise<void> = Promise.resolve()
  private resyncDue = false
  private resync: ReturnType<typeof setTimeout> | null = null
  /** No reconnecting before this time, after a refusal or failed notifications. */
  private refusedUntil = 0
  private stopped = true
  /** This connection's key pair; made on connecting, never reused. */
  private keys: KeyPair | null = null
  /** Whether the phone's key has been revealed to the watch on this connection. */
  private revealed = false
  /** The channel in use, once the watch has proved it holds the same keys by sealing a message. */
  private channel: Channel | null = null
  /** The channel of a handshake whose first sealed message from the watch has not come yet. */
  private waiting: Channel | null = null
  private handshake: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly phone: string,
    private readonly nutrition?: WatchNutrition,
    /** Shown on the watch while it is connected to this phone. */
    private readonly phoneName?: string,
  ) {
    this.client = new WatchBleClient({
      onStatus: (status) => this.onStatus(status),
      onDeviceName: (name) => {
        if (name !== "None") usePairing.getState().setName(name)
      },
      onError: (error) => this.onError(error),
      onMessage: (direction, text) => {
        if (direction === "watch-to-phone") this.onFrame(text)
      },
    })
  }

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.refusedUntil = 0
    this.unsubscribe = useWatchStore.subscribe((state, previous) => {
      if (state.outbox !== previous.outbox) this.sendSession()
      else if (state.routine !== previous.routine) this.sendPlan()
      if (state.edit !== previous.edit) this.sendEdit()
    })
    useWatchStore.setState({ status: "searching", error: null })
    void this.client.connect()
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    this.clearTimers()
    this.unsubscribe?.()
    this.unsubscribe = null
    this.endLink("stopped")
    void this.client.disconnect()
    useWatchStore.setState({ status: "off", error: null, live: null })
  }

  setForeground(foreground: boolean) {
    this.client.setForeground(foreground)
  }

  /** Stands in for the timers below, which do not run while Android is in the background. */
  tick() {
    if (this.stopped) return
    if (this.state === "disconnected") {
      if (Date.now() < this.refusedUntil) return
      this.clearTimers()
      void this.client.connect()
    } else if (this.state === "connected" && this.hello) {
      this.greet()
    } else if (this.state === "connected") {
      this.resendAll()
      this.checkAcks()
      this.beat()
    }
  }

  destroy() {
    this.stop()
    this.client.destroy()
  }

  private clearTimers() {
    if (this.retry) clearTimeout(this.retry)
    if (this.hello) clearInterval(this.hello)
    if (this.resync) clearTimeout(this.resync)
    if (this.ackTimer) clearTimeout(this.ackTimer)
    if (this.handshake) clearTimeout(this.handshake)
    this.handshake = null
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    this.askedAt = 0
    this.retry = null
    this.hello = null
    this.resync = null
    this.ackTimer = null
  }

  private scheduleRetry(delay = RETRY_MS) {
    if (this.stopped || this.retry) return
    this.retry = setTimeout(
      () => {
        this.retry = null
        if (!this.stopped && this.state === "disconnected") void this.client.connect()
      },
      Math.max(delay, this.refusedUntil - Date.now()),
    )
  }

  private onStatus(status: WatchBleStatus) {
    const dropped = this.state === "connected" && status === "disconnected"
    this.state = status
    if (this.stopped) return
    if (status === "connected") {
      this.assembler = new FrameAssembler((sealed) => this.unseal(sealed))
      this.keys = newKeyPair((length) => Crypto.getRandomBytes(length))
      this.revealed = false
      this.channel = null
      this.waiting = null
      this.sentPlan = ""
      this.sentDay = ""
      this.sentFavorites = ""
      // The welcome sends everything anyway.
      this.resyncDue = false
      this.awaiting.clear()
      this.retryTries.clear()
      this.greet()
      // Repeated until the watch answers, in case it was not yet subscribed.
      this.hello = setInterval(() => this.greet(), HELLO_MS)
      return
    }
    if (dropped) {
      const { session, status: link } = useWatchStore.getState()
      if (link === "connected" && session?.status === "active") {
        useWatchStore.setState({ lost: session.id })
      }
    }
    this.keys = null
    this.channel = null
    this.waiting = null
    if (status === "connecting") this.connectingAt = Date.now()
    if (status === "disconnected") this.endLink("dropped")
    // A count from a watch that is gone would go stale on screen.
    useWatchStore.setState(
      status === "connecting"
        ? { status: "connecting", error: null, live: null }
        : { status: "searching", live: null },
    )
    if (status === "disconnected") {
      this.clearTimers()
      this.scheduleRetry(dropped ? RECONNECT_MS : RETRY_MS)
    }
  }

  /**
   * The first hello of a link goes in the clear with a commitment to this phone's public key. Once
   * there is a channel, a hello is only a heartbeat and goes sealed.
   */
  private greet() {
    if (!this.keys) return
    this.send({
      t: "hello",
      v: SYNC_VERSION,
      phone: this.phone,
      name: this.phoneName?.slice(0, 40),
      ...(this.channel ? {} : { commit: commitment(this.keys.pub) }),
    })
  }

  /** What a sealed message holds, if the keys of this link or of the handshake under way open it. */
  private unseal(sealed: string): string | undefined {
    const bytes = binaryToBytes(sealed)
    const body = this.channel?.open(bytes)
    if (body) return bytesToBinary(body)
    const opened = this.waiting?.open(bytes)
    if (!opened || !this.waiting) return undefined
    // The watch holds the keys this phone derived, so they are the link's now.
    this.channel = this.waiting
    this.waiting = null
    return bytesToBinary(opened)
  }

  /**
   * The welcome that answers a first hello, in the clear: a refusal or a version the phone must not
   * go on with, or the watch's public key. Nothing else is believed before a sealed message arrives.
   */
  private onOpening(message: Extract<SyncMessage, { t: "welcome" }>) {
    if (this.hello) clearInterval(this.hello)
    this.hello = null
    if (message.v !== SYNC_VERSION) {
      useWatchStore.setState({
        status: "searching",
        error: "Update VoocHealth on the watch and the phone.",
      })
      return
    }
    const { watchId, pairKey } = usePairing.getState()
    if (watchId && message.watch && message.watch !== watchId) {
      this.refuse("A different watch answered. Forget the watch here to pair a new one.")
      return
    }
    if (message.refused === "paired-elsewhere") {
      this.refuse("This watch is paired with another phone. Unpair it on the watch first.")
      return
    }
    if (!message.pub || this.revealed || !this.keys) return
    const waiting = establish(
      "phone",
      this.keys,
      message.pub,
      pairKey ? base64ToBytes(pairKey) : undefined,
    )
    if (!waiting) return
    if (this.hello) clearInterval(this.hello)
    this.hello = null
    this.revealed = true
    this.waiting = waiting
    // A watch that cannot open what the phone seals, because it lost the pairing, stays silent.
    this.handshake = setTimeout(() => this.handshakeFailed(), HANDSHAKE_MS)
    this.send({ t: "key", pub: this.keys.pub })
  }

  private handshakeFailed() {
    this.handshake = null
    if (this.stopped || this.channel) return
    this.refuse("Could not secure the link. If the watch was reset, forget it here and pair again.")
  }

  /**
   * The watch app can restart without the phone hearing of it: a link another app holds, such as
   * Huawei Health, stays up. The watch then ignores everything until it gets a hello, so a quiet
   * watch is sent one, and no answer means connecting again.
   */
  private beat() {
    if (!this.heartbeat || this.state !== "connected") return
    const now = Date.now()
    if (this.askedAt) {
      if (now - this.askedAt < ANSWER_MS) return
      this.askedAt = 0
      void this.client.disconnect()
    } else if (now - this.heardAt >= QUIET_MS) {
      this.askedAt = now
      this.greet()
    }
  }

  private onError(error: string | null) {
    if (this.stopped || !error || error.startsWith("Warning")) return
    // Not at once: a failed pairing would otherwise prompt again and again.
    if (error.startsWith("Notify failed")) this.refusedUntil = Date.now() + RETRY_MS
    if (error.startsWith("Scan timed out")) {
      useWatchStore.setState({ error: "Watch not found. Open VoocHealth on the watch." })
    } else {
      useWatchStore.setState({ error })
    }
    // Errors before a scan starts do not report a status, so retry from here too.
    if (this.state === "disconnected" && !/permissions denied|Native BLE/.test(error)) {
      this.scheduleRetry()
    }
  }

  private onFrame(text: string) {
    const message = this.assembler.push(text)
    if (!message || this.stopped) return
    // In the clear, only the welcome that opens the handshake is read.
    if (!this.assembler.lastSealed) {
      if (message.t === "welcome") this.onOpening(message)
      return
    }
    this.heardAt = Date.now()
    this.askedAt = 0
    if (this.handshake) clearTimeout(this.handshake)
    this.handshake = null
    if (message.t === "welcome") {
      if (this.hello) clearInterval(this.hello)
      this.hello = null
      if (message.v !== SYNC_VERSION) {
        const error = "Update VoocHealth on the watch and the phone."
        useWatchStore.setState({ status: "searching", error })
        return
      }
      const { watchId, setEnabled } = usePairing.getState()
      // Checked first: nothing another watch says is acted on.
      if (watchId && message.watch !== watchId) {
        this.refuse("A different watch answered. Forget the watch here to pair a new one.")
        return
      }
      if (message.refused === "unpaired") {
        setEnabled(false)
        return
      }
      if (message.refused === "paired-elsewhere") {
        this.refuse("This watch is paired with another phone. Unpair it on the watch first.")
        return
      }
      this.heartbeat ??= setInterval(() => this.beat(), HELLO_MS)
      // The answer to a heartbeat: nothing has changed.
      if (message.ok && useWatchStore.getState().status === "connected") return
      useWatchStore.setState({
        status: message.ok ? "connected" : "approval",
        error: null,
        code: message.ok ? "" : (this.channel?.code ?? ""),
      })
      if (message.ok) {
        this.stats = new LinkStats()
        reportSync("watch_sync_connected", {
          watch_version: message.v,
          handshake_ms: this.connectingAt ? Date.now() - this.connectingAt : -1,
        })
        // A plan the watch still holds from before the link dropped is not sent again.
        if (message.key) this.sentPlan = message.key
        // Kept only the first time: a later link is authenticated by the key already saved.
        const first = !usePairing.getState().pairKey && this.channel
        usePairing
          .getState()
          .remember(message.watch ?? "", first ? bytesToBase64(this.channel!.pairKey) : undefined)
        this.sendSession()
        this.sendEdit()
        void this.sendDay()
      }
    } else if (useWatchStore.getState().status !== "connected") {
      return
    } else if (message.t === "ack") {
      this.onAck(message.id)
    } else if (message.t === "session") {
      this.ack()
      useWatchStore.getState().receive(message.session)
    } else if (message.t === "reps") {
      useWatchStore.setState({ live: message.live })
    } else if (message.t === "hr") {
      useWatchStore.getState().receiveHeartRate(message.hr)
    } else if (message.t === "food") {
      this.ack()
      this.saveFood(message.logs)
    }
  }

  private refuse(error: string) {
    this.refusedUntil = Date.now() + REFUSED_RETRY_MS
    useWatchStore.setState({ status: "searching", error })
    void this.client.disconnect()
  }

  private ack() {
    this.send({ t: "ack", id: this.assembler.lastId })
  }

  private onAck(id: number) {
    for (const [kind, entry] of this.awaiting) {
      if (entry.id !== id) continue
      this.awaiting.delete(kind)
      this.retryTries.delete(kind)
      this.stats?.acked(Date.now() - entry.sentAt)
    }
  }

  private awaitAck(t: SyncMessage["t"], id: number) {
    if (!isConfirmed(t)) return
    const tries = this.retryTries.get(t) ?? 0
    this.retryTries.delete(t)
    const now = Date.now()
    const due = now + Math.min(ACK_MAX_MS, ACK_MS * 2 ** tries)
    this.awaiting.set(t, { id: id % 1000, sentAt: now, due, tries })
    this.scheduleAckCheck()
  }

  private scheduleAckCheck() {
    if (this.ackTimer) clearTimeout(this.ackTimer)
    this.ackTimer = null
    const due = Math.min(...[...this.awaiting.values()].map((entry) => entry.due))
    if (Number.isFinite(due)) {
      this.ackTimer = setTimeout(() => this.checkAcks(), Math.max(0, due - Date.now()))
    }
  }

  /** Sends again whatever the watch has not acked in time: the current state, not the old one. */
  private checkAcks() {
    if (this.stopped || useWatchStore.getState().status !== "connected") return
    const now = Date.now()
    for (const [kind, entry] of this.awaiting) {
      if (entry.due > now) continue
      this.awaiting.delete(kind)
      this.retryTries.set(kind, entry.tries + 1)
      this.stats?.resentOne()
      if (kind === "plan") {
        this.sentPlan = ""
        this.sendPlan()
      } else if (kind === "session") {
        this.sendSession()
      } else {
        this.sentDay = ""
        this.sentFavorites = ""
        void this.sendDay()
      }
    }
    this.scheduleAckCheck()
  }

  private endLink(reason: "dropped" | "stopped") {
    if (!this.stats) return
    reportSync("watch_sync_link_ended", this.stats.summary(reason, SYNC_VERSION))
    this.stats = null
  }

  /**
   * Sends today's nutrition if it differs from what the watch last got. Reads run one at a time,
   * and a call during one makes it read again, so an older read is never the last one sent.
   */
  sendDay(): Promise<void> {
    if (this.dayRun) {
      this.dayAgain = true
      return this.dayRun
    }
    const run = async () => {
      try {
        do {
          this.dayAgain = false
          await this.readAndSendDay()
        } while (this.dayAgain && !this.stopped)
      } finally {
        // Cleared in the same step as the last check, so no call can slip between them.
        this.dayRun = null
      }
    }
    this.dayRun = run()
    return this.dayRun
  }

  private async readAndSendDay() {
    if (!this.nutrition || useWatchStore.getState().status !== "connected") return
    const day = await this.nutrition.day().catch(() => null)
    if (!day || this.stopped || useWatchStore.getState().status !== "connected") return
    const key = JSON.stringify(day)
    if (key === this.sentDay) return
    this.sentDay = key
    // The favorites rarely change, and leaving them out keeps a new total to a frame or two.
    const favorites = JSON.stringify(day.favorites)
    const { favorites: _, ...totals } = day
    this.send({ t: "day", day: favorites === this.sentFavorites ? totals : day })
    this.sentFavorites = favorites
  }

  /** One batch at a time, so a repeated message cannot save a meal twice. */
  private saveFood(logs: WireFoodLog[]) {
    this.food = this.food.then(async () => {
      await this.nutrition?.save(logs).catch(() => undefined)
      // The watch asked, so answer even if the day is unchanged.
      this.sentDay = ""
      await this.sendDay()
    })
  }

  private sendPlan() {
    const { routine, status, hrLimit } = useWatchStore.getState()
    if (!routine || status !== "connected") return
    const plan = toWirePlan(routine, hrLimit)
    const key = planKey(plan)
    if (key === this.sentPlan) return
    this.sentPlan = key
    this.send({ t: "plan", plan, key })
  }

  /** The plan always goes first, so the watch can show the session it is given. */
  private sendSession() {
    this.sendPlan()
    const { session, status } = useWatchStore.getState()
    if (session && status === "connected") this.send({ t: "session", session })
  }

  /**
   * Sends the latest hand edit here of the count, after the session. The watch ignores one it
   * has already seen or that is for another set, so it is safe to send again.
   */
  private sendEdit() {
    const { edit, status } = useWatchStore.getState()
    if (edit && status === "connected") this.send({ t: "reps", live: edit })
  }

  private send(message: SyncMessage) {
    const id = ++this.messageId
    const queuedAt = Date.now()
    this.queue = this.queue.then(async () => {
      const startedAt = Date.now()
      const sent = await this.write(message, id)
      if (__DEV__ && process.env.NODE_ENV !== "test") {
        console.info(
          `[watch] ${message.t} ${sent ? "sent" : "failed"} in ${Date.now() - startedAt} ms` +
            ` after ${startedAt - queuedAt} ms queued`,
        )
      }
      if (sent) {
        this.stats?.sentOne()
        this.awaitAck(message.t, id)
      } else {
        this.stats?.failedOne()
        this.scheduleResync()
      }
    })
  }

  /** A dropped link sends everything again once it is back; one that stays up does it here. */
  private scheduleResync() {
    if (this.stopped || this.state !== "connected") return
    this.resyncDue = true
    this.resync ??= setTimeout(() => this.resendAll(), RESYNC_MS)
  }

  private resendAll() {
    if (this.resync) clearTimeout(this.resync)
    this.resync = null
    if (!this.resyncDue || this.stopped || this.state !== "connected") return
    this.resyncDue = false
    // Before the welcome, the hello is repeated anyway and the welcome sends the rest.
    if (useWatchStore.getState().status !== "connected") return
    this.sentPlan = ""
    this.sentDay = ""
    this.sentFavorites = ""
    this.sendSession()
    this.sendEdit()
    void this.sendDay()
  }

  /**
   * What goes on the air for a message: sealed, except the first hello and the key, which open the
   * handshake. Sealed once, so that a resend in smaller frames carries the same message.
   */
  private bodyOf(message: SyncMessage): string | undefined {
    const body = encodeBody(message)
    if (message.t === "key" || (message.t === "hello" && message.commit)) return body
    const sealed = (this.channel ?? this.waiting)?.seal(binaryToBytes(body))
    return sealed ? bytesToBinary(sealed) : undefined
  }

  private async write(message: SyncMessage, id: number): Promise<boolean> {
    const payload = Math.min(BLE_MAX_MESSAGE_BYTES, this.client.maxPayload())
    const body = this.bodyOf(message)
    if (body === undefined) return false
    const frames = splitFrames(body, payload, id)
    for (const [index, frame] of frames.entries()) {
      // Only the first frame, always the full size, waits for an answer: it shows the watch takes
      // frames this big. The rest share connection events; a link that drops meanwhile sends
      // everything again once it is back.
      if (await this.client.sendFrame(frame, index === 0)) continue
      // A watch that missed the larger MTU rejects the first frame; retry the message in small
      // frames, each answered.
      this.stats?.fellBackToSmallFrames()
      for (const small of splitFrames(body, MIN_PAYLOAD, id)) {
        if (!(await this.client.sendFrame(small, true))) return false
      }
      return true
    }
    return true
  }
}
