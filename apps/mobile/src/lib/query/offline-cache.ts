import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query"
import { File, Paths } from "expo-file-system"
import { Platform } from "react-native"

import type { WeightLog } from "@/features/health/hooks/health-hooks"
import type { MealLog, NutritionSummary } from "@/features/meals/hooks/meals-hooks"
import type { WorkoutPage, WorkoutStats } from "@/features/workout/api/workout-api"
import type { Exercise, SessionWithSets } from "@/features/workout/hooks/workout-hooks"
import type { ExerciseProgression } from "@/features/workout/utils/progression"
import {
  clearCacheRows,
  pruneCacheRows,
  readCacheRows,
  writeCacheRow,
} from "@/lib/storage/database"

/** The old JSON snapshot, removed when found. */
const LEGACY_FILES = ["fitwear-offline-v1.json", "fitwear-offline-v1.json.part"]
const MAX_AGE = 30 * 86_400_000
const datePattern = /^\d{4}-\d{2}-\d{2}$/
type Owner = { accountId: string }

function mealTotals({ caloriesKcal, proteinG, carbsG, fatG }: NutritionSummary["consumed"]) {
  return { caloriesKcal, proteinG, carbsG, fatG }
}

function meal(entry: MealLog) {
  return {
    id: entry.id,
    name: entry.name,
    date: entry.date,
    time: entry.time,
    targetDate: entry.targetDate,
    loggedAt: entry.loggedAt,
    mealType: entry.mealType,
    imageUrl: null,
    photoUnavailableOffline: Boolean(entry.imageUrl || entry.photoUnavailableOffline),
    kcal: entry.kcal,
    macros: { protein: entry.macros.protein, carbs: entry.macros.carbs, fat: entry.macros.fat },
    items: entry.items.map(({ id, name, detail, kcal, macros, glyph }) => ({
      id,
      name,
      detail,
      kcal,
      glyph,
      macros: { protein: macros.protein, carbs: macros.carbs, fat: macros.fat },
    })),
  }
}

const exercise = (entry: Exercise) => ({
  id: entry.id,
  name: entry.name,
  muscleGroup: entry.muscleGroup,
  equipment: entry.equipment,
  cadenceAnimationUrl: null,
  cues: (entry.cues ?? []).map(({ title, detail }) => ({ title, detail })),
  defaultSets: entry.defaultSets,
  defaultReps: entry.defaultReps,
  repetitionUnit: entry.repetitionUnit,
})

// Only renderable fields are stored; in particular, no photos or URLs.
function project(key: QueryKey, accountId: string, data: unknown): unknown {
  if (key[1] !== accountId) return undefined
  if (key.length === 4 && key[0] === "meals" && key[2] === "summary") {
    if (typeof key[3] !== "string" || !datePattern.test(key[3])) return undefined
    const {
      targetDate,
      profileComplete,
      missingFields,
      targetReached,
      targets,
      consumed,
      remaining,
      mealCount,
    } = data as NutritionSummary
    if (targetDate !== key[3]) return undefined
    return {
      targetDate,
      profileComplete,
      missingFields,
      targetReached,
      mealCount,
      targets: targets && {
        calorieTargetKcal: targets.calorieTargetKcal,
        proteinTargetG: targets.proteinTargetG,
        carbsTargetG: targets.carbsTargetG,
        fatTargetG: targets.fatTargetG,
      },
      consumed: mealTotals(consumed),
      remaining: remaining && mealTotals(remaining),
    } satisfies NutritionSummary
  }
  if (key[0] === "meals" && key[2] === "detail" && key.length === 4) {
    return meal(data as MealLog)
  }
  if (key[0] === "workouts" && key[2] === "session" && key.length === 4) {
    const session = data as SessionWithSets
    return {
      ...session,
      userId: accountId,
      sets: session.sets.map((set) => ({
        ...set,
        exercise: set.exercise && exercise(set.exercise),
      })),
    }
  }
  // Records per exercise, for the session screen and for a workout's detail.
  if (key[0] === "workouts" && key[2] === "progression") {
    return { exercises: (data as { exercises: ExerciseProgression[] }).exercises }
  }
  if (key.length !== 3) return undefined
  if (key[0] === "health" && key[2] === "weights") {
    return (data as WeightLog[]).slice(-366).map(({ id, loggedDate, weightKg }) => ({
      id,
      loggedDate,
      weightKg,
    }))
  }
  if (key[0] === "meals" && key[2] === "history") {
    return (data as MealLog[]).slice(0, 1000).map(meal)
  }
  if (key[0] !== "workouts") return undefined
  if (key[2] === "exercises") {
    return (data as Exercise[]).slice(0, 500).map(exercise)
  }
  if (key[2] === "history") {
    const { pages, pageParams } = data as InfiniteData<WorkoutPage, number>
    return {
      pageParams: pageParams.slice(0, 10),
      pages: pages.slice(0, 10).map(({ count, sessions }) => ({
        count,
        sessions: sessions.map((session) => ({
          id: session.id,
          userId: accountId,
          sessionTitle: session.sessionTitle,
          workoutSplit: session.workoutSplit,
          startedAt: session.startedAt,
          completedAt: session.completedAt,
          avgHeartRateBpm: null,
          maxHeartRateBpm: null,
          totalSets: session.totalSets,
          totalReps: session.totalReps,
          totalVolumeKg: session.totalVolumeKg,
          muscleGroups: session.muscleGroups?.map(({ muscleGroup, sets }) => ({
            muscleGroup,
            sets,
          })),
        })),
      })),
    }
  }
  if (key[2] === "stats") {
    const { byDate, sessions } = data as WorkoutStats
    return {
      byDate: byDate.slice(-366).map(({ date, sessionCount, totalDurationSeconds }) => ({
        date,
        sessionCount,
        totalDurationSeconds,
      })),
      sessions: sessions?.slice(-400).map((session) => ({
        id: session.id,
        sessionTitle: session.sessionTitle,
        workoutSplit: session.workoutSplit,
        startedAt: session.startedAt,
        completedAt: session.completedAt,
        totalSets: session.totalSets,
        totalReps: session.totalReps,
        totalVolumeKg: session.totalVolumeKg,
        muscleGroups: session.muscleGroups.map(({ muscleGroup, sets }) => ({ muscleGroup, sets })),
      })),
    } satisfies WorkoutStats
  }
}

