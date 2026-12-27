/**
 * Phone ↔ watch workout sync. Every message is a protobuf Envelope; proto/ holds the schema. The
 * types here are the app's own, converted when frames are built and read.
 * Mirrors apps/watch/entry/src/main/ets/features/link/SyncProtocol.ets — change both together.
 */

import { KEY_BYTES, SEALED } from "./secure-link"
import { voochealth } from "./sync-proto"

const { Envelope, ExerciseUnit, SessionStatus } = voochealth.watch.v1

/**
 * What both apps must run: the phone says it in its hello, the watch in its welcome. Raise it in both apps when one can no longer read the other.
 */
export const SYNC_VERSION = 10
const MAX_MESSAGE_CHARS = 16000
const MAX_EXERCISES = 30
const MAX_SETS = 20
export const MAX_FOOD_LOGS = 20
export const MAX_FAVORITES = 5
const HEADER_CHARS = 13
/** Numbers per finished set in `Session.finished_sets`. */
const LOG_FIELDS = 5
const MAX_LOGGED_AFTER_S = 10_000_000

export type PlanExercise = {
  key: string
  name: string
  sets: number
  reps: number
  unit: "reps" | "seconds"
  rest: number
  /** Adjacent exercises with the same non-empty value are a superset. */
  superset: string
}

export type WirePlan = {
  name: string
  minutes: number
  exercises: PlanExercise[]
  /** The heart rate the watch warns at, in bpm; left out for no warning. */
  hrLimit?: number
}

/** Heart rates a wrist sensor can really read; anything else is a bad reading. */
export const MIN_BPM = 25
export const MAX_BPM = 250
/** Readings in one heart rate message: the watch sends about every five seconds. */
export const MAX_HR_READINGS = 120

/** The wearer's heart rate from the watch: readings since the last message, oldest first. */
export type WireHeartRate = {
  id: string
  bpm: number[]
  at: number[]
  /** The watch is warning the wearer that their heart rate has stayed above `limit`. */
  high: boolean
  limit: number
}

/**
 * Where a finished set's count came from; the higher one wins a merge. `SHOWN` is a count nobody
 * counted on this device, `WRIST` the watch's sensor count, `HAND` one set by a person.
 */
export const SOURCE = { SHOWN: 0, WRIST: 1, HAND: 2 } as const

/** One finished set. `at` is when it was logged, in seconds after the workout started. */
export type SetEntry = [exercise: number, set: number, reps: number, source: number, at: number]

export type SharedSession = {
  id: string
  /** Raised on every change; the higher one wins a merge, except for the log, merged per set. */
  rev: number
  plan: string
  /** `done` is finished but not yet saved; `left` is unfinished, left on the phone; `closed` is saved or discarded. */
  status: "active" | "done" | "left" | "saved" | "closed"
  at: number
  /** Finish time, ms since the epoch; 0 while active. */
  end: number
  pos: number
  rest: number
  /** One entry per finished set. */
  log: SetEntry[]
  skip: number[]
}

/**
 * The set on the watch's screen while it is counted, sent by the watch on every change, and by
 * the phone on each hand edit there. Never merged into the session: it is gone once the set is done.
 *
 * A hand edit on either device is the count Done set records: the wrist's count moves it only
 * until then. The edit with more `edits` wins, and the watch wins a tie.
 */
export type LiveReps = {
  id: string
  pos: number
  /** The count Done set records: reps, or seconds for timed holds. */
  reps: number
  /** Counted from the wrist, not with the watch's buttons. From the phone, always false. */
  auto: boolean
  counted: number
  edits: number
  /** `reps` was set by hand, so the wrist's count no longer moves it. */
  manual: boolean
}

export type WireMacros = { protein: number; carbs: number; fat: number }

export type WireFavorite = WireMacros & { ref: string; name: string; kcal: number }

export type WireDay = {
  date: string
  /** Whose data this is, so one account's quick logs never reach another. */
  owner: string
  /** 0 until the profile is complete enough to have targets. */
  kcalTarget: number
  target: WireMacros
  kcalEaten: number
  eaten: WireMacros
  favorites: WireFavorite[]
  /** IDs of watch quick logs that these totals already include, or that were dropped. */
  applied: string[]
}

export type WireFoodLog = { id: string; ref: string; owner: string; at: number }

export type Refused = "paired-elsewhere" | "unpaired"

