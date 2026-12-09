import { isRunningInExpoGo } from "expo"
import { useEffect, useRef, useState } from "react"
import { AppState, Platform } from "react-native"

import { showToast } from "@/components/feedback/toast"
import { useAuth } from "@/features/auth"
import { useMeals } from "@/features/meals"

import { syncMealsToDeviceHealth, type SyncableMeal } from "../api/meal-sync"
import { useHealthPrefs } from "../store/health-prefs.store"

/**
 * With "Sync meals" on, keeps Apple Health or Health Connect in step with the meals: a new,
 * edited or deleted meal goes there on its own, whichever screen changed it and whether it went
 * through at once or from the offline queue. It never asks for access; it writes what was allowed.
 */
export function MealHealthSync() {
  const { user } = useAuth()
  const { history, historyState } = useMeals()
  const enabled = useHealthPrefs((state) => state.syncMeals)
  const [foregrounded, setForegrounded] = useState(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const told = useRef(false)

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setForegrounded((value) => value + 1)
    })
    return () => subscription.remove()
  }, [])

  const userId = user?.id
  useEffect(() => {
    // An absent list is not an empty one: nothing is taken out of Health before the meals are known.
    if (!enabled || !userId || historyState !== "ready") return
    if ((Platform.OS !== "ios" && Platform.OS !== "android") || isRunningInExpoGo()) return
    const meals: SyncableMeal[] = history.map((meal) => ({
      id: meal.id,
      name: meal.name,
      mealType: meal.mealType,
      loggedAt: meal.loggedAt,
      kcal: meal.kcal,
      proteinG: meal.macros.protein,
      carbsG: meal.macros.carbs,
      fatG: meal.macros.fat,
    }))
    // One run at a time, each from the record the one before left.
    queue.current = queue.current.then(async () => {
      const { syncedMeals, update } = useHealthPrefs.getState()
      const result = await syncMealsToDeviceHealth(userId, meals, syncedMeals)
      if (JSON.stringify(result.synced) !== JSON.stringify(syncedMeals))
        update({ syncedMeals: result.synced })
      if (result.error && !told.current) {
        told.current = true
        showToast({
          message: `Not synced to ${Platform.OS === "ios" ? "Apple Health" : "Health Connect"}: ${result.error.message}`,
        })
      }
    })
  }, [enabled, userId, history, historyState, foregrounded])

  return null
}
