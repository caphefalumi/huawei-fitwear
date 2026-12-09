import type { Routine } from "@/features/workout"

import MERGE_CASES from "../../../../../../proto/merge-cases.json"
import {
  encodeFrames,
  FrameAssembler,
  mergeLogs,
  mergeSessions,
  type SetEntry,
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
const HELLO_HEX = "0a17080a120270311a0fc49069e1bb876e2074686fe1baa169"
// The first hello of a link, committing to the key of KEY_HEX; the welcome that answers it.
const OPENING_HEX =
  "0a29080a120270311a0fc49069e1bb876e2074686fe1baa16922105737958cc7d7b90f705609c55af8691e"
const WELCOME_KEY_HEX =
  "1228080a220277313220493e82fc74464a59268817623d2053c5eb8e2cc4a988b4fee179ec6b010d531d"
const KEY_HEX = "4a220a2007a37cbc142093c8b755dc1b10e86cb426374ad16aa853ed0bdfc0b2b86d1c7c"
const WELCOME_HEX = "120c080a10011a026b3122027731"
const REFUSED_HEX = "1208080a22027731" + "2801"
const PLAN_HEX =
  "1a300a026b31120450757368180a22220a0b62656e63682d7072657373120b42656e6368207072657373180220082801303c"
const SESSION_HEX = "221f0a036f6e6510021a045075736820012880f0aacdac3338014a05000008011e"
const DAY_HEX =
  "32420a0a323032362d30332d30321202753118d00f2207086410c801183c286432060801100218033a016142170a150a026d3112045269636518f4032206080a10141805"
const TOTALS_HEX =
  "32290a0a323032362d30332d30321202753118d00f2207086410c801183c286432060801100218033a0161"
const FOOD_HEX = "3a180a160a056c6f672d3112026d311a0275312080f0aacdac33"
const REPS_HEX = "2a110a036f6e65100118042001280530013801"
const EDIT_HEX = "2a0d0a036f6e651001180630023801"
const ACK_HEX = "4202082a"
// Two heart rate readings with the warning on, and the plan of PLAN_HEX with a 180 bpm limit.
const HR_HEX = "521e0a036f6e6512049601b6011a0c80f0aacdac33e8f7aacdac33200128b401"
const PLAN_LIMIT_HEX =
  "1a330a026b31120450757368180a22220a0b62656e63682d7072657373120b42656e6368207072657373180220082801303c28b401"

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
  const welcome = { t: "welcome", v: 10, ok: true, watch: "w1" } as const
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
  const mine: SharedSession = { ...session, rev: 2, pos: 1, log: [[0, 0, 8, 1, 30]] }
  const theirs: SharedSession = { ...session, rev: 3, pos: 2, log: [[0, 1, 6, 1, 90]] }
  const merged = mergeSessions(mine, theirs)
  expect(merged.session.pos).toBe(2)
  expect(merged.session.log).toHaveLength(2)
  expect(merged.reply).toBe(true)
  expect(mergeSessions(theirs, merged.session).reply).toBe(false)
})

const merge = (a: SharedSession, b: SharedSession) => mergeSessions(a, b).session

/** What two devices must agree on; the order of the log and skips does not matter. */
const content = (value: SharedSession) => ({
  ...value,
  log: mergeLogs(value.log),
  skip: [...value.skip].sort(),
})

function expectProperties(a: SharedSession, b: SharedSession) {
  const merged = merge(a, b)
  expect(content(merge(b, a))).toEqual(content(merged))
  expect(content(merge(a, a))).toEqual(content(a))
  expect(content(merge(merged, b))).toEqual(content(merged))
  expect(content(merge(merged, a))).toEqual(content(merged))
}

test.each(MERGE_CASES as { name: string; a: SharedSession; b: SharedSession; merged: unknown }[])(
  "merge case: $name",
  ({ a, b, merged }) => {
    expect(merge(a, b)).toEqual(merged)
    expect(merge(b, a)).toEqual(merged)
    expectProperties(a, b)
  },
)

/** A fixed sequence of pseudo-random numbers below `max`, so a failure repeats. */
function random(seed: number) {
  let state = seed
  return (max: number) => {
    state = (Math.imul(state, 48271) >>> 0) % 0x7fffffff
    return state % max
  }
}

