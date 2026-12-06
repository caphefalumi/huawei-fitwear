import * as SecureStore from "expo-secure-store"

import type { WatchBleListener } from "@/features/ble"
import {
  base64ToBytes,
  binaryToBytes,
  bytesToBase64,
  bytesToBinary,
} from "@/features/ble/utils/codec"
import type { Routine } from "@/features/workout"

import { usePairing } from "../pairing.store"
import {
  encodeBody,
  encodeFrames,
  FrameAssembler,
  planKey,
  type SharedSession,
  splitFrames,
  type SyncMessage,
  SYNC_VERSION,
  type WireDay,
} from "../protocol"
import { Channel, establish, newKeyPair, type KeyPair } from "../secure-link"
import { resetWatchSession, toWirePlan, useWatchStore } from "../store"
import { voochealth } from "../sync-proto"
import { reportSync } from "../telemetry"
import { WatchLink, type WatchNutrition } from "../watch-link"

const { Envelope } = voochealth.watch.v1

const mockClient = {
  listener: undefined as unknown as WatchBleListener,
  connect: jest.fn(async () => {}),
  disconnect: jest.fn(async () => {}),
  destroy: jest.fn(),
  setForeground: jest.fn(),
  maxPayload: jest.fn(() => 180),
  sendFrame: jest.fn(async (_frame: string, _answered: boolean) => true),
}
jest.mock("@/features/ble", () => ({
  BLE_MAX_MESSAGE_BYTES: 180,
  WatchBleClient: jest.fn((listener: WatchBleListener) => {
    mockClient.listener = listener
    return mockClient
  }),
}))
jest.mock("../telemetry", () => ({
  ...jest.requireActual("../telemetry"),
  reportSync: jest.fn(),
}))
jest.mock("expo-crypto", () => ({
  getRandomBytes: (length: number) => require("crypto").randomBytes(length),
  randomUUID: () => "uuid",
}))
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}))

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockClient.sendFrame.mockImplementation(async () => true)
  resetWatchSession()
  usePairing.setState({ enabled: false, watchId: "", pairKey: "" })
  watch = undefined
})
afterEach(() => jest.useRealTimers())

const NONE = { protein: 0, carbs: 0, fat: 0 }

const wireDay = (over: Partial<WireDay>): WireDay => ({
  date: "2026-03-02",
  owner: "u1",
  kcalTarget: 2000,
  target: NONE,
  kcalEaten: 0,
  eaten: NONE,
  favorites: [],
  applied: [],
  ...over,
})

/**
 * The watch's half of the handshake, for the phone under test to talk to. `pairKey` is what the
 * watch holds for this phone, if it has been allowed before.
 */
type FakeWatch = { keys: KeyPair; pairKey?: Uint8Array; phonePub?: Uint8Array; channel?: Channel }
let watch: FakeWatch | undefined

const randomBytes = (length: number): Uint8Array => require("crypto").randomBytes(length)

/** Whole messages the phone sent, by frame ID, as bytes one per character. */
function bodies(): [number, string][] {
  const texts = new Map<number, string>()
  for (const [frame] of mockClient.sendFrame.mock.calls) {
    const [id, index] = header(frame)
    const body = frame.slice(frame.indexOf("#", 1) + 1)
    texts.set(id!, (index === 0 ? "" : texts.get(id!)) + body)
  }
  return [...texts]
}

const SEALED_FIRST = ""

