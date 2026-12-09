import { localDate, type MealLog, type MealType, type NutritionSummary } from "../hooks/meals-hooks"
import { macroShares, mealTitle, normalizeSearch, shiftDateKey } from "./meal-journal"

export const MEAL_TYPES: MealType[] = ["breakfast", "lunch", "dinner", "snack"]

/** A day counts as on target when its calories land within this share of the target. */
export const CALORIE_TOLERANCE = 0.1

export type DayTargets = NonNullable<NutritionSummary["targets"]>

export type MealTiming = { mealType: MealType; count: number; usualMinutes: number }
export type TopFood = { name: string; count: number; averageKcal: number }
export type TargetHits = { days: number; calories: number; protein: number }

export type WeekInsights = {
  /** The seven days, oldest first, ending on the last day of the window. */
  days: string[]
  mealCount: number
  loggedDays: number
  averageKcal: number
  macroShares: { protein: number; carbs: number; fat: number }
  timing: MealTiming[]
  topFoods: TopFood[]
  /** Only days with a target and at least one meal are counted. */
  hits: TargetHits
}

/** Minutes after local midnight. */
export const minutesOfDay = (iso: string) => {
  const date = new Date(iso)
  return date.getHours() * 60 + date.getMinutes()
}

export const weekDays = (lastDay: string) =>
  Array.from({ length: 7 }, (_, index) => shiftDateKey(lastDay, index - 6))

export function weekInsights(
  meals: MealLog[],
  lastDay: string,
  targets: ReadonlyMap<string, DayTargets>,
): WeekInsights {
  const days = weekDays(lastDay)
  const inWeek = meals.filter((meal) => meal.targetDate >= days[0] && meal.targetDate <= lastDay)
  const byDay = new Map<string, MealLog[]>()
  for (const meal of inWeek)
    byDay.set(meal.targetDate, [...(byDay.get(meal.targetDate) ?? []), meal])

  const totals = inWeek.reduce(
    (sum, meal) => ({
      kcal: sum.kcal + meal.kcal,
      protein: sum.protein + meal.macros.protein,
      carbs: sum.carbs + meal.macros.carbs,
      fat: sum.fat + meal.macros.fat,
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  )

  // The median of same-day logs, as the reminders use: one late dinner does not move the usual
  // time, and a meal logged the next morning says nothing about when it was eaten.
  const timing = MEAL_TYPES.flatMap((mealType) => {
    const times = inWeek
      .filter(
        (meal) =>
          meal.mealType === mealType && meal.targetDate === localDate(new Date(meal.loggedAt)),
      )
      .map((meal) => minutesOfDay(meal.loggedAt))
      .sort((a, b) => a - b)
    if (!times.length) return []
    const middle = Math.floor(times.length / 2)
    const usualMinutes =
      times.length % 2 ? times[middle] : Math.round((times[middle - 1] + times[middle]) / 2)
    return [{ mealType, count: times.length, usualMinutes }]
  })

  const foods = new Map<string, { name: string; count: number; kcal: number }>()
  for (const meal of inWeek)
    for (const item of meal.items) {
      const key = normalizeSearch(item.name)
      if (!key) continue
      const entry = foods.get(key) ?? { name: item.name.trim(), count: 0, kcal: 0 }
      foods.set(key, { ...entry, count: entry.count + 1, kcal: entry.kcal + item.kcal })
    }
  const topFoods = [...foods.values()]
    .sort((a, b) => b.count - a.count || b.kcal - a.kcal || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map(({ name, count, kcal }) => ({ name, count, averageKcal: Math.round(kcal / count) }))

  const hits = { days: 0, calories: 0, protein: 0 }
  for (const [day, dayMeals] of byDay) {
    const target = targets.get(day)
    if (!target) continue
    hits.days += 1
    const kcal = dayMeals.reduce((sum, meal) => sum + meal.kcal, 0)
    const protein = dayMeals.reduce((sum, meal) => sum + meal.macros.protein, 0)
    if (Math.abs(kcal - target.calorieTargetKcal) <= target.calorieTargetKcal * CALORIE_TOLERANCE)
      hits.calories += 1
    if (protein >= target.proteinTargetG) hits.protein += 1
  }

  return {
    days,
    mealCount: inWeek.length,
    loggedDays: byDay.size,
    averageKcal: byDay.size ? Math.round(totals.kcal / byDay.size) : 0,
    macroShares: macroShares(totals),
    timing,
    topFoods,
    hits,
  }
}

/** The latest meal of each distinct set of foods, newest first, to log again. */
export function recentMeals(meals: MealLog[], limit = 5): MealLog[] {
  const seen = new Set<string>()
  const result: MealLog[] = []
  for (const meal of [...meals].sort((a, b) => Date.parse(b.loggedAt) - Date.parse(a.loggedAt))) {
    if (!meal.items.length) continue
    const key = mealTitle({ items: meal.items, mealType: meal.mealType })
    if (seen.has(key)) continue
    seen.add(key)
    result.push(meal)
    if (result.length === limit) break
  }
  return result
}

export const formatMinutes = (minutes: number) => {
  const date = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
}