test("merging gives the same result whichever device runs it, and settles", () => {
  const next = random(7)
  const any = (): SharedSession => ({
    ...session,
    rev: 1 + next(3),
    status: (["active", "active", "done", "closed"] as const)[next(4)]!,
    end: next(3),
    pos: next(3),
    rest: next(2) * 1000,
    log: mergeLogs(
      Array.from({ length: next(4) }, (): SetEntry => [0, next(3), next(3), next(3), next(3)]),
    ),
    skip: [0, 1].filter(() => next(3) === 0),
  })
  for (let run = 0; run < 3000; run++) expectProperties(any(), any())
})

test("two devices that trained apart end with the same sets", () => {
  const start: SharedSession = { ...session, rev: 2, pos: 1, log: [[0, 0, 8, 1, 30]] }
  // The link is down: the phone logs the count it last saw, the watch counts on.
  let phone: SharedSession = { ...start, rev: 3, pos: 2, log: [...start.log, [0, 1, 5, 0, 90]] }
  let watch: SharedSession = {
    ...start,
    rev: 4,
    pos: 3,
    log: [...start.log, [0, 1, 10, 1, 95], [1, 0, 12, 2, 200]],
  }
  // Back in range, they send each other the workout until neither has news.
  let fromPhone = true
  for (let sends = 0; sends < 6; sends++) {
    const result = fromPhone ? mergeSessions(watch, phone) : mergeSessions(phone, watch)
    if (fromPhone) watch = result.session
    else phone = result.session
    if (!result.reply) break
    fromPhone = !fromPhone
  }
  expect(content(phone)).toEqual(content(watch))
  expect(phone.log).toEqual([
    [0, 0, 8, 1, 30],
    [0, 1, 10, 1, 95],
    [1, 0, 12, 2, 200],
  ])
})