/** Delivers frames from the watch, in the clear. */
function plain(message: SyncMessage, id = 1) {
  for (const frame of encodeFrames(message, 180, id)) {
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
}

/**
 * Takes the watch through the handshake after the phone connected: its public key in the clear,
 * then the phone's key arrives and both hold the channel. Does not welcome the phone.
 */
async function shake(pairKey?: Uint8Array, welcome: { watch?: string } = {}) {
  await jest.advanceTimersByTimeAsync(0)
  watch = { keys: newKeyPair(randomBytes), pairKey }
  plain({ t: "welcome", v: SYNC_VERSION, ok: false, pub: watch.keys.pub, ...welcome })
  await jest.advanceTimersByTimeAsync(0)
  const key = bodies()
    .filter(([, body]) => !body.startsWith(SEALED_FIRST))
    .map(([id, body]) => new FrameAssembler().push(`#${id}.0.1#${body}`))
    .find((message) => message?.t === "key")
  if (key?.t !== "key") throw new Error("the phone sent no key")
  watch.phonePub = key.pub
  watch.channel = establish("watch", watch.keys, key.pub, pairKey)
}

/** Delivers a message from the watch, sealed. */
function fromWatch(message: SyncMessage, id: number) {
  const body = bytesToBinary(watch!.channel!.seal(binaryToBytes(encodeBody(message)))!)
  for (const frame of splitFrames(body, 180, id)) {
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
}

/** Connects the phone, shakes hands and welcomes it. */
async function connectWatch(welcome: { key?: string; watch?: string } = {}, pairKey?: Uint8Array) {
  mockClient.listener.onStatus("connected")
  // A watch that was allowed before holds the key the phone saved.
  const saved = usePairing.getState().pairKey
  await shake(pairKey ?? (saved ? base64ToBytes(saved) : undefined), { watch: welcome.watch })
  fromWatch({ t: "welcome", ok: true, v: SYNC_VERSION, ...welcome }, 1)
  await jest.advanceTimersByTimeAsync(0)
}

test("remembers the watch only after a connection works, and reconnects after a drop", async () => {
  usePairing.getState().setEnabled(true)
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled()

  const link = new WatchLink("phone-1")
  link.start()
  expect(mockClient.connect).toHaveBeenCalledTimes(1)
  await connectWatch()
  expect(useWatchStore.getState().status).toBe("connected")
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.enabled", "1")

  mockClient.listener.onStatus("disconnected")
  await jest.advanceTimersByTimeAsync(6000)
  expect(mockClient.connect).toHaveBeenCalledTimes(2)
  link.destroy()
})

test("failed notifications show why and wait before connecting again", async () => {
  const link = new WatchLink("phone-1")
  link.start()
  mockClient.listener.onStatus("connected")

  mockClient.listener.onError("Notify failed: no (ATT 15)")
  mockClient.listener.onStatus("disconnected")
  await jest.advanceTimersByTimeAsync(5000)
  expect(mockClient.connect).toHaveBeenCalledTimes(1)
  expect(useWatchStore.getState().error).toBe("Notify failed: no (ATT 15)")

  await jest.advanceTimersByTimeAsync(1000)
  expect(mockClient.connect).toHaveBeenCalledTimes(2)
  link.destroy()
})

test("a tick reconnects at once, for when timers are paused", () => {
  const link = new WatchLink("phone-1")
  link.start()
  mockClient.listener.onStatus("disconnected")

  link.tick()

  expect(mockClient.connect).toHaveBeenCalledTimes(2)
  link.destroy()
})

test("connects on its own next launch until the watch is forgotten", async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce("1")
  await usePairing.getState().load()
  expect(usePairing.getState().enabled).toBe(true)

  usePairing.getState().setEnabled(false)
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.enabled")
})

test("reconnects quickly after a drop, and keeps the watch's name until it is forgotten", async () => {
  usePairing.getState().setEnabled(true)
  const link = new WatchLink("phone-1", undefined, "Pixel 9")
  link.start()
  mockClient.listener.onDeviceName("HUAWEI WATCH 5")
  mockClient.listener.onStatus("connected")
  await jest.advanceTimersByTimeAsync(0)

  expect(usePairing.getState().name).toBe("HUAWEI WATCH 5")
  const sent = mockClient.sendFrame.mock.calls.map(([frame]) => frame).join("")
  expect(sent).toContain("Pixel 9")

  mockClient.listener.onDeviceName("None")
  mockClient.listener.onStatus("disconnected")
  await jest.advanceTimersByTimeAsync(1000)
  expect(mockClient.connect).toHaveBeenCalledTimes(2)
  expect(usePairing.getState().name).toBe("HUAWEI WATCH 5")

  usePairing.getState().setEnabled(false)
  expect(usePairing.getState().name).toBe("")
  link.destroy()
})

test("keeps the watch's live count while connected and drops it with the link", async () => {
  const link = new WatchLink("phone-1")
  link.start()
  const live = { id: "s1", pos: 0, reps: 4, auto: true, counted: 3, edits: 1, manual: true }

  // Nothing is taken from a watch that has not been welcomed yet, in the clear or sealed.
  mockClient.listener.onStatus("connected")
  plain({ t: "reps", live }, 1)
  await shake()
  fromWatch({ t: "reps", live }, 2)
  expect(useWatchStore.getState().live).toBeNull()

  fromWatch({ t: "welcome", v: SYNC_VERSION, ok: true }, 3)
  fromWatch({ t: "reps", live }, 4)
  expect(useWatchStore.getState().live).toEqual(live)

  mockClient.listener.onStatus("disconnected")
  expect(useWatchStore.getState().live).toBeNull()
  link.destroy()
})

const routine: Routine = {
  name: "Full Body A",
  sets: 15,
  minutes: 45,
  exercises: ["barbell-squat", "machine-chest-press", "seated-cable-row", "romanian-deadlift"].map(
    (key) => ({
      key,
      name: key,
      prescription: "3 x 10",
      sets: 3,
      reps: 10,
      unit: "reps",
      rest: 90,
    }),
  ),
}

async function sendPlan(welcome: { key?: string } = {}) {
  const link = await connected(welcome)
  useWatchStore.setState({ routine })
  await jest.advanceTimersByTimeAsync(0)
  return link
}

const header = (frame: string) => /^#(\d+)\.(\d+)\.(\d+)#/.exec(frame)!.slice(1).map(Number)

/** What the phone sent, sealed messages opened with the watch's keys. */
function sent() {
  // A new channel for each read, which takes the messages in the order they were sealed.
  const receiver = watch?.phonePub && establish("watch", watch.keys, watch.phonePub, watch.pairKey)
  return bodies().map(([id, original]) => {
    let body = original
    if (body.startsWith(SEALED_FIRST)) {
      const opened = receiver && receiver.open(binaryToBytes(body))
      if (!opened) throw new Error("a message the watch could not open")
      body = bytesToBinary(opened)
    }
    const envelope = Envelope.decode(Uint8Array.from(body, (char) => char.charCodeAt(0)))
    const fields = envelope as unknown as Record<string, any>
    const t: string = fields.payload
    return { id, t, value: fields[t] }
  })
}

const sentOf = (t: string) => sent().filter((message) => message.t === t)
const idsOf = (t: string) => sentOf(t).map((message) => message.id)

test("only the first frame of a message waits for the watch's answer", async () => {
  const link = await sendPlan()

  const planId = idsOf("plan")[0]
  const plan = mockClient.sendFrame.mock.calls.filter(([frame]) => header(frame)[0] === planId)
  expect(plan.length).toBeGreaterThan(1)
  for (const [frame, answered] of mockClient.sendFrame.mock.calls) {
    expect(answered).toBe(header(frame)[1] === 0)
  }
  link.destroy()
})

test("resends in small answered frames when the watch rejects the big ones", async () => {
  // A watch that missed the larger MTU: big answered writes fail, unanswered ones vanish unseen.
  // The plan's last frame is short enough to pass, so it cannot be what proves the size.
  mockClient.sendFrame.mockImplementation(
    async (frame, answered) => !answered || frame.length <= 20,
  )
  const link = await sendPlan()

  const planId = idsOf("plan")[0]
  const small = mockClient.sendFrame.mock.calls.filter(
    ([frame]) => header(frame)[0] === planId && frame.length <= 20,
  )
  expect(small.every(([, answered]) => answered)).toBe(true)
  expect(sentOf("plan")[0]!.value.name).toBe(routine.name)
  expect(sentOf("plan")[0]!.value.exercises).toHaveLength(routine.exercises.length)
  link.destroy()
})

test("sends the plan with its key", async () => {
  const link = await sendPlan()
  expect(sentOf("plan").map((message) => message.value.key)).toEqual([planKey(toWirePlan(routine))])
  link.destroy()
})

test("does not send again a plan the watch says it holds", async () => {
  const link = await sendPlan({ key: planKey(toWirePlan(routine)) })
  expect(sentOf("plan")).toEqual([])

  useWatchStore.setState({ routine: { ...routine, name: "Full Body B" } })
  await jest.advanceTimersByTimeAsync(0)
  expect(sentOf("plan").map((message) => message.value.name)).toEqual(["Full Body B"])
  link.destroy()
})

const session: SharedSession = {
  id: "s1",
  rev: 1,
  plan: routine.name,
  status: "active",
  at: 1000,
  end: 0,
  pos: 0,
  rest: 0,
  log: [],
  skip: [],
}

test("sends everything again when a send fails on a link that stays up", async () => {
  const link = await sendPlan()
  fromWatch({ t: "ack", id: idsOf("plan")[0]! }, 9)
  mockClient.sendFrame.mockImplementation(async () => false)
  useWatchStore.setState({ session, outbox: useWatchStore.getState().outbox + 1 })
  await jest.advanceTimersByTimeAsync(0)

  mockClient.sendFrame.mockClear()
  mockClient.sendFrame.mockImplementation(async () => true)
  await jest.advanceTimersByTimeAsync(2000)

  expect(sent().map((message) => message.t)).toEqual(["plan", "session"])
  link.destroy()
})

test("reads nutrition one at a time, so an older read is never the last one sent", async () => {
  const reads: ((day: WireDay) => void)[] = []
  const nutrition: WatchNutrition = {
    day: jest.fn(() => new Promise<WireDay>((resolve) => reads.push(resolve))),
    save: jest.fn(async () => {}),
  }
  const link = new WatchLink("phone-1", nutrition)
  link.start()
  await connectWatch()
  void link.sendDay()
  void link.sendDay()
  expect(nutrition.day).toHaveBeenCalledTimes(1)

  reads[0]!(wireDay({ kcalEaten: 100 }))
  await jest.advanceTimersByTimeAsync(0)
  expect(nutrition.day).toHaveBeenCalledTimes(2)
  reads[1]!(wireDay({ kcalEaten: 425 }))
  await jest.advanceTimersByTimeAsync(0)

  const eaten = sentOf("day").map((message) => message.value.kcalEaten)
  expect(eaten).toEqual([100, 425])
  link.destroy()
})

async function connected(welcome: { key?: string } = {}, nutrition?: WatchNutrition) {
  const link = new WatchLink("phone-1", nutrition)
  link.start()
  await connectWatch(welcome)
  return link
}

test("sends the current session again until the watch confirms it", async () => {
  const link = await connected()
  useWatchStore.setState({ session, outbox: useWatchStore.getState().outbox + 1 })
  await jest.advanceTimersByTimeAsync(0)
  expect(idsOf("session")).toHaveLength(1)

  // No ack: sent again after 2 s, then after 4 s more.
  await jest.advanceTimersByTimeAsync(2000)
  expect(idsOf("session")).toHaveLength(2)
  await jest.advanceTimersByTimeAsync(2000)
  expect(idsOf("session")).toHaveLength(2)
  await jest.advanceTimersByTimeAsync(2000)
  expect(idsOf("session")).toHaveLength(3)

  fromWatch({ t: "ack", id: idsOf("session").at(-1)! }, 9)
  await jest.advanceTimersByTimeAsync(60_000)
  expect(idsOf("session")).toHaveLength(3)
  link.destroy()
})

test("acks what the watch sends, and says its version in its hello", async () => {
  const link = await connected()
  expect(sent()[0]!.value).toMatchObject({ syncVersion: SYNC_VERSION, phoneId: "phone-1" })
  fromWatch({ t: "session", session }, 42)
  await jest.advanceTimersByTimeAsync(0)
  expect(sentOf("ack").map((message) => message.value.frameId)).toEqual([42])
  link.destroy()
})

test("leaves unchanged favorites out of the day", async () => {
  let eaten = 100
  const favorites = [{ ref: "m1", name: "Rice", kcal: 500, protein: 10, carbs: 20, fat: 5 }]
  const nutrition: WatchNutrition = {
    day: jest.fn(async () => wireDay({ kcalEaten: eaten, favorites })),
    save: jest.fn(async () => {}),
  }
  const link = await connected({}, nutrition)
  eaten = 425
  await link.sendDay()
  await jest.advanceTimersByTimeAsync(0)

  const days = sentOf("day").map(({ value }) => [
    value.kcalEaten,
    value.favorites?.favorites.length,
  ])
  expect(days).toEqual([
    [100, 1],
    [425, undefined],
  ])
  link.destroy()
})

test("reports how a welcomed link went once it ends", async () => {
  const link = await connected()
  useWatchStore.setState({ session, outbox: useWatchStore.getState().outbox + 1 })
  await jest.advanceTimersByTimeAsync(0)
  fromWatch({ t: "ack", id: idsOf("session")[0]! }, 9)
  mockClient.listener.onStatus("disconnected")

  expect(reportSync).toHaveBeenCalledWith(
    "watch_sync_connected",
    expect.objectContaining({ watch_version: SYNC_VERSION }),
  )
  expect(reportSync).toHaveBeenCalledWith(
    "watch_sync_link_ended",
    expect.objectContaining({ reason: "dropped", acked: 1, resent: 0, failed: 0 }),
  )
  link.destroy()
})

test("reads what the watch sends back", async () => {
  const link = await connected()
  fromWatch({ t: "session", session: { ...session, pos: 1 } }, 2)
  expect(useWatchStore.getState().session?.pos).toBe(1)
  link.destroy()
})

const editsSent = () => sentOf("repCount").map((message) => message.value)

test("sends a count edited here, and again after a reconnect", async () => {
  const link = await connected()
  const edit = { id: "s1", pos: 0, reps: 7, auto: false, counted: 0, edits: 1, manual: true }
  const sentEdit = { sessionId: "s1", reps: 7, edits: 1, manual: true }
  useWatchStore.setState({ edit })
  await jest.advanceTimersByTimeAsync(0)
  expect(editsSent()).toMatchObject([sentEdit])

  mockClient.listener.onStatus("disconnected")
  await jest.advanceTimersByTimeAsync(1000)
  mockClient.sendFrame.mockClear()
  await connectWatch()
  expect(editsSent()).toMatchObject([sentEdit])
  link.destroy()
})

test("asks for an update when the watch runs another version", async () => {
  const link = new WatchLink("phone-1")
  link.start()
  mockClient.listener.onStatus("connected")
  plain({ t: "welcome", ok: false, v: SYNC_VERSION - 1 })
  useWatchStore.setState({ session, outbox: useWatchStore.getState().outbox + 1 })
  await jest.advanceTimersByTimeAsync(5000)

  expect(useWatchStore.getState().status).toBe("searching")
  expect(useWatchStore.getState().error).toMatch(/Update VoocHealth/)
  expect(sent().map((message) => message.t)).toEqual(["hello"])
  link.destroy()
})

test("pairs with the first watch that welcomes it, and shows the code to compare", async () => {
  usePairing.getState().setEnabled(true)
  const link = new WatchLink("phone-1")
  link.start()

  mockClient.listener.onStatus("connected")
  await shake(undefined, { watch: "w1" })
  fromWatch({ t: "welcome", v: SYNC_VERSION, ok: false, watch: "w1" }, 1)
  expect(useWatchStore.getState().status).toBe("approval")
  // The wearer compares this with what the watch shows.
  expect(useWatchStore.getState().code).toBe(watch!.channel!.code)
  expect(useWatchStore.getState().code).toMatch(/^\d{6}$/)
  expect(usePairing.getState()).toMatchObject({ watchId: "", pairKey: "" })

  fromWatch({ t: "welcome", v: SYNC_VERSION, ok: true, watch: "w1" }, 2)
  expect(useWatchStore.getState()).toMatchObject({ status: "connected", code: "" })
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.id", "w1")
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    "watch.pair-key",
    bytesToBase64(watch!.channel!.pairKey),
  )

  usePairing.getState().setEnabled(false)
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.id")
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.pair-key")
  expect(usePairing.getState()).toMatchObject({ watchId: "", pairKey: "" })
  link.destroy()
})