export type SyncMessage =
  /** `commit` commits to the phone's public key in the first hello of a link; a sealed one has none. */
  | { t: "hello"; v: number; phone: string; name?: string; commit?: Uint8Array }
  /**
   * `v` is the watch's SYNC_VERSION. `key` names the plan it holds, if any, and `watch` is its ID.
   * `refused` says why the wearer will not be asked about this phone. `pub` is the watch's public
   * key, in the welcome that answers a first hello and only there.
   */
  | {
      t: "welcome"
      v: number
      ok: boolean
      key?: string
      watch?: string
      refused?: Refused
      pub?: Uint8Array
    }
  /** The phone's public key, revealed after the watch's welcome. */
  | { t: "key"; pub: Uint8Array }
  /** `key` is the plan's ID from `planKey`, which the watch names in its next welcome. */
  | { t: "plan"; plan: WirePlan; key: string }
  | { t: "session"; session: SharedSession }
  /** The watch sends every change of the count, the phone its hand edits. */
  | { t: "reps"; live: LiveReps }
  /** Favorites are left out while they are unchanged. */
  | { t: "day"; day: WireDay | Omit<WireDay, "favorites"> }
  | { t: "food"; logs: WireFoodLog[] }
  /** The watch's heart rate readings during a workout, and whether it is warning the wearer. */
  | { t: "hr"; hr: WireHeartRate }
  /** The message with this frame ID arrived and was valid. */
  | { t: "ack"; id: number }

/** A short ID for a plan's content: an FNV-1a hash and the length of its JSON. */
export function planKey(plan: WirePlan): string {
  const json = JSON.stringify(plan)
  let hash = 0x811c9dc5
  for (let index = 0; index < json.length; index++) {
    hash = Math.imul(hash ^ json.charCodeAt(index), 0x01000193)
  }
  return `${(hash >>> 0).toString(16).padStart(8, "0")}${json.length.toString(36)}`
}

const STATUSES = ["active", "done", "closed", "left", "saved"] as const
/** In the order of the schema's Refusal, whose 0 is "unspecified". */
const REFUSALS = [undefined, "paired-elsewhere", "unpaired"] as const

/** The flat log as one entry per finished set; undefined if it does not split. */
function entries(flat: number[]) {
  if (flat.length % LOG_FIELDS !== 0) return undefined
  return Array.from(
    { length: flat.length / LOG_FIELDS },
    (_, index) => flat.slice(index * LOG_FIELDS, (index + 1) * LOG_FIELDS) as SetEntry,
  )
}

/** proto3 leaves out zeros and empty values, but protobuf.js writes every field that is set. */
function lean<T>(value: T): T {
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return value.map(lean) as T
  if (typeof value !== "object" || value === null) return value
  const kept = Object.entries(value).filter(
    ([, item]) =>
      item !== 0 && item !== "" && item !== false && !(Array.isArray(item) && item.length === 0),
  )
  return Object.fromEntries(kept.map(([key, item]) => [key, lean(item)])) as T
}

function toEnvelope(message: SyncMessage): voochealth.watch.v1.IEnvelope {
  switch (message.t) {
    case "hello":
      return {
        hello: {
          syncVersion: message.v,
          phoneId: message.phone,
          phoneName: message.name,
          keyCommit: message.commit,
        },
      }
    case "key":
      return { key: { publicKey: message.pub } }
    case "welcome":
      return {
        welcome: {
          syncVersion: message.v,
          accepted: message.ok,
          planKey: message.key,
          watchId: message.watch,
          refusal: REFUSALS.indexOf(message.refused),
          publicKey: message.pub,
        },
      }
    case "plan": {
      const { name, minutes, exercises, hrLimit } = message.plan
      const rows = exercises.map(({ reps, unit, rest, ...item }) => ({
        ...item,
        target: reps,
        unit:
          unit === "seconds" ? ExerciseUnit.EXERCISE_UNIT_SECONDS : ExerciseUnit.EXERCISE_UNIT_REPS,
        restSeconds: rest,
      }))
      return {
        plan: { key: message.key, name, minutes, exercises: rows, heartRateLimitBpm: hrLimit },
      }
    }
    case "session": {
      const session = message.session
      return {
        session: {
          id: session.id,
          revision: session.rev,
          planName: session.plan,
          // The schema's 0 is "unspecified", so the first status is 1.
          status: STATUSES.indexOf(session.status) + 1,
          startedAtMs: session.at,
          endedAtMs: session.end,
          position: session.pos,
          restRemainingMs: session.rest,
          finishedSets: session.log.flat(),
          skippedExerciseIndexes: session.skip,
        },
      }
    }
    case "reps": {
      const { id, pos, reps, auto, counted, edits, manual } = message.live
      const count = { reps, edits, manual, sessionId: id, position: pos }
      return { repCount: { ...count, fromWrist: auto, wristReps: counted } }
    }
    case "day": {
      const day = message.day
      const macros = ({ protein, carbs, fat }: WireMacros) => ({
        proteinG: protein,
        carbsG: carbs,
        fatG: fat,
      })
      return {
        day: {
          date: day.date,
          ownerId: day.owner,
          kcalTarget: day.kcalTarget,
          target: macros(day.target),
          kcalEaten: day.kcalEaten,
          eaten: macros(day.eaten),
          appliedLogIds: day.applied,
          favorites:
            "favorites" in day
              ? {
                  favorites: day.favorites.map((food) => ({
                    mealId: food.ref,
                    name: food.name,
                    kcal: food.kcal,
                    macros: macros(food),
                  })),
                }
              : undefined,
        },
      }
    }
    case "food": {
      const logs = message.logs.map(({ id, ref, owner, at }) => ({
        id,
        mealId: ref,
        ownerId: owner,
        loggedAtMs: at,
      }))
      return { foodLogBatch: { logs } }
    }
    case "hr": {
      const { id, bpm, at, high, limit } = message.hr
      return { heartRate: { sessionId: id, bpm, atMs: at, high, limitBpm: limit } }
    }
    case "ack":
      return { ack: { frameId: message.id } }
  }
}