test("publishing a corrected set sends it", () => {
  const publish = (reps: number) =>
    useWatchStore.getState().publish(
      {
        id: "one",
        plan: "Push",
        status: "active",
        at: 1000,
        end: 0,
        pos: 1,
        restEndsAt: 0,
        log: [[0, 0, reps, 2, 30]],
        skip: [],
      },
      routine,
    )
  publish(8)
  publish(9)
  expect(useWatchStore.getState().outbox).toBe(2)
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
    log: [[0, 0, 8, 1, 30]],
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
    const hello: SyncMessage = { t: "hello", v: 10, phone: "p1", name: "Điện thoại" }
    expect(proto(hello, 1)).toEqual([frame(HELLO_HEX)])
    const commit = Uint8Array.from(Buffer.from("5737958cc7d7b90f705609c55af8691e", "hex"))
    expect(proto({ ...hello, commit }, 1)).toEqual([frame(OPENING_HEX)])
    const pub = Uint8Array.from(Buffer.from(KEY_HEX.slice(8), "hex"))
    expect(proto({ t: "key", pub }, 2)).toEqual([frame(KEY_HEX, 2)])
    const plan = toWirePlan(routine)
    expect(proto({ t: "plan", plan, key: "k1" }, 8)).toEqual([frame(PLAN_HEX, 8)])
    expect(proto({ t: "session", session: protoSession }, 9)).toEqual([frame(SESSION_HEX, 9)])
    expect(proto({ t: "day", day }, 10)).toEqual([frame(DAY_HEX, 10)])
    const { favorites: _, ...totals } = day
    expect(proto({ t: "day", day: totals }, 10)).toEqual([frame(TOTALS_HEX, 10)])
    expect(proto({ t: "ack", id: 42 }, 13)).toEqual([frame(ACK_HEX, 13)])
    const edit = { id: "one", pos: 1, reps: 6, auto: false, counted: 0, edits: 2, manual: true }
    expect(proto({ t: "reps", live: edit }, 14)).toEqual([frame(EDIT_HEX, 14)])
    const limited = toWirePlan(routine, 180)
    expect(proto({ t: "plan", plan: limited, key: "k1" }, 15)).toEqual([frame(PLAN_LIMIT_HEX, 15)])
  })

  test("reads the watch's heart rate and rejects readings no sensor gives", () => {
    const hr = { id: "one", bpm: [150, 182], at: [AT, AT + 1000], high: true, limit: 180 }
    expect(read(frame(HR_HEX))).toEqual({ t: "hr", hr })
    // The phone writes the same bytes, so a round trip keeps every field.
    expect(read(proto({ t: "hr", hr }, 1)[0]!)).toEqual({ t: "hr", hr })
    const bad = [
      { ...hr, bpm: [150, 400] },
      { ...hr, bpm: [150, 10] },
      { ...hr, at: [AT] },
      { ...hr, id: "" },
      { ...hr, limit: 300 },
      { ...hr, bpm: Array(121).fill(150), at: Array(121).fill(AT) },
    ]
    for (const wrong of bad) expect(read(proto({ t: "hr", hr: wrong }, 1)[0]!)).toBeUndefined()
  })

  test("a new heart rate limit changes the plan key, so the watch is sent it", () => {
    expect(planKey(toWirePlan(routine, 180))).not.toBe(planKey(toWirePlan(routine)))
    expect(toWirePlan(routine, 0)).toEqual(toWirePlan(routine))
  })

  test("reads what the watch writes", () => {
    const watchPub = Uint8Array.from(Buffer.from(WELCOME_KEY_HEX.slice(20), "hex"))
    expect(read(frame(WELCOME_KEY_HEX))).toEqual({
      t: "welcome",
      v: 10,
      ok: false,
      watch: "w1",
      pub: watchPub,
    })
    // A key that is not 32 bytes cannot be used, so the welcome is dropped.
    expect(read(frame(WELCOME_KEY_HEX.replace("3220", "321f").slice(0, -2)))).toBeUndefined()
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
    expect(read(whole.slice(0, -1))).toBeUndefined()
    expect(read("#1.0.1#\xff\xff\xff")).toBeUndefined()
    expect(read(bytes({}))).toBeUndefined()
    const valid = { id: "one", revision: 1, planName: "Push", status: 1, startedAtMs: AT }
    expect(read(bytes({ session: { ...valid, status: 0 } }))).toBeUndefined()
    expect(read(bytes({ session: { ...valid, status: 6 as never } }))).toBeUndefined()
    expect(read(bytes({ session: { ...valid, finishedSets: [0, 0] } }))).toBeUndefined()
    expect(read(bytes({ session: { ...valid, id: "" } }))).toBeUndefined()
    expect(read(bytes({ session: valid }))).toMatchObject({ t: "session" })
  })

  test("carries a workout left on the phone unfinished", () => {
    const valid = { id: "one", revision: 1, planName: "Push", status: 4, startedAtMs: AT }
    expect(read(bytes({ session: valid }))).toMatchObject({
      t: "session",
      session: { status: "left" },
    })
  })

  test("carries a workout the wearer saved on the watch", () => {
    const valid = { id: "one", revision: 1, planName: "Push", status: 5, startedAtMs: AT }
    expect(read(bytes({ session: valid }))).toMatchObject({
      t: "session",
      session: { status: "saved" },
    })
  })

  test("a saved workout from the watch wins over the phone's finished copy, and closed stays", () => {
    const phone: SharedSession = { ...protoSession, status: "done", rev: 2 }
    const saved: SharedSession = { ...protoSession, status: "saved", rev: 3 }
    expect(mergeSessions(phone, saved).session.status).toBe("saved")
    const closed: SharedSession = { ...protoSession, status: "closed", rev: 2 }
    expect(mergeSessions(closed, saved).session.status).toBe("closed")
  })

  test("splits long messages into frames and puts them back together", () => {
    const log = Array.from({ length: 60 }, (_, i): SetEntry => [i % 30, i % 3, 10, 1, i])
    const long: SharedSession = { ...protoSession, log }
    const frames = proto({ t: "session", session: long }, 5, 40)
    expect(frames.length).toBeGreaterThan(3)
    expect(frames.every((part) => part.length <= 40)).toBe(true)
    const assembler = new FrameAssembler()
    const messages = frames.map((part) => assembler.push(part))
    expect(messages.at(-1)).toEqual({ t: "session", session: long })
  })
})
