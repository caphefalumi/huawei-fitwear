import * as SecureStore from "expo-secure-store"

import {
  fetchMeal,
  fetchMealSummary,
  fromApiMeal,
  localDate,
  mealTitle,
  mealTypeLabel,
  toApiItem,
  writeMeal,
  type ApiMeal,
  type MealLog,
  type MealType,
  type NutritionSummary,
} from "@/features/meals"
import { captureException } from "@/lib/analytics/posthog"

import { MAX_FAVORITES, MAX_FOOD_LOGS, type WireDay, type WireFoodLog } from "./protocol"
import type { WatchNutrition } from "./watch-link"

const SAVED_KEY = "watch.saved-logs"
/** Enough to cover every log the watch can have waiting, within SecureStore's size limit. */
const SAVED_LIMIT = 40
/** Marks a meal shown while it is still being saved; the server does not know this ID. */
const PENDING_PREFIX = "watch-pending-"

const FOOD_PHOTOS = "https://food-media.tm-project.id.vn/"

const hasPhoto = ({ imageUrl }: MealLog) =>
  Boolean(imageUrl?.startsWith("/meals/") || imageUrl?.startsWith(FOOD_PHOTOS))

/**
 * The meals with a photo that are logged most often, newest first among equals. Each points at its
 * latest copy with a photo; copies without one still count towards how often it is eaten.
 */
export function favoritesFrom(history: MealLog[]) {
  const byName = new Map<string, { meal?: MealLog; count: number }>()
  const newestFirst = [...history].sort((a, b) => b.loggedAt.localeCompare(a.loggedAt))
  for (const meal of newestFirst) {
    if (!meal.items.length || meal.id.startsWith(PENDING_PREFIX)) continue
    const name = mealTitle(meal)
    const entry = byName.get(name) ?? { count: 0 }
    entry.count++
    if (!entry.meal && hasPhoto(meal)) entry.meal = meal
    byName.set(name, entry)
  }
  return [...byName.entries()]
    .flatMap(([name, { meal, count }]) => (meal ? [{ name, meal, count }] : []))
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_FAVORITES)
    .map(({ name, meal }) => ({
      ref: meal.id,
      name: name.slice(0, 60),
      kcal: Math.round(meal.kcal),
      protein: Math.round(meal.macros.protein),
      carbs: Math.round(meal.macros.carbs),
      fat: Math.round(meal.macros.fat),
    }))
}

export function toWireDay(
  summary: NutritionSummary,
  history: MealLog[],
  owner: string,
  applied: string[],
): WireDay {
  const { targets, consumed } = summary
  return {
    date: summary.targetDate,
    owner,
    kcalTarget: Math.round(targets?.calorieTargetKcal ?? 0),
    target: {
      protein: Math.round(targets?.proteinTargetG ?? 0),
      carbs: Math.round(targets?.carbsTargetG ?? 0),
      fat: Math.round(targets?.fatTargetG ?? 0),
    },
    kcalEaten: Math.round(consumed.caloriesKcal),
    eaten: {
      protein: Math.round(consumed.proteinG),
      carbs: Math.round(consumed.carbsG),
      fat: Math.round(consumed.fatG),
    },
    favorites: favoritesFrom(history),
    applied,
  }
}

export function mealTypeAt(date: Date): MealType {
  const hour = date.getHours()
  if (hour >= 4 && hour < 11) return "breakfast"
  if (hour >= 11 && hour < 15) return "lunch"
  if (hour >= 17 && hour < 22) return "dinner"
  return "snack"
}

export function copyMeal(source: MealLog, at: number) {
  const loggedAt = new Date(Math.min(at, Date.now()))
  // A photo of the user's own is stored per meal, so the server copies it; others are links.
  const ownPhoto = source.imageUrl?.startsWith("/meals/")
  return {
    mealType: mealTypeAt(loggedAt),
    targetDate: localDate(loggedAt),
    loggedAt: loggedAt.toISOString(),
    scaleReferenceType: "none",
    items: source.items.map(toApiItem),
    ...(ownPhoto ? { copyPhotoFrom: source.id } : {}),
    ...(source.imageUrl && !ownPhoto ? { imageUrl: source.imageUrl } : {}),
  }
}

async function savedIds(): Promise<string[]> {
  try {
    return JSON.parse((await SecureStore.getItemAsync(SAVED_KEY)) ?? "[]") as string[]
  } catch {
    return []
  }
}

/** The server will never accept these, so keeping them would only repeat the failure. */
const isPermanent = (error: unknown) => {
  const status = (error as { status?: number } | null)?.status
  return status === 400 || status === 404
}

export function createWatchNutrition(options: {
  owner: string
  history: () => MealLog[]
  /**
   * Today's totals from a read that starts after `onSaved` was last called: the app's shared
   * query, which joins a refetch already running. Fetched afresh when not given.
   */
  summary?: (date: string) => Promise<NutritionSummary>
  /**
   * Shows a meal before the server has it. The returned function is called with the saved meal,
   * or with nothing if saving failed.
   */
  onPending?: (meal: MealLog, source: MealLog) => (saved?: ApiMeal) => void
  /** Logs the meal. The app's keeps it for later when offline. */
  write?: (body: ReturnType<typeof copyMeal> & { id: string }) => Promise<ApiMeal>
  /** Called once a meal is added and before its log counts as saved, so totals refetch. */
  onSaved: () => void
}): WatchNutrition {
  const owner = options.owner.slice(0, 64)
  return {
    day: async () => {
      // Read before the totals, so every ID listed is certainly counted in them. The watch holds
      // at most MAX_FOOD_LOGS unsaved logs and drops one once it is listed, so any it still
      // holds is among the newest MAX_FOOD_LOGS saved; older IDs would only lengthen the message.
      const applied = (await savedIds()).slice(-MAX_FOOD_LOGS)
      const date = localDate()
      const summary = await (options.summary ?? fetchMealSummary)(date)
      return toWireDay(summary, options.history(), owner, applied)
    },
    save: async (logs: WireFoodLog[]) => {
      const done = await savedIds()
      for (const log of logs) {
        if (done.includes(log.id) || log.owner !== owner) continue
        let settle: ((saved?: ApiMeal) => void) | undefined
        try {
          // The app usually holds the meal already, which saves a request.
          const source =
            options.history().find((meal) => meal.id === log.ref) ??
            fromApiMeal(await fetchMeal(log.ref))
          const body = copyMeal(source, log.at)
          const { mealType, targetDate, loggedAt } = body
          settle = options.onPending?.(
            {
              ...source,
              id: `${PENDING_PREFIX}${log.id}`,
              name: mealTypeLabel(mealType),
              mealType,
              targetDate,
              loggedAt,
              // Another meal's own photo cannot be read under this ID; `onPending` fills it in.
              imageUrl: body.imageUrl ?? null,
            },
            source,
          )
          // The log's ID names the meal, so a repeated log cannot add it twice.
          const named = { ...body, id: log.id }
          const saved = options.write
            ? await options.write(named)
            : ((await writeMeal({ path: "/meals", method: "POST", body: named })) as ApiMeal)
          settle?.(saved)
          // Before the ID is stored: any totals read once it is listed then include this meal.
          options.onSaved()
        } catch (error) {
          settle?.()
          if (!isPermanent(error)) continue
          captureException(error)
        }
        done.push(log.id)
        await SecureStore.setItemAsync(SAVED_KEY, JSON.stringify(done.slice(-SAVED_LIMIT)))
      }
    },
  }
}