test("later links are authenticated by the saved key, which is kept", async () => {
  const pairKey = randomBytes(32)
  usePairing.setState({ enabled: true, watchId: "w1", pairKey: bytesToBase64(pairKey) })
  const link = new WatchLink("phone-1")
  link.start()

  await connectWatch({ watch: "w1" }, pairKey)
  expect(useWatchStore.getState().status).toBe("connected")
  expect(usePairing.getState().pairKey).toBe(bytesToBase64(pairKey))
  expect(SecureStore.setItemAsync).not.toHaveBeenCalledWith("watch.pair-key", expect.anything())
  link.destroy()
})

test("gives up on a watch that holds no key for this phone any more", async () => {
  usePairing.setState({ enabled: true, watchId: "w1", pairKey: bytesToBase64(randomBytes(32)) })
  mockClient.disconnect.mockImplementationOnce(async () => {
    mockClient.listener.onStatus("disconnected")
  })
  const link = new WatchLink("phone-1")
  link.start()

  mockClient.listener.onStatus("connected")
  // The watch lost its pairing, so it derives keys without one and the phone cannot open its welcome.
  await shake(undefined, { watch: "w1" })
  fromWatch({ t: "welcome", v: SYNC_VERSION, ok: false, watch: "w1" }, 1)
  expect(useWatchStore.getState().status).not.toBe("approval")

  await jest.advanceTimersByTimeAsync(6000)
  expect(useWatchStore.getState().error).toContain("Could not secure the link")
  expect(mockClient.disconnect).toHaveBeenCalled()
  link.destroy()
})

