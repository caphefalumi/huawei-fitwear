import * as SecureStore from "expo-secure-store"

import type { WatchBleListener } from "@/features/ble"
import type { Routine } from "@/features/workout"

import { usePairing } from "../pairing.store"
import {
  encodeFrames,
  planKey,
  type SharedSession,
  type SyncMessage,
  SYNC_VERSION,
  type WireDay,
} from "../protocol"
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
  usePairing.setState({ enabled: false, watchId: "" })
})
afterEach(() => jest.useRealTimers())

const NONE = { protein: 0, carbs: 0, fat: 0 }

/** A whole day, as nutrition.ts builds it, with what a test cares about. */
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

test("remembers the watch only after a connection works, and reconnects after a drop", async () => {
  usePairing.getState().setEnabled(true)
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled()

  const link = new WatchLink("phone-1")
  link.start()
  expect(mockClient.connect).toHaveBeenCalledTimes(1)
  mockClient.listener.onStatus("connected")
  for (const frame of encodeFrames({ t: "welcome", v: SYNC_VERSION, ok: true }, 180, 1)) {
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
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
  const deliver = (message: Parameters<typeof encodeFrames>[0], id: number) => {
    for (const frame of encodeFrames(message, 180, id)) {
      mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
    }
  }
  const live = { id: "s1", pos: 0, reps: 4, auto: true, counted: 3, edits: 1, manual: true }

  // Nothing is taken from a watch that has not been welcomed yet.
  mockClient.listener.onStatus("connected")
  deliver({ t: "reps", live }, 1)
  expect(useWatchStore.getState().live).toBeNull()

  deliver({ t: "welcome", v: SYNC_VERSION, ok: true }, 2)
  deliver({ t: "reps", live }, 3)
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

/** Connects and is welcomed, then hands the watch a plan long enough for several frames. */
async function sendPlan(welcome: { key?: string } = {}) {
  const link = await connected(welcome)
  useWatchStore.setState({ routine })
  await jest.advanceTimersByTimeAsync(0)
  return link
}

const header = (frame: string) => /^#(\d+)\.(\d+)\.(\d+)#/.exec(frame)!.slice(1).map(Number)

/** The messages the phone sent, rebuilt from their frames. */
function sent() {
  const texts = new Map<number, string>()
  for (const [frame] of mockClient.sendFrame.mock.calls) {
    const [id, index] = header(frame)
    const body = frame.slice(frame.indexOf("#", 1) + 1)
    texts.set(id!, (index === 0 ? "" : texts.get(id!)) + body)
  }
  return [...texts].map(([id, body]) => {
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

  const plan = mockClient.sendFrame.mock.calls.filter(([frame]) => header(frame)[0] === 2)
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

  const small = mockClient.sendFrame.mock.calls.filter(
    ([frame]) => header(frame)[0] === 2 && frame.length <= 20,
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
  mockClient.listener.onStatus("connected")
  for (const frame of encodeFrames({ t: "welcome", v: SYNC_VERSION, ok: true }, 180, 1)) {
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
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

/** Connects and is welcomed. */
async function connected(welcome: { key?: string } = {}, nutrition?: WatchNutrition) {
  const link = new WatchLink("phone-1", nutrition)
  link.start()
  mockClient.listener.onStatus("connected")
  fromWatch({ t: "welcome", ok: true, v: SYNC_VERSION, ...welcome }, 1)
  await jest.advanceTimersByTimeAsync(0)
  return link
}

function fromWatch(message: SyncMessage, id: number) {
  for (const frame of encodeFrames(message, 180, id)) {
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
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

/** The hand edits of the count the phone sent, oldest first. */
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
  mockClient.listener.onStatus("connected")
  fromWatch({ t: "welcome", ok: true, v: SYNC_VERSION }, 2)
  await jest.advanceTimersByTimeAsync(0)
  expect(editsSent()).toMatchObject([sentEdit])
  link.destroy()
})

test("asks for an update when the watch runs another version", async () => {
  const link = new WatchLink("phone-1")
  link.start()
  mockClient.listener.onStatus("connected")
  fromWatch({ t: "welcome", ok: true, v: SYNC_VERSION - 1 }, 1)
  useWatchStore.setState({ session, outbox: useWatchStore.getState().outbox + 1 })
  await jest.advanceTimersByTimeAsync(5000)

  expect(useWatchStore.getState().status).toBe("searching")
  expect(useWatchStore.getState().error).toMatch(/Update VoocHealth/)
  expect(sent().map((message) => message.t)).toEqual(["hello"])
  link.destroy()
})

const welcomeFrom = (over: Partial<Extract<SyncMessage, { t: "welcome" }>>) => {
  mockClient.listener.onStatus("connected")
  const message: SyncMessage = { t: "welcome", v: SYNC_VERSION, ok: true, watch: "w1", ...over }
  for (const frame of encodeFrames(message, 180, 1)) {
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
}

test("pairs with the first watch that welcomes it, until that watch is forgotten", () => {
  usePairing.getState().setEnabled(true)
  const link = new WatchLink("phone-1")
  link.start()

  welcomeFrom({ ok: false })
  expect(usePairing.getState().watchId).toBe("")
  welcomeFrom({})
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.id", "w1")

  usePairing.getState().setEnabled(false)
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.id")
  expect(usePairing.getState().watchId).toBe("")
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

  welcomeFrom(welcome)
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

test("forgets a watch whose wearer unpaired this phone, but not on another watch's say", () => {
  usePairing.setState({ enabled: true, watchId: "w1" })
  const link = new WatchLink("phone-1")
  link.start()

  welcomeFrom({ watch: "w2", ok: false, refused: "unpaired" })
  expect(usePairing.getState().enabled).toBe(true)
  welcomeFrom({ ok: false, refused: "unpaired" })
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
    log: [[0, 0, 8]],
    skip: [],
  }
  fromWatch({ t: "session", session }, 2)
  expect(useWatchStore.getState().recovered).toBe("")

  mockClient.listener.onStatus("disconnected")
  mockClient.listener.onStatus("connected")
  fromWatch({ t: "welcome", ok: true, v: SYNC_VERSION }, 3)
  // Unchanged since the drop, and still worth asking about.
  fromWatch({ t: "session", session }, 4)

  expect(useWatchStore.getState().recovered).toBe("s1")
  useWatchStore.getState().close("s1")
  expect(useWatchStore.getState().recovered).toBe("")
  link.destroy()
})
