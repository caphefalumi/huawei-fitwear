import { create } from "zustand"

import type { Routine } from "@/features/workout"

import {
  mergeSessions,
  sameLog,
  type LiveReps,
  type SharedSession,
  type WireHeartRate,
  type WirePlan,
} from "./protocol"

export type WatchStatus = "off" | "searching" | "connecting" | "approval" | "connected"

/** A rest end that differs by less than this is the same rest. */
const REST_TOLERANCE_MS = 1500

export type LocalSession = Omit<SharedSession, "rev" | "rest"> & {
  restEndsAt: number
}

type WatchState = {
  status: WatchStatus
  error: string | null
  /** Six digits the wearer compares with the watch's while the status is "approval". */
  code: string
  session: SharedSession | null
  restEndsAt: number
  /** ID of the workout the watch last changed; empty if it has not touched one. */
  watchSessionId: string
  /** Counts changes that came from the watch, so screens know when to apply them. */
  remoteSeq: number
  outbox: number
  routine: Routine | null
  sessionOpen: boolean
  live: LiveReps | null
  /** The latest hand edit here of the count of the set on screen, which the watch takes too. */
  edit: LiveReps | null
  /** ID of the workout under way when the link to the watch was lost; empty otherwise. */
  lost: string
  /** ID of a workout the watch brought back after that, until the wearer says what to do. */
  recovered: string
  /** The heart rate the watch warns at, sent with the plan; 0 for no warning. */
  hrLimit: number
  /** The watch's heart rate readings for the workout under way. */
  heartRate: WatchHeartRate | null
  receiveHeartRate: (hr: WireHeartRate) => void
  publish: (session: LocalSession, routine: Routine) => void
  close: (id: string) => void
  receive: (remote: SharedSession) => void
}

export type WatchHeartRate = {
  /** The workout these readings belong to. */
  id: string
  /** [time in ms, bpm], oldest first. */
  samples: [number, number][]
  /** The latest reading and when it came. */
  bpm: number
  at: number
  /** The watch is warning the wearer that their heart rate has stayed above `limit`. */
  high: boolean
  limit: number
  /** When the phone last heard from the watch, by the phone's clock, which may differ from its. */
  receivedAt: number
}

/** Four hours of one reading a second. */
const MAX_HR_SAMPLES = 14_400

const closedIds = new Set<string>()

export const useWatchStore = create<WatchState>((set, get) => ({
  status: "off",
  error: null,
  code: "",
  session: null,
  restEndsAt: 0,
  watchSessionId: "",
  remoteSeq: 0,
  outbox: 0,
  routine: null,
  sessionOpen: false,
  live: null,
  edit: null,
  lost: "",
  recovered: "",
  hrLimit: 0,
  heartRate: null,

  receiveHeartRate: (hr) => {
    const current = get().heartRate
    const kept = current?.id === hr.id ? current.samples : []
    const last = kept.at(-1)?.[0] ?? 0
    // A message sent again, or out of order, adds nothing already held.
    const fresh = hr.at.flatMap((at, index): [number, number][] =>
      at > last ? [[at, hr.bpm[index]!]] : [],
    )
    const samples = [...kept, ...fresh].slice(-MAX_HR_SAMPLES)
    const latest = samples.at(-1)
    set({
      heartRate: {
        id: hr.id,
        samples,
        bpm: latest?.[1] ?? current?.bpm ?? 0,
        at: latest?.[0] ?? current?.at ?? 0,
        high: hr.high,
        limit: hr.limit,
        receivedAt: Date.now(),
      },
    })
  },

  publish: (local, routine) => {
    const { session, restEndsAt, outbox } = get()
    if (closedIds.has(local.id)) return
    const { restEndsAt: nextRestEndsAt, ...fields } = local
    const now = Date.now()
    if (session && session.id === local.id) {
      // A rest that has simply run out is not news: the watch times it too.
      const sameRest =
        Math.abs(Math.max(nextRestEndsAt, now) - Math.max(restEndsAt, now)) < REST_TOLERANCE_MS
      const same =
        sameRest &&
        session.status === local.status &&
        session.pos === local.pos &&
        sameLog(session.log, local.log) &&
        session.skip.length === local.skip.length
      if (same) return
    }
    set({
      session: {
        ...fields,
        rev: session && session.id === local.id ? session.rev + 1 : 1,
        rest: Math.min(3_600_000, Math.max(0, Math.round(nextRestEndsAt - now))),
      },
      restEndsAt: nextRestEndsAt,
      routine,
      outbox: outbox + 1,
    })
  },

  close: (id) => {
    closedIds.add(id)
    const { session, outbox, lost, recovered } = get()
    if (lost === id) set({ lost: "" })
    if (recovered === id) set({ recovered: "" })
    if (session?.id !== id) return
    set({
      session: { ...session, status: "closed", rev: session.rev + 1, rest: 0 },
      restEndsAt: 0,
      outbox: outbox + 1,
    })
  },

  receive: (remote) => {
    const { session, remoteSeq, outbox } = get()
    // A workout already saved here must not come back to be saved again.
    if (closedIds.has(remote.id) && remote.status !== "closed") {
      set({
        session: { ...remote, status: "closed", rev: remote.rev + 1, rest: 0 },
        restEndsAt: 0,
        outbox: outbox + 1,
      })
      return
    }
    const result = mergeSessions(session, remote)
    const { lost } = get()
    const back = remote.id === lost && remote.status !== "closed" && result.session.log.length > 0
    set({
      // The screen follows the workout the watch has touched, even if it brought nothing new.
      ...(back ? { lost: "", recovered: remote.id, watchSessionId: remote.id } : null),
      ...(result.changed
        ? {
            session: result.session,
            restEndsAt: result.session.rest ? Date.now() + result.session.rest : 0,
            watchSessionId: result.session.id,
            remoteSeq: remoteSeq + 1,
          }
        : null),
      ...(result.reply ? { outbox: outbox + 1 } : null),
    })
  },
}))

export function resetWatchSession() {
  closedIds.clear()
  useWatchStore.setState({
    session: null,
    restEndsAt: 0,
    routine: null,
    sessionOpen: false,
    watchSessionId: "",
    live: null,
    edit: null,
    lost: "",
    recovered: "",
    heartRate: null,
  })
}

export function toWirePlan(routine: Routine, hrLimit = 0): WirePlan {
  return {
    ...(hrLimit > 0 ? { hrLimit } : {}),
    name: routine.name.slice(0, 60),
    minutes: Math.round(routine.minutes),
    exercises: routine.exercises.map((item) => ({
      key: item.key,
      name: item.name.slice(0, 60),
      // Warm-up sets come first in the phone's set order, so the watch counts them as sets too.
      // Same rule as allSets() in workout/utils/warm-up.ts; importing it would make a cycle.
      sets: item.sets + (item.unit === "reps" ? Math.min(3, Math.max(0, item.warmUpSets ?? 0)) : 0),
      reps: item.reps,
      unit: item.unit,
      rest: Math.round(item.rest),
      // Supersets were removed from the app; the watch protocol still carries the field.
      superset: "",
    })),
  }
}
