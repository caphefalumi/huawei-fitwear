import { router } from "expo-router"
import { useState } from "react"

import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { posthog } from "@/lib/analytics/posthog"

import { useMeals, type MealLog } from "../hooks/meals-hooks"

/**
 * Copies a logged meal into a new draft for today, where the portions can be changed before it
 * is logged. Asks first when that would replace a meal that is not logged yet.
 */
export function useLogAgain() {
  const { items, startFromMeal } = useMeals()
  const [pending, setPending] = useState<MealLog | null>(null)
  const start = (meal: MealLog) => {
    startFromMeal(meal)
    posthog?.capture("meal_logged_again_started", { item_count: meal.items.length })
    router.push("/meal")
  }
  const logAgain = (meal: MealLog) => {
    if (items.length) setPending(meal)
    else start(meal)
  }
  const dialog = (
    <ConfirmDialog
      visible={pending !== null}
      title="Replace your unsaved meal?"
      message="You have a meal that is not logged yet. Logging this one again replaces it."
      confirmLabel="Replace"
      cancelLabel="Keep it"
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const meal = pending
        setPending(null)
        if (meal) start(meal)
      }}
    />
  )
  return { logAgain, dialog }
}
