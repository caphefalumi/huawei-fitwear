import { useEffect } from "react"

import { keepInjuries } from "@/features/recovery"

import { keepPlanPreferences } from "../store/plan-preferences.store"
import { keepTrainingWeights } from "../store/training-weights.store"
import { keepWorkoutLog } from "../store/workout-log.store"

export function KeepSettings({ owner }: { owner: string }) {
  useEffect(() => {
    const stops = [
      keepPlanPreferences(owner),
      keepTrainingWeights(owner),
      keepInjuries(owner),
      keepWorkoutLog(owner),
    ]
    return () => stops.forEach((stop) => stop())
  }, [owner])
  return null
}