test("believes nothing in the clear but the welcome that opens the handshake", async () => {
  usePairing.setState({ enabled: true, watchId: "w1" })
  const link = new WatchLink("phone-1")
  link.start()

  mockClient.listener.onStatus("connected")
  plain({ t: "welcome", v: SYNC_VERSION, ok: true, watch: "w1", refused: "unpaired" })
  plain({ t: "welcome", v: SYNC_VERSION, ok: true, watch: "w1" })
  plain({ t: "session", session }, 2)
  await jest.advanceTimersByTimeAsync(0)
  expect(usePairing.getState().enabled).toBe(true)
  expect(useWatchStore.getState().status).toBe("searching")
  expect(useWatchStore.getState().session).toBeNull()
  expect(sent().map((message) => message.t)).toEqual(["hello"])
  link.destroy()
})

test("drops a sealed message it has seen, and one it cannot open", async () => {
  const link = await connected()
  const replayed: string[] = []
  const seal = (message: SyncMessage, id: number) => {
    const body = bytesToBinary(watch!.channel!.seal(binaryToBytes(encodeBody(message)))!)
    return splitFrames(body, 180, id)
  }
  const deliver = (frames: string[]) => {
    for (const frame of frames) mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }

  const first = seal({ t: "session", session: { ...session, pos: 1 } }, 5)
  replayed.push(...first)
  deliver(first)
  expect(useWatchStore.getState().session?.pos).toBe(1)

  deliver(seal({ t: "session", session: { ...session, rev: 2, pos: 2 } }, 6))
  expect(useWatchStore.getState().session?.pos).toBe(2)
  // An old frame from the air, played again, changes nothing.
  deliver(replayed)
  expect(useWatchStore.getState().session?.pos).toBe(2)

  // Neither does a message sealed with keys of someone else's.
  const stranger = establish("watch", newKeyPair(randomBytes), randomBytes(32), undefined)
  const forged = stranger
    ? bytesToBinary(
        stranger.seal(
          binaryToBytes(encodeBody({ t: "session", session: { ...session, rev: 9, pos: 3 } })),
        )!,
      )
    : ""
  deliver(splitFrames(forged, 180, 7))
  expect(useWatchStore.getState().session?.pos).toBe(2)
  link.destroy()
})

