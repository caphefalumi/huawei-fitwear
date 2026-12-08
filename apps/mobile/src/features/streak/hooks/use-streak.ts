import { useQuery } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"
import { Platform } from "react-native"

import { useAuth } from "@/features/auth"
import { readStepsToday } from "@/features/health/api/device-health"
import { localDate, useMeals } from "@/features/meals"
import { useWorkoutProgress } from "@/features/workout"
import { captureException } from "@/lib/analytics/posthog"
import { readAccountFile, writeAccountFile } from "@/lib/storage/account-file"

import { computeStreak, type Streak } from "../utils/streak"

/** Garmin's starting step goal. */
export const STEP_GOAL = 7500
const STEP_DAYS_FILE = "streak-step-days"

/**
 * Steps live on this device only, so the days the goal was reached are remembered here. Today
 * is checked again whenever the query refreshes.
 */
async function stepGoalDays(userId: string, today: string): Promise<string[]> {
  let days: string[] = []
  try {
    const saved: unknown = JSON.parse(readAccountFile(userId, STEP_DAYS_FILE) ?? "[]")
    if (Array.isArray(saved)) days = saved.filter((day): day is string => typeof day === "string")
  } catch (error) {
    captureException(error)
  }
  if (days.includes(today) || Platform.OS === "web") return days
  const steps = await readStepsToday().catch(() => null)
  if (steps === null || steps < STEP_GOAL) return days
  // A year is more than any streak needs to look back at.
  const next = [...days, today].sort().slice(-366)
  writeAccountFile(userId, STEP_DAYS_FILE, JSON.stringify(next))
  return next
}

export function useStepGoalDays() {
  const { user } = useAuth()
  const today = localDate()
  return useQuery({
    queryKey: ["streak", user?.id ?? "signed-out", "step-days", today],
    enabled: Boolean(user?.id),
    staleTime: 15 * 60_000,
    queryFn: () => stepGoalDays(user!.id, today),
  })
}

export type ActiveDays = {
  days: Set<string>
  /** Still waiting for a history, so the streak would read as broken. Show a placeholder. */
  loading: boolean
  /** A history could not be loaded at all. The streak is unknown, not zero. */
  unavailable: boolean
  refresh: () => Promise<void>
}

/** Days with a meal, a workout or the step goal reached, on the phone's own calendar. */
export function useActiveDays(): ActiveDays {
  const { history, historyState, refresh: refreshMeals } = useMeals()
  const workoutsQuery = useWorkoutProgress()
  const stepsQuery = useStepGoalDays()
  const workouts = workoutsQuery.data
  const steps = stepsQuery.data
  const days = useMemo(() => {
    const set = new Set<string>()
    for (const meal of history) set.add(meal.targetDate)
    // The server groups workouts by UTC day, so the local day comes from each start time.
    if (workouts?.sessions)
      for (const session of workouts.sessions) set.add(localDate(new Date(session.startedAt)))
    else for (const day of workouts?.byDate ?? []) if (day.sessionCount > 0) set.add(day.date)
    for (const day of steps ?? []) set.add(day)
    return set
  }, [history, workouts, steps])
  const fetching = (query: { isPending: boolean; fetchStatus: string }) =>
    query.isPending && query.fetchStatus === "fetching"
  const loading = historyState === "loading" || fetching(workoutsQuery) || fetching(stepsQuery)
  // "offline" and "error" mean no meals arrived at all, not that there are none.
  const unavailable = !loading && (historyState !== "ready" || workouts === undefined)
  const { refetch: refetchWorkouts } = workoutsQuery
  const refresh = useCallback(async () => {
    await Promise.all([refreshMeals(), refetchWorkouts({ throwOnError: true })])
  }, [refreshMeals, refetchWorkouts])
  return { days, loading, unavailable, refresh }
}

export function useStreak(): Streak & ActiveDays & { today: string } {
  const state = useActiveDays()
  const today = localDate()
  const streak = useMemo(() => computeStreak(state.days, today), [state.days, today])
  return { ...streak, ...state, today }
}
