import type { Routine } from "@/features/workout"

import {
  encodeFrames,
  FrameAssembler,
  mergeSessions,
  planKey,
  type SharedSession,
  type SyncMessage,
  type WireDay,
} from "../protocol"
import { resetWatchSession, toWirePlan, useWatchStore } from "../store"
import { voochealth } from "../sync-proto"

const { Envelope } = voochealth.watch.v1

/**
 * Envelopes in hex, written and read the same way by the watch's protocol test.
 * 1764320000000 needs more than 32 bits.
 */
const HELLO_HEX = "0a170808120270311a0fc49069e1bb876e2074686fe1baa169"
const WELCOME_HEX = "120c080810011a026b3122027731"
/** Version 8, not accepted, watch "w1", paired with another phone. */
const REFUSED_HEX = "1208080822027731" + "2801"
const PLAN_HEX =
  "1a300a026b31120450757368180a22220a0b62656e63682d7072657373120b42656e6368207072657373180220082801303c"
const SESSION_HEX = "221d0a036f6e6510021a045075736820012880f0aacdac3338014a03000008"
const DAY_HEX =
  "32420a0a323032362d30332d30321202753118d00f2207086410c801183c286432060801100218033a016142170a150a026d3112045269636518f4032206080a10141805"
const TOTALS_HEX =
  "32290a0a323032362d30332d30321202753118d00f2207086410c801183c286432060801100218033a0161"
const FOOD_HEX = "3a180a160a056c6f672d3112026d311a0275312080f0aacdac33"
const REPS_HEX = "2a110a036f6e65100118042001280530013801"
const EDIT_HEX = "2a0d0a036f6e651001180630023801"
const ACK_HEX = "4202082a"

/** A frame as sent: the header, then one character per byte. */
const frame = (hex: string, id = 1) =>
  `#${id}.0.1#` + String.fromCharCode(...(hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16)))

const session: SharedSession = {
  id: "one",
  rev: 1,
  plan: "Push",
  status: "active",
  at: 1000,
  end: 0,
  pos: 0,
  rest: 0,
  log: [],
  skip: [],
}

const routine: Routine = {
  name: "Push",
  sets: 2,
  minutes: 10,
  exercises: [
    {
      key: "bench-press",
      name: "Bench press",
      prescription: "2x8",
      sets: 2,
      reps: 8,
      unit: "reps",
      rest: 60,
    },
  ],
}

beforeEach(() => {
  resetWatchSession()
  useWatchStore.setState({ remoteSeq: 0, outbox: 0 })
})

test("reads the watch's welcome and ignores junk", () => {
  const read = (text: string) => new FrameAssembler().push(text)
  const welcome = { t: "welcome", v: 8, ok: true, watch: "w1" } as const
  expect(read(frame(WELCOME_HEX))).toEqual({ ...welcome, key: "k1" })
  expect(read(frame(REFUSED_HEX))).toEqual({ ...welcome, ok: false, refused: "paired-elsewhere" })
  // A key too long to be one counts as no plan held.
  const [long] = encodeFrames({ ...welcome, key: "k".repeat(17) }, 180, 1)
  expect(read(long!)).toEqual(welcome)
  expect(read("VoocHealth Watch Ready")).toBeUndefined()
  expect(read("#1.1.2#tail")).toBeUndefined()
})

test("gives a plan a short key that changes with its content", () => {
  const plan = toWirePlan(routine)
  const key = planKey(plan)
  expect(key.length).toBeLessThanOrEqual(16)
  expect(planKey(toWirePlan(routine))).toBe(key)
  expect(planKey({ ...plan, exercises: [{ ...plan.exercises[0]!, reps: 9 }] })).not.toBe(key)
})

test("never loses a finished set when both devices changed", () => {
  const mine: SharedSession = { ...session, rev: 2, pos: 1, log: [[0, 0, 8]] }
  const theirs: SharedSession = { ...session, rev: 3, pos: 2, log: [[0, 1, 6]] }
  const merged = mergeSessions(mine, theirs, false)
  expect(merged.session.pos).toBe(2)
  expect(merged.session.log).toHaveLength(2)
  expect(merged.reply).toBe(true)
  expect(mergeSessions(theirs, merged.session, true).reply).toBe(false)
})

test("publishing an unchanged workout sends nothing", () => {
  const publish = () =>
    useWatchStore.getState().publish(
      {
        id: "one",
        plan: "Push",
        status: "active",
        at: 1000,
        end: 0,
        pos: 0,
        restEndsAt: 0,
        log: [],
        skip: [],
      },
      routine,
    )
  publish()
  publish()
  expect(useWatchStore.getState().outbox).toBe(1)
  expect(useWatchStore.getState().session?.rev).toBe(1)
})

test("a workout saved on the phone cannot be brought back by the watch", () => {
  useWatchStore.getState().receive(session)
  expect(useWatchStore.getState().remoteSeq).toBe(1)
  useWatchStore.getState().close("one")
  useWatchStore.getState().receive({ ...session, rev: 9, status: "done" })
  expect(useWatchStore.getState().session?.status).toBe("closed")
  expect(useWatchStore.getState().remoteSeq).toBe(1)
})

test("sends the watch only what it needs from a routine", () => {
  expect(toWirePlan(routine)).toEqual({
    name: "Push",
    minutes: 10,
    exercises: [
      {
        key: "bench-press",
        name: "Bench press",
        sets: 2,
        reps: 8,
        unit: "reps",
        rest: 60,
        superset: "",
      },
    ],
  })
})