test.each([
  ["another watch", { watch: "w2" }, "A different watch answered"],
  ["a watch paired elsewhere", { ok: false, refused: "paired-elsewhere" as const }, "Unpair it"],
])("leaves %s and waits before looking again", async (_name, welcome, error) => {
  usePairing.setState({ enabled: true, watchId: "w1" })
  mockClient.disconnect.mockImplementationOnce(async () => {
    mockClient.listener.onStatus("disconnected")
  })
  const link = new WatchLink("phone-1")
  link.start()

  mockClient.listener.onStatus("connected")
  plain({ t: "welcome", v: SYNC_VERSION, ok: false, watch: "w1", ...welcome })
  expect(useWatchStore.getState().status).toBe("searching")
  expect(useWatchStore.getState().error).toContain(error)
  expect(mockClient.disconnect).toHaveBeenCalled()
  expect(usePairing.getState().watchId).toBe("w1")

  link.tick()
  await jest.advanceTimersByTimeAsync(29_000)
  expect(mockClient.connect).toHaveBeenCalledTimes(1)
  await jest.advanceTimersByTimeAsync(1000)
  expect(mockClient.connect).toHaveBeenCalledTimes(2)
  link.destroy()
})

test("forgets a watch whose wearer unpaired this phone, but not on another watch's say", async () => {
  usePairing.setState({ enabled: true, watchId: "w1" })
  const link = new WatchLink("phone-1")
  link.start()

  mockClient.listener.onStatus("connected")
  await shake(undefined, { watch: "w1" })
  fromWatch({ t: "welcome", v: SYNC_VERSION, ok: false, watch: "w2", refused: "unpaired" }, 1)
  expect(usePairing.getState().enabled).toBe(true)
  fromWatch({ t: "welcome", v: SYNC_VERSION, ok: false, refused: "unpaired", watch: "w1" }, 2)
  expect(usePairing.getState().enabled).toBe(false)
  link.destroy()
})

