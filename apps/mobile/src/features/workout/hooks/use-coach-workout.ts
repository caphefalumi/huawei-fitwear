import { useAuth } from "@/features/auth"

import { usePlanPreferences, useRoutines } from "../store/plan-preferences.store"
import { routineFromSuggestion, type SuggestedWorkout } from "../utils/coach-workout"
import { REST_DAY } from "../utils/routines"

/**
 * Lets a coach workout become the user's next session. It takes the place of today's routine, or of
 * the next one on a rest day, and the routine screen can reset it to the generated one.
 */
export function useCoachWorkout() {
  const { user } = useAuth()
  const pair = useRoutines()
  const { saveRoutine } = usePlanPreferences()
  const target = pair.today.exercises.length ? pair.today : pair.next
  return {
    /** Name of the routine this replaces, or null when the plan has no session to replace. */
    replaces: target === REST_DAY || !target.exercises.length ? null : target.name,
    /** True on today's session, false when it replaces the next one. */
    isToday: target === pair.today,
    /** Saves the workout on this phone. Throws when it cannot, so the card can say so. */
    apply(workout: SuggestedWorkout) {
      if (!user || target === REST_DAY) throw new Error("No session to replace.")
      const routine = routineFromSuggestion(target, workout)
      if (!routine) throw new Error("This app doesn't have enough of these exercises yet.")
      saveRoutine(user.id, routine)
      return routine
    },
  }
}
