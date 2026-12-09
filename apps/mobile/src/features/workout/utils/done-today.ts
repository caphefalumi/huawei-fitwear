import { dateKey } from "@/features/health"

import type { WorkoutSession } from "../hooks/workout-hooks"
import type { FinishedWorkout } from "../store/workout-log.store"

/**
 * Whether a routine was finished on the given day, as Fitbod and Apple Fitness mark it: from this
 * device's log (on the planner's clock) or from the account's saved workouts.
 */
export const routineDoneOn = (
  day: string,
  routine: string,
  finished: FinishedWorkout[],
  sessions: Pick<WorkoutSession, "completedAt" | "sessionTitle">[],
) =>
  finished.some((entry) => entry.date === day && entry.routine === routine) ||
  sessions.some(
    (session) =>
      session.completedAt !== null &&
      session.sessionTitle === routine &&
      dateKey(new Date(session.completedAt)) === day,
  )