test("checks on a quiet watch and connects again if it does not answer", async () => {
  const link = await connected()
  const welcome = { t: "welcome", ok: true, v: SYNC_VERSION } as const
  const hellos = () => sent().filter((message) => message.t === "hello").length
  const before = hellos()

  await jest.advanceTimersByTimeAsync(10_000)
  expect(hellos()).toBe(before + 1)

  // An answer keeps the link, and is not taken for a new connection.
  const messages = sent().length
  fromWatch(welcome, 2)
  await jest.advanceTimersByTimeAsync(6000)
  expect(mockClient.disconnect).not.toHaveBeenCalled()
  expect(sent()).toHaveLength(messages)
  expect(jest.mocked(reportSync)).toHaveBeenCalledTimes(1)

  // The watch app restarted: nothing comes back.
  await jest.advanceTimersByTimeAsync(10_000)
  expect(mockClient.disconnect).toHaveBeenCalledTimes(1)
  link.destroy()
})

test("marks a workout the watch brings back after the link was lost", async () => {
  const link = await connected()
  const session: SharedSession = {
    id: "s1",
    rev: 1,
    plan: routine.name,
    status: "active",
    at: 1,
    end: 0,
    pos: 1,
    rest: 0,
    log: [[0, 0, 8, 1, 30]],
    skip: [],
  }
  fromWatch({ t: "session", session }, 2)
  expect(useWatchStore.getState().recovered).toBe("")

  mockClient.listener.onStatus("disconnected")
  mockClient.sendFrame.mockClear()
  await connectWatch()
  // Unchanged since the drop, and still worth asking about.
  fromWatch({ t: "session", session }, 4)

  expect(useWatchStore.getState().recovered).toBe("s1")
  useWatchStore.getState().close("s1")
  expect(useWatchStore.getState().recovered).toBe("")
  link.destroy()
})
