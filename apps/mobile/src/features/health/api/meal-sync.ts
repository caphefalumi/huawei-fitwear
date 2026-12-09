import {
  deleteMealFromDeviceHealth,
  writeMealToDeviceHealth,
  type HealthMeal,
} from "./device-health"

/** Meals logged within this long are written; older ones are left out of Health. */
export const MEAL_SYNC_WINDOW_MS = 7 * 24 * 3_600_000

/** The meals already written: meal id to the fingerprint of what was written. */
export type SyncedMeals = Record<string, string>

export type SyncableMeal = Omit<HealthMeal, "userId">

/** What was written, so an edit to the time, type or nutrition is noticed but nothing else is. */
export function mealFingerprint(meal: SyncableMeal) {
  return [
    meal.mealType,
    new Date(meal.loggedAt).getTime(),
    Math.round(meal.kcal),
    Math.round(meal.proteinG * 10),
    Math.round(meal.carbsG * 10),
    Math.round(meal.fatG * 10),
  ].join("|")
}

/**
 * Works out what to write and what to take out of Health. `meals` is every meal the account has,
 * so one missing from it was deleted. Meals older than the window are not written, and leave the
 * record once they age out of it: they stay in Health.
 */
export function planMealSync(meals: SyncableMeal[], synced: SyncedMeals, now: number) {
  const since = now - MEAL_SYNC_WINDOW_MS
  const present = new Set(meals.map((meal) => meal.id))
  const recent = meals.filter((meal) => new Date(meal.loggedAt).getTime() >= since)
  return {
    write: recent.filter((meal) => synced[meal.id] !== mealFingerprint(meal)),
    remove: Object.keys(synced).filter((id) => !present.has(id)),
    keep: Object.fromEntries(
      recent.flatMap((meal) =>
        synced[meal.id] === undefined ? [] : [[meal.id, synced[meal.id]!]],
      ),
    ) as SyncedMeals,
  }
}

/**
 * Brings Apple Health or Health Connect in step with the meals. One that fails stays on the list
 * to be tried again next time; the others go ahead. Returns the new record and the first error.
 */
export async function syncMealsToDeviceHealth(
  userId: string,
  meals: SyncableMeal[],
  synced: SyncedMeals,
  now = Date.now(),
): Promise<{ synced: SyncedMeals; error: Error | null }> {
  const plan = planMealSync(meals, synced, now)
  const next: SyncedMeals = { ...plan.keep }
  let error: Error | null = null
  const fail = (cause: unknown) => {
    error ??= cause instanceof Error ? cause : new Error("Health did not take the change.")
  }
  for (const meal of plan.write) {
    try {
      await writeMealToDeviceHealth({ ...meal, userId })
      next[meal.id] = mealFingerprint(meal)
    } catch (cause) {
      fail(cause)
      // Keep what was written before, so a later change is still seen as a change.
      if (synced[meal.id] !== undefined) next[meal.id] = synced[meal.id]!
    }
  }
  for (const id of plan.remove) {
    try {
      await deleteMealFromDeviceHealth(userId, id)
    } catch (cause) {
      fail(cause)
      next[id] = synced[id]!
    }
  }
  return { synced: next, error }
}
