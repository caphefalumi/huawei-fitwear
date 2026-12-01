import type { QueryClient } from "@tanstack/react-query"

import {
  fetchMealPhoto,
  fromApiMeal,
  mealsQueryKeys,
  type ApiMeal,
  type MealLog,
} from "@/features/meals"
import { loadCachedMealPhoto } from "@/lib/storage/meal-photo-cache"

/**
 * Puts a meal logged on the watch at the top of the meals at once. The returned function swaps in
 * the saved meal, or takes it out again if saving failed. The day's totals are left to the server:
 * the watch counts a log itself until the totals the phone reads include it.
 */
export function showPendingMeal(
  queryClient: QueryClient,
  owner: string,
  meal: MealLog,
  source: MealLog,
) {
  const key = mealsQueryKeys.history(owner)
  const replace = (id: string, next: MealLog | undefined) =>
    queryClient.setQueryData<MealLog[]>(key, (meals) => {
      if (!meals) return meals
      const others = meals.filter((entry) => entry.id !== id && entry.id !== next?.id)
      return next ? [next, ...others] : others
    })

  // A refetch already running would put back the list without it.
  void queryClient.cancelQueries({ queryKey: key })
  replace(meal.id, meal)

  let photo: string | null = null
  let settled = false
  if (source.imageUrl?.startsWith("/meals/")) {
    void loadCachedMealPhoto(
      owner,
      source.id,
      () => fetchMealPhoto(source.id),
      new AbortController().signal,
    ).then(
      (uri) => {
        photo = uri
        if (!settled && uri) replace(meal.id, { ...meal, imageUrl: uri })
      },
      () => undefined,
    )
  }

  return (saved?: ApiMeal) => {
    settled = true
    if (!saved?.id) return void replace(meal.id, undefined)
    // The copy is the same picture, so it does not need to be downloaded again.
    if (photo && saved.imageUrl) {
      queryClient.setQueryData(mealsQueryKeys.photo(owner, saved.id), photo)
    }
    replace(meal.id, fromApiMeal(saved))
  }
}