function removeLegacyFiles() {
  for (const name of LEGACY_FILES) {
    try {
      const saved = new File(Paths.cache, name)
      if (saved.exists) saved.delete()
    } catch {}
  }
}

export async function clearOfflineCache() {
  if (Platform.OS === "web") return
  removeLegacyFiles()
  await clearCacheRows()
}

let save: ((key: QueryKey, data: unknown, at: number) => void) | null = null

/**
 * Stores a query the app changed itself, such as after a write made offline. Server reads are
 * stored without this.
 */
export function persistQuery(client: QueryClient, key: QueryKey) {
  const data = client.getQueryData(key)
  if (data !== undefined) save?.(key, data, Date.now())
}

export function openOfflineCache(client: QueryClient, { accountId }: Owner) {
  if (Platform.OS === "web") return () => {}
  removeLegacyFiles()
  // Offline there is no refetching, so what was read stays in memory while signed in.
  for (const root of ["meals", "workouts", "health"]) {
    client.setQueryDefaults([root, accountId], { gcTime: Infinity })
  }
  let stopped = false
  const store = (key: QueryKey, value: unknown, at: number) => {
    let data: unknown
    try {
      data = project(key, accountId, value)
    } catch {
      return
    }
    if (data === undefined) return
    const row = { key: JSON.stringify(key), data: JSON.stringify(data), updatedAt: at }
    // Disk pressure must not affect a successful online fetch.
    void writeCacheRow(accountId, row).catch(() => {})
  }
  save = store

  const restore = async () => {
    await pruneCacheRows(Date.now() - MAX_AGE)
    for (const row of await readCacheRows(accountId)) {
      if (stopped) return
      try {
        const key = JSON.parse(row.key) as QueryKey
        const data = project(key, accountId, JSON.parse(row.data))
        const newer = (client.getQueryState(key)?.dataUpdatedAt ?? 0) >= row.updatedAt
        if (data === undefined || newer) continue
        client.setQueryData(key, data, { updatedAt: row.updatedAt })
        // The stored copy is deliberately incomplete, even if fetched just before restart.
        void client.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" })
      } catch {
        // One unreadable row is skipped; the next successful read replaces it.
      }
    }
  }
  // An unreadable cache is never a reason to stop signing in.
  void restore().catch(() => {})

  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success" || event.action.manual) return
    store(event.query.queryKey, event.action.data, event.query.state.dataUpdatedAt)
  })
  return () => {
    stopped = true
    if (save === store) save = null
    unsubscribe()
  }
}
