import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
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

/** Days with a meal, a workout or the step goal reached, and whether they are still loading. */
export function useActiveDays() {
  const { history, historyState } = useMeals()
  const workoutsQuery = useWorkoutProgress()
  const workouts = workoutsQuery.data
  const steps = useStepGoalDays().data
  const days = useMemo(() => {
    const set = new Set<string>()
    for (const meal of history) set.add(meal.targetDate)
    for (const day of workouts?.byDate ?? []) if (day.sessionCount > 0) set.add(day.date)
    for (const day of steps ?? []) set.add(day)
    return set
  }, [history, workouts, steps])
  // Until both histories arrive the streak would read as broken, so callers show a placeholder.
  const loading =
    (historyState === "loading" && !history.length) ||
    (workoutsQuery.isPending && workoutsQuery.fetchStatus === "fetching")
  return { days, loading }
}

export function useStreak(): Streak & { loading: boolean } {
  const { days, loading } = useActiveDays()
  const today = localDate()
  const streak = useMemo(() => computeStreak(days, today), [days, today])
  return { ...streak, loading }
}