/** Protobuf bytes, one per character like the frames that carry them. */
function toProto(envelope: voochealth.watch.v1.IEnvelope) {
  let bytes = ""
  for (const byte of Envelope.encode(lean(envelope)).finish()) bytes += String.fromCharCode(byte)
  return bytes
}

function fromProto(bytes: string): SyncMessage | undefined {
  const envelope = Envelope.decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0)))
  // The phone only ever receives these. Decoded fields left out read as zero or empty.
  const welcome = envelope.welcome as voochealth.watch.v1.Welcome | null
  if (welcome) {
    const { syncVersion, accepted, planKey: key, watchId: watch, publicKey: pub } = welcome
    const refused = REFUSALS[welcome.refusal]
    return {
      t: "welcome",
      v: syncVersion,
      ok: accepted,
      ...(key ? { key } : {}),
      ...(watch ? { watch } : {}),
      ...(refused ? { refused } : {}),
      ...(pub.length ? { pub: Uint8Array.from(pub) } : {}),
    }
  }
  const key = envelope.key as voochealth.watch.v1.Key | null
  if (key) return { t: "key", pub: Uint8Array.from(key.publicKey) }
  const session = envelope.session as voochealth.watch.v1.Session | null
  if (session) {
    return {
      t: "session",
      session: {
        id: session.id,
        rev: session.revision,
        plan: session.planName,
        // An unknown status reads as undefined, which the checks refuse.
        status: STATUSES[session.status - SessionStatus.SESSION_STATUS_ACTIVE]!,
        at: session.startedAtMs as number,
        end: session.endedAtMs as number,
        pos: session.position,
        rest: session.restRemainingMs,
        // One that does not split into sets is refused by the checks.
        log: entries(session.finishedSets)!,
        skip: [...session.skippedExerciseIndexes],
      },
    }
  }
  const count = envelope.repCount as voochealth.watch.v1.RepCount | null
  if (count) {
    const { sessionId, position, reps, fromWrist, wristReps, edits, manual } = count
    const live = { id: sessionId, pos: position, reps, auto: fromWrist, counted: wristReps }
    return { t: "reps", live: { ...live, edits, manual } }
  }
  const batch = envelope.foodLogBatch as voochealth.watch.v1.FoodLogBatch | null
  if (batch) {
    const logs = (batch.logs as voochealth.watch.v1.FoodLog[]).map((log) => ({
      id: log.id,
      ref: log.mealId,
      owner: log.ownerId,
      at: log.loggedAtMs as number,
    }))
    return { t: "food", logs }
  }
  const heart = envelope.heartRate as voochealth.watch.v1.HeartRate | null
  if (heart) {
    const { sessionId, bpm, atMs, high, limitBpm } = heart
    const hr = { id: sessionId, bpm: [...bpm], at: atMs.map(Number), high, limit: limitBpm }
    return { t: "hr", hr }
  }
  const ack = envelope.ack as voochealth.watch.v1.Ack | null
  return ack ? { t: "ack", id: ack.frameId } : undefined
}

/** The message as protobuf bytes, one per character. */
export function encodeBody(message: SyncMessage): string {
  return toProto(toEnvelope(message))
}

/** Splits a message into frames "#id.index.total#bytes" of at most `maxBytes`, one per byte. */
export function encodeFrames(message: SyncMessage, maxBytes: number, id: number): string[] {
  return splitFrames(encodeBody(message), maxBytes, id)
}