test("reads the count of the set on the watch and drops a malformed one", () => {
  const live = { id: "one", pos: 2, reps: 7, auto: true, counted: 6, edits: 1, manual: true }
  const [frame] = encodeFrames({ t: "reps", live }, 180, 4)
  expect(new FrameAssembler().push(frame!)).toEqual({ t: "reps", live })
  for (const bad of [
    { ...live, id: "" },
    { ...live, reps: 10_001 },
    { ...live, pos: 601 },
    { ...live, counted: 10_001 },
    { ...live, edits: 1_000_001 },
  ]) {
    const [junk] = encodeFrames({ t: "reps", live: bad }, 180, 5)
    expect(new FrameAssembler().push(junk!)).toBeUndefined()
  }
})

describe("protobuf", () => {
  const AT = 1764320000000
  const protoSession: SharedSession = {
    id: "one",
    rev: 2,
    plan: "Push",
    status: "active",
    at: AT,
    end: 0,
    pos: 1,
    rest: 0,
    log: [[0, 0, 8]],
    skip: [],
  }
  const day: WireDay = {
    date: "2026-03-02",
    owner: "u1",
    kcalTarget: 2000,
    target: { protein: 100, carbs: 200, fat: 60 },
    kcalEaten: 100,
    eaten: { protein: 1, carbs: 2, fat: 3 },
    favorites: [{ ref: "m1", name: "Rice", kcal: 500, protein: 10, carbs: 20, fat: 5 }],
    applied: ["a"],
  }
  const proto = (message: SyncMessage, id: number, maxBytes = 180) =>
    encodeFrames(message, maxBytes, id)
  const read = (text: string) => new FrameAssembler().push(text)
  const bytes = (envelope: voochealth.watch.v1.IEnvelope) =>
    "#1.0.1#" + String.fromCharCode(...Envelope.encode(envelope).finish())

  test("writes exactly what the watch's test reads", () => {
    const hello: SyncMessage = { t: "hello", v: 8, phone: "p1", name: "Điện thoại" }
    expect(proto(hello, 1)).toEqual([frame(HELLO_HEX)])
    const plan = toWirePlan(routine)
    expect(proto({ t: "plan", plan, key: "k1" }, 8)).toEqual([frame(PLAN_HEX, 8)])
    expect(proto({ t: "session", session: protoSession }, 9)).toEqual([frame(SESSION_HEX, 9)])
    expect(proto({ t: "day", day }, 10)).toEqual([frame(DAY_HEX, 10)])
    const { favorites: _, ...totals } = day
    expect(proto({ t: "day", day: totals }, 10)).toEqual([frame(TOTALS_HEX, 10)])
    expect(proto({ t: "ack", id: 42 }, 13)).toEqual([frame(ACK_HEX, 13)])
    const edit = { id: "one", pos: 1, reps: 6, auto: false, counted: 0, edits: 2, manual: true }
    expect(proto({ t: "reps", live: edit }, 14)).toEqual([frame(EDIT_HEX, 14)])
  })

  test("reads what the watch writes", () => {
    expect(read(frame(SESSION_HEX))).toEqual({ t: "session", session: protoSession })
    expect(read(frame(FOOD_HEX))).toEqual({
      t: "food",
      logs: [{ id: "log-1", ref: "m1", owner: "u1", at: AT }],
    })
    expect(read(frame(REPS_HEX))).toEqual({
      t: "reps",
      live: { id: "one", pos: 1, reps: 4, auto: true, counted: 5, edits: 1, manual: true },
    })
    expect(read(frame(ACK_HEX))).toEqual({ t: "ack", id: 42 })
  })

  test("ignores broken or invalid bytes", () => {
    const whole = frame(SESSION_HEX)
    // Cut short, not protobuf at all, no known message.
    expect(read(whole.slice(0, -1))).toBeUndefined()
    expect(read("#1.0.1#\xff\xff\xff")).toBeUndefined()
    expect(read(bytes({}))).toBeUndefined()
    // Well-formed but invalid: an unspecified or unknown status, a log not in threes, no ID.
    const valid = { id: "one", revision: 1, planName: "Push", status: 1, startedAtMs: AT }
    expect(read(bytes({ session: { ...valid, status: 0 } }))).toBeUndefined()
    expect(read(bytes({ session: { ...valid, status: 4 as never } }))).toBeUndefined()
    expect(read(bytes({ session: { ...valid, finishedSets: [0, 0] } }))).toBeUndefined()
    expect(read(bytes({ session: { ...valid, id: "" } }))).toBeUndefined()
    expect(read(bytes({ session: valid }))).toMatchObject({ t: "session" })
  })

  test("splits long messages into frames and puts them back together", () => {
    const log = Array.from({ length: 60 }, (_, i): [number, number, number] => [i % 30, i % 3, 10])
    const long: SharedSession = { ...protoSession, log }
    const frames = proto({ t: "session", session: long }, 5, 40)
    expect(frames.length).toBeGreaterThan(3)
    expect(frames.every((part) => part.length <= 40)).toBe(true)
    const assembler = new FrameAssembler()
    const messages = frames.map((part) => assembler.push(part))
    expect(messages.at(-1)).toEqual({ t: "session", session: long })
  })
})
