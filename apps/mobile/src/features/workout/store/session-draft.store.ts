import { captureException } from "@/lib/analytics/posthog"
import { clearDraftPayload, readDraftPayload, writeDraftPayload } from "@/lib/storage/database"

import type { RoutineExercise } from "../utils/routines"

export type SessionDraft = {
  userId: string
  date: string
  routineName: string
  position: number
  weights: number[]
  /** `source` and `at` are the watch sync's, for merging sets logged while the link was down. */
  logged: ({ reps: number; weightKg: number; source?: number; at?: number } | undefined)[][]
  reps?: number
  skipped?: number[]
  exercises?: RoutineExercise[]
  startedAt: number
  /** Stable ID for retries of the completed-workout request. */
  saveId?: string
  /** Set when the draft has reached the summary but has not been saved. */
  finishedAt?: number
}

export async function readSessionDraft(userId: string): Promise<SessionDraft | null> {
  let payload: string | null
  try {
    payload = await readDraftPayload(userId)
  } catch {
    captureException(new Error("Could not read the workout draft."))
    return null
  }
  if (payload === null) return null
  try {
    const data: unknown = JSON.parse(payload)
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      (data as SessionDraft).userId !== userId ||
      typeof (data as SessionDraft).date !== "string" ||
      typeof (data as SessionDraft).routineName !== "string" ||
      !Number.isSafeInteger((data as SessionDraft).position) ||
      (data as SessionDraft).position < 0 ||
      !Array.isArray((data as SessionDraft).weights) ||
      !Array.isArray((data as SessionDraft).logged) ||
      ((data as SessionDraft).reps !== undefined &&
        typeof (data as SessionDraft).reps !== "number") ||
      ((data as SessionDraft).skipped !== undefined &&
        !Array.isArray((data as SessionDraft).skipped)) ||
      ((data as SessionDraft).exercises !== undefined &&
        !Array.isArray((data as SessionDraft).exercises)) ||
      !Number.isFinite((data as SessionDraft).startedAt) ||
      ((data as SessionDraft).finishedAt !== undefined &&
        !Number.isFinite((data as SessionDraft).finishedAt)) ||
      ((data as SessionDraft).saveId !== undefined &&
        typeof (data as SessionDraft).saveId !== "string")
    )
      return null
    const draft = data as SessionDraft
    // JSON stores empty slots as null; the session treats undefined as "not logged".
    return { ...draft, logged: draft.logged.map((sets) => sets.map((set) => set ?? undefined)) }
  } catch {
    return null
  }
}

export async function writeSessionDraft(draft: SessionDraft): Promise<void> {
  try {
    await writeDraftPayload(draft.userId, JSON.stringify(draft))
  } catch {
    captureException(new Error("Could not save the workout draft."))
  }
}

export async function clearSessionDraft(userId: string): Promise<void> {
  try {
    await clearDraftPayload(userId)
  } catch {
    captureException(new Error("Could not clear the workout draft."))
  }
}