/** Frames for a body that is protobuf, or sealed. */
export function splitFrames(body: string, maxBytes: number, id: number): string[] {
  const size = Math.max(1, maxBytes - HEADER_CHARS)
  const total = Math.ceil(body.length / size)
  return Array.from(
    { length: total },
    (_, index) => `#${id % 1000}.${index}.${total}#${body.slice(index * size, (index + 1) * size)}`,
  )
}

export class FrameAssembler {
  /** Frame ID of the last message completed, so it can be acked. */
  lastId = -1
  /** Whether the last message returned came sealed, as opposed to in the clear. */
  lastSealed = false
  private id = -1
  private next = 0
  private text = ""

  /**
   * `open` unseals a sealed message, returning what was inside or undefined if it does not open.
   * Without it, a sealed message is dropped.
   */
  constructor(private readonly open?: (sealed: string) => string | undefined) {}

  /** Returns the whole message once its last frame arrives. Anything else is dropped. */
  push(frame: string): SyncMessage | undefined {
    const match = /^#(\d+)\.(\d+)\.(\d+)#/.exec(frame)
    if (!match) return undefined
    const [header, total] = [match[0], match[3]]
    const [id, index] = [Number(match[1]), Number(match[2])]
    if (index === 0) {
      this.id = id
      this.next = 0
      this.text = ""
    }
    if (id !== this.id || index !== this.next) {
      this.id = -1
      return undefined
    }
    this.text += frame.slice(header.length)
    this.next++
    if (this.text.length > MAX_MESSAGE_CHARS) {
      this.id = -1
      return undefined
    }
    if (this.next < Number(total)) return undefined
    this.lastId = this.id
    this.id = -1
    this.lastSealed = this.text.charCodeAt(0) === SEALED
    if (!this.lastSealed) return readMessage(this.text)
    const body = this.open?.(this.text)
    return body === undefined ? undefined : readMessage(body)
  }
}

const isCount = (value: unknown, max: number) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max
const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max

function isSession(session: SharedSession | undefined) {
  return (
    !!session &&
    isText(session.id, 64) &&
    session.id !== "" &&
    isCount(session.rev, 1_000_000) &&
    isText(session.plan, 60) &&
    STATUSES.includes(session.status) &&
    Number.isFinite(session.at) &&
    Number.isFinite(session.end) &&
    isCount(session.pos, MAX_EXERCISES * MAX_SETS) &&
    isCount(session.rest, 3_600_000) &&
    Array.isArray(session.log) &&
    session.log.length <= MAX_EXERCISES * MAX_SETS &&
    session.log.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === LOG_FIELDS &&
        isCount(entry[0], MAX_EXERCISES) &&
        isCount(entry[1], MAX_SETS) &&
        isCount(entry[2], 10000) &&
        isCount(entry[3], SOURCE.HAND) &&
        isCount(entry[4], MAX_LOGGED_AFTER_S),
    ) &&
    Array.isArray(session.skip) &&
    session.skip.length <= MAX_EXERCISES &&
    session.skip.every((index) => isCount(index, MAX_EXERCISES))
  )
}

const isLive = (live: LiveReps | undefined) =>
  !!live &&
  isText(live.id, 64) &&
  live.id !== "" &&
  isCount(live.pos, MAX_EXERCISES * MAX_SETS) &&
  isCount(live.reps, 10000) &&
  typeof live.auto === "boolean" &&
  isCount(live.counted, 10000) &&
  isCount(live.edits, 1_000_000) &&
  typeof live.manual === "boolean"

