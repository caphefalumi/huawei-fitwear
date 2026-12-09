import { findExercise } from "./catalog"
import { LIMITS, prescriptionOf } from "./routine-edit"
import { routineMinutes, type Routine, type RoutineExercise } from "./routines"

/** A workout the coach suggested, as the server checked it. */
export type SuggestedWorkout = {
  title: string
  exercises: {
    id: string
    name: string
    sets: number
    reps: number
    unit: "reps" | "seconds"
    restSeconds: number
  }[]
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** Fewest exercises that still make a session. */
export const MIN_SUGGESTED_EXERCISES = 2

/**
 * The routine the user gets by using a coach workout in place of `target`: it keeps `target`'s name,
 * which is how a saved routine is matched to its day, and swaps in the coach's exercises. An
 * exercise this app version doesn't have is left out, and null means too few were left.
 */
export function routineFromSuggestion(target: Routine, workout: SuggestedWorkout): Routine | null {
  const seen = new Set<string>()
  const exercises = workout.exercises.flatMap((entry): RoutineExercise[] => {
    const known = findExercise(entry.id)
    if (!known || seen.has(known.key)) return []
    seen.add(known.key)
    const unit = entry.unit === "seconds" ? "seconds" : "reps"
    const reps = unit === "seconds" ? LIMITS.seconds : LIMITS.reps
    const item = {
      key: known.key,
      name: known.name,
      unit,
      sets: clamp(Math.round(entry.sets), LIMITS.sets.min, LIMITS.sets.max),
      reps: clamp(Math.round(entry.reps), reps.min, reps.max),
      rest: clamp(Math.round(entry.restSeconds), LIMITS.rest.min, LIMITS.rest.max),
    } as const
    return [{ ...item, prescription: prescriptionOf(item) }]
  })
  if (exercises.length < MIN_SUGGESTED_EXERCISES) return null
  return {
    name: target.name,
    sets: exercises.reduce((sum, item) => sum + item.sets, 0),
    minutes: routineMinutes(exercises),
    exercises,
  }
}
