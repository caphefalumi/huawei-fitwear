import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, useCallback, useContext, useState, type ReactNode } from "react"

import { showToast } from "@/components/feedback/toast"
import { useAuth } from "@/features/auth"
import { apiErrorMessage } from "@/lib/api/client"
import { QUEUED_MESSAGE, sendOrQueue } from "@/lib/offline/outbox"
import { persistQuery } from "@/lib/query/offline-cache"
import { refetchAllThrowing } from "@/lib/query/retry"

import { fetchWeights, putWeight } from "../api/health-api"

export type Sex = "Male" | "Female" | "Rather not say"
export type PlanPreferences = {
  goal: string
  activity: string
  sessions: number | null
  targetWeightKg: number | null
}
export type WeightLog = { id: string; loggedDate: string; weightKg: number }
export const GOALS = {
  weight_loss: "Lose fat",
  maintenance: "Maintain",
  muscle_gain: "Build muscle",
} as const
export const ACTIVITIES = {
  sedentary: "Sedentary (office job)",
  lightly_active: "Light (1-2 days/week)",
  moderately_active: "Moderate (3-5 days/week)",
  very_active: "Heavy (6-7 days/week)",
  extra_active: "Athlete (2x per day)",
} as const

export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

export function dateLabel(value: string, days = 0) {
  const date = new Date(`${value}T12:00:00`)
  date.setDate(date.getDate() + days)
  if (Number.isNaN(date.getTime())) return "Enter a valid date"
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}

type HealthContextValue = {
  weightKg: number | null
  weights: WeightLog[]
  weightUpdated: boolean
  saveWeight: (kg: number) => Promise<void>
  heightCm: number | null
  saveHeight: (cm: number) => Promise<void>
  sex: Sex | null
  saveSex: (next: Sex) => Promise<void>
  plan: PlanPreferences
  savePlan: (next: PlanPreferences) => Promise<void>
  loading: boolean
  refreshing: boolean
  error: string | null
  refresh: () => Promise<void>
}
const HealthContext = createContext<HealthContextValue | null>(null)

export const healthQueryKeys = {
  all: (userId: string) => ["health", userId] as const,
  weights: (userId: string) => [...healthQueryKeys.all(userId), "weights"] as const,
}

export function HealthProvider({ children }: { children: ReactNode }) {
  const { user, updateUser } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id
  const weightsQuery = useQuery({
    queryKey: userId ? healthQueryKeys.weights(userId) : ["health", "signed-out", "weights"],
    queryFn: ({ signal }) => fetchWeights(signal),
    enabled: Boolean(userId),
    networkMode: "always",
  })
  const [weightUpdated, setWeightUpdated] = useState(false)
  const weights = weightsQuery.data ?? []
  const loading = weightsQuery.isLoading
  const refreshing = weightsQuery.isFetching && !loading
  const error =
    weightsQuery.error instanceof Error
      ? apiErrorMessage(weightsQuery.error, "your health data")
      : null
  const saveWeightMutation = useMutation({
    mutationKey: [...healthQueryKeys.all(userId ?? "signed-out"), "save-weight"],
    // Offline, the weight is kept on the phone rather than waiting in memory.
    networkMode: "always",
    mutationFn: async (weightKg: number): Promise<{ weight: WeightLog; queued: boolean }> => {
      const date = dateKey()
      if (!userId) return { weight: await putWeight(weightKg, date), queued: false }
      const write = {
        id: `weight-${date}`,
        path: "/health/weight",
        method: "PUT",
        body: { weightKg, date },
        label: "weight",
      } as const
      const sent = await sendOrQueue(userId, write, () => putWeight(weightKg, date))
      if (!sent.queued) return { weight: sent.result, queued: false }
      return { weight: { id: `pending-${date}`, loggedDate: date, weightKg }, queued: true }
    },
    onSuccess: ({ weight, queued }) => {
      if (!userId) return
      queryClient.setQueryData<WeightLog[]>(healthQueryKeys.weights(userId), (previous = []) =>
        [...previous.filter((row) => row.loggedDate !== weight.loggedDate), weight].sort((a, b) =>
          a.loggedDate.localeCompare(b.loggedDate),
        ),
      )
      if (queued) {
        persistQuery(queryClient, healthQueryKeys.weights(userId))
        showToast({ message: QUEUED_MESSAGE })
      }
      setWeightUpdated(true)
    },
  })
  const { refetch: refetchWeights } = weightsQuery
  const refresh = useCallback(async () => {
    await refetchAllThrowing(refetchWeights)
  }, [refetchWeights])
  const saveWeight = async (weightKg: number) => {
    const { queued } = await saveWeightMutation.mutateAsync(weightKg)
    // The profile is read again from the server, which a queued weight has not reached.
    if (!queued) await updateUser({})
  }
  const saveSex = async (next: Sex) => {
    await updateUser({ gender: next === "Male" ? "male" : next === "Female" ? "female" : "other" })
  }
  const savePlan = async (next: PlanPreferences) => {
    const fitnessGoal = (Object.keys(GOALS) as (keyof typeof GOALS)[]).find(
      (key) => GOALS[key] === next.goal,
    )
    const activityLevel = (Object.keys(ACTIVITIES) as (keyof typeof ACTIVITIES)[]).find(
      (key) => ACTIVITIES[key] === next.activity,
    )
    await updateUser({
      ...(fitnessGoal ? { fitnessGoal } : {}),
      ...(activityLevel ? { activityLevel } : {}),
      ...(next.sessions !== null ? { weeklySessions: next.sessions } : {}),
      ...(next.targetWeightKg !== null ? { targetWeightKg: next.targetWeightKg } : {}),
    })
  }

  const plan: PlanPreferences = {
    goal: user?.fitnessGoal ? GOALS[user.fitnessGoal] : "Not set",
    activity: user?.activityLevel ? ACTIVITIES[user.activityLevel] : "Not set",
    sessions: user?.weeklySessions ?? null,
    targetWeightKg: user?.targetWeightKg ?? null,
  }
  return (
    <HealthContext.Provider
      value={{
        weightKg: weights.at(-1)?.weightKg ?? user?.currentWeightKg ?? null,
        weights,
        weightUpdated,
        saveWeight,
        heightCm: user?.heightCm ?? null,
        saveHeight: async (heightCm) => {
          await updateUser({ heightCm })
        },
        sex:
          user?.gender === "male"
            ? "Male"
            : user?.gender === "female"
              ? "Female"
              : user?.gender === "other"
                ? "Rather not say"
                : null,
        saveSex,
        plan,
        savePlan,
        loading,
        error,
        refreshing,
        refresh,
      }}
    >
      {children}
    </HealthContext.Provider>
  )
}

export function useHealth() {
  const value = useContext(HealthContext)
  if (!value) throw new Error("useHealth must be used inside HealthProvider")
  return value
}