const isHeartRate = (hr: WireHeartRate | undefined) =>
  !!hr &&
  isText(hr.id, 64) &&
  hr.id !== "" &&
  Array.isArray(hr.bpm) &&
  Array.isArray(hr.at) &&
  hr.bpm.length === hr.at.length &&
  hr.bpm.length <= MAX_HR_READINGS &&
  hr.bpm.every((bpm) => Number.isInteger(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM) &&
  hr.at.every((at) => Number.isFinite(at) && at > 0) &&
  typeof hr.high === "boolean" &&
  isCount(hr.limit, MAX_BPM)

const isFoodLog = (log: WireFoodLog | undefined) =>
  !!log &&
  isText(log.id, 64) &&
  log.id !== "" &&
  isText(log.ref, 64) &&
  log.ref !== "" &&
  isText(log.owner, 64) &&
  Number.isFinite(log.at) &&
  log.at > 0

/** Input from the radio is untrusted: anything malformed is ignored. */
function readMessage(bytes: string): SyncMessage | undefined {
  let message: SyncMessage | undefined
  try {
    message = fromProto(bytes)
  } catch {
    return undefined
  }
  if (message?.t === "welcome") {
    // An odd key counts as no plan held, an odd ID as none given.
    const { key, watch, pub, ...welcome } = message
    // A public key of the wrong size cannot be used, so the welcome is dropped.
    if (pub && pub.length !== KEY_BYTES) return undefined
    return {
      ...welcome,
      ...(key && isText(key, 16) ? { key } : {}),
      ...(watch && isText(watch, 64) ? { watch } : {}),
      ...(pub ? { pub } : {}),
    }
  }
  if (message?.t === "key") return message.pub.length === KEY_BYTES ? message : undefined
  if (message?.t === "session") return isSession(message.session) ? message : undefined
  if (message?.t === "reps") return isLive(message.live) ? message : undefined
  if (message?.t === "ack") return isCount(message.id, 999) ? message : undefined
  if (message?.t === "hr") return isHeartRate(message.hr) ? message : undefined
  if (message?.t === "food") {
    return message.logs.length <= MAX_FOOD_LOGS && message.logs.every(isFoodLog)
      ? message
      : undefined
  }
  return undefined
}

/** Positive if `a` is the better record of one set: by source, then the later, then more reps. */
export const compareEntries = (a: SetEntry, b: SetEntry) =>
  a[3] - b[3] || a[4] - b[4] || a[2] - b[2]

/** One entry per set, the best one given, in a fixed order. */
export function mergeLogs(...logs: SetEntry[][]): SetEntry[] {
  const best = new Map<number, SetEntry>()
  for (const entry of logs.flat()) {
    const key = entry[0] * 100 + entry[1]
    const kept = best.get(key)
    if (!kept || compareEntries(entry, kept) > 0) best.set(key, entry)
  }
  return [...best.keys()].sort((a, b) => a - b).map((key) => best.get(key)!)
}

export const sameLog = (a: SetEntry[], b: SetEntry[]) =>
  a.length === b.length && JSON.stringify(mergeLogs(a)) === JSON.stringify(mergeLogs(b))

const sortedSkip = (skip: number[]) => [...skip].sort((a, b) => a - b)

/** Everything but `rev` and the running rest, which is a different number on each read. */
const sameState = (a: SharedSession, b: SharedSession) =>
  a.id === b.id &&
  a.status === b.status &&
  a.pos === b.pos &&
  a.at === b.at &&
  a.end === b.end &&
  sameLog(a.log, b.log) &&
  sortedSkip(a.skip).join() === sortedSkip(b.skip).join()

const sameContent = (a: SharedSession, b: SharedSession) => a.rev === b.rev && sameState(a, b)

/**
 * Orders two versions of one workout with the same `rev`. It looks only at their content, so both
 * devices pick the same one.
 */
function compareTied(a: SharedSession, b: SharedSession) {
  const key = (session: SharedSession) => [
    session.pos,
    STATUSES.indexOf(session.status),
    session.end,
    session.at,
    session.rest,
    session.skip.length,
    ...sortedSkip(session.skip),
  ]
  const [left, right] = [key(a), key(b)]
  const differs = left.findIndex((value, index) => value !== right[index])
  return differs < 0 ? 0 : left[differs]! - (right[differs] ?? -1)
}

/**
 * Merges two versions of the workout under way. For one workout the result does not depend on which
 * device runs it: the newer version wins, finished sets are merged one by one, and `closed` stays.
 */
export function mergeSessions(
  local: SharedSession | null,
  remote: SharedSession,
): { session: SharedSession; changed: boolean; reply: boolean } {
  if (!local || local.id !== remote.id) {
    const adopt =
      remote.status !== "closed" && (!local || local.status === "closed" || remote.at > local.at)
    return {
      session: adopt || !local ? remote : local,
      changed: adopt,
      reply: !adopt && local !== null,
    }
  }
  const newer = remote.rev - local.rev || compareTied(remote, local)
  const winner = newer > 0 ? remote : local
  const closed = local.status === "closed" || remote.status === "closed"
  const merged: SharedSession = {
    ...winner,
    status: closed ? "closed" : winner.status,
    log: mergeLogs(local.log, remote.log),
  }
  // A result neither newest version holds is a new one, so its `rev` goes above both.
  const held = [local, remote].some((side) => side.rev === winner.rev && sameState(side, merged))
  const session = { ...merged, rev: held ? winner.rev : winner.rev + 1 }
  return {
    session,
    changed: !sameContent(session, local),
    reply: !sameContent(session, remote),
  }
}
