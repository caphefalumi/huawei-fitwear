import { create } from "zustand"

import { dateKey } from "@/features/health"
import { isRecord, keepForAccount } from "@/lib/storage/account-file"

import { routineOn, type PlanInput } from "../utils/routines"

export type FinishedWorkout = { date: string; routine: string }

type WorkoutLogState = {
  finished: FinishedWorkout[]
  add: (workout: FinishedWorkout) => void
}

/** Only the last days matter: the full-body warning and today's done mark. */
const KEPT = 14

/**
 * Routines finished on the planner's days, kept on this device by `keepWorkoutLog`. The saved
 * workouts themselves are on the server; this only names which planned routine each one was.
 */
export const useWorkoutLog = create<WorkoutLogState>((set) => ({
  finished: [],
  add: (workout) => set((state) => ({ finished: [...state.finished, workout].slice(-KEPT) })),
}))

/** Keeps the signed-in account's finished routines on this device, across launches. */
export const keepWorkoutLog = (owner: string) =>
  keepForAccount(useWorkoutLog, owner, "workout-log", ["finished"], (saved) =>
    Array.isArray(saved.finished) &&
    saved.finished.every(
      (item) => isRecord(item) && typeof item.date === "string" && typeof item.routine === "string",
    )
      ? { finished: (saved.finished as FinishedWorkout[]).slice(-KEPT) }
      : {},
  )

const isFullBody = (routine: string) => routine.startsWith("Full Body")

const shift = (date: Date, days: number) => {
  const shifted = new Date(date)
  shifted.setDate(date.getDate() + days)
  return shifted
}

/**
 * True when starting this full-body routine today would mean full body on two days in a row:
 * one was finished yesterday, or tomorrow's plan is full body too.
 */
export function backToBackFullBody(
  routine: string,
  today: Date,
  input: PlanInput,
  finished: FinishedWorkout[],
) {
  if (!isFullBody(routine)) return false
  const yesterday = dateKey(shift(today, -1))
  return (
    finished.some((workout) => workout.date === yesterday && isFullBody(workout.routine)) ||
    isFullBody(routineOn(shift(today, 1), input).name)
  )
}
