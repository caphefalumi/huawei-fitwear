import { Value } from "@sinclair/typebox/value"
import { inArray } from "drizzle-orm"
import { t, type TSchema } from "elysia"

import { exercises as exercisesTable, getDb } from "../../db"
import { shiftDateKey, toDateKey } from "../../lib/date"
import { Exercises } from "../exercises/service"
import { Foods } from "../foods/service"
import { Health } from "../health/service"
import { Meals } from "../meals/service"
import { Workouts } from "../workouts/service"
import { withTimeout } from "./guard"

/** Tool calls one answer may make in all, and in one step. */
export const MAX_TOOL_CALLS = 4
export const MAX_CALLS_PER_STEP = 3
const TOOL_TIMEOUT_MS = 4000
/** A tool's result is cut to this many characters of JSON, to bound the prompt. */
const MAX_RESULT_CHARS = 6000

type Tool = {
  description: string
  /** Shown to the model as the arguments it may pass. */
  signature: string
  args: TSchema
  run: (userId: string, args: never, today: string) => Promise<unknown>
}

const round = (value: number | null | undefined, digits = 0) =>
  value == null ? null : Number(value.toFixed(digits))

type LoggedMeal = Awaited<ReturnType<typeof Meals.list>>["meals"][number]

/** One entry per dish since `from`, newest first: what the user actually eats. */
export function distinctMeals(meals: LoggedMeal[], from: string, limit: number) {
  const seen = new Set<string>()
  const unique = []
  for (const meal of meals) {
    if (meal.targetDate < from || !meal.items.length) continue
    const dish = meal.items
      .map((item) => item.foodName.toLowerCase())
      .sort()
      .join("|")
    if (seen.has(dish)) continue
    seen.add(dish)
    unique.push({
      mealId: meal.id,
      date: meal.targetDate,
      type: meal.mealType,
      items: meal.items.slice(0, 8).map((item) => item.foodName.slice(0, 60)),
      kcal: round(meal.totals.caloriesKcal),
      proteinG: round(meal.totals.proteinG),
      hasPhoto: Boolean(meal.imageUrl),
    })
    if (unique.length >= limit) break
  }
  return unique
}

/** The user's heaviest working weight and last sets for each exercise, most recent first. */
export async function exerciseProgress(userId: string, limit: number) {
  const { exercises } = await Workouts.progression(userId, {})
  const recent = exercises.slice(0, limit)
  const names = recent.length
    ? await getDb()
        .select({ id: exercisesTable.id, name: exercisesTable.name })
        .from(exercisesTable)
        .where(
          inArray(
            exercisesTable.id,
            recent.map((row) => row.exerciseId),
          ),
        )
        .all()
    : []
  const nameOf = new Map(names.map((row) => [row.id, row.name]))
  return recent.map((row) => ({
    exercise: nameOf.get(row.exerciseId) ?? row.exerciseId,
    lastDone: row.completedAt ? toDateKey(row.completedAt) : null,
    maxWeightKg: round(row.maxWeightKg, 1),
    lastSets: row.sets.slice(0, 6).map((set) => `${set.weightKg} kg x ${set.userConfirmedReps}`),
  }))
}

/**
 * Exercises for the coach to plan with. The library stores "Chest" and "dumbbell", and a model
 * writes "chest" or "Dumbbell"; a name of several words matches nothing. So the search loosens
 * step by step, and a near miss still returns exercises instead of an empty answer.
 */
export async function searchExercises(
  args: { name?: string; muscleGroup?: string; equipment?: string },
  d1?: D1Database,
) {
  const group = args.muscleGroup
    ? args.muscleGroup.charAt(0).toUpperCase() + args.muscleGroup.slice(1).toLowerCase()
    : undefined
  const gear = args.equipment?.toLowerCase()
  const attempts = [
    { q: args.name, muscleGroup: group, equipment: gear },
    { muscleGroup: group, equipment: gear },
    { muscleGroup: group },
    {},
  ]
  let exercises: Awaited<ReturnType<typeof Exercises.list>>["exercises"] = []
  for (const attempt of attempts) {
    exercises = (await Exercises.list({ ...attempt, limit: 12 }, d1)).exercises
    if (exercises.length) break
  }
  return exercises.map((exercise) => ({
    id: exercise.id,
    name: exercise.name,
    muscleGroup: exercise.muscleGroup,
    equipment: exercise.equipment,
    defaultSets: exercise.defaultSets,
    defaultReps: exercise.defaultReps,
    repetitionUnit: exercise.repetitionUnit,
  }))
}

const TOOLS: Record<string, Tool> = {
  meals_on_day: {
    description: "The meals logged on one day, with each item's grams and nutrition.",
    signature: '{"daysAgo": 0-13}',
    args: t.Object(
      { daysAgo: t.Integer({ minimum: 0, maximum: 13 }) },
      { additionalProperties: false },
    ),
    run: async (userId, { daysAgo }: { daysAgo: number }, today) => {
      const date = shiftDateKey(today, -daysAgo)
      const { meals } = await Meals.list(userId, { date, limit: 20 })
      return {
        date,
        meals: meals.map((meal) => ({
          type: meal.mealType,
          kcal: round(meal.totals.caloriesKcal),
          proteinG: round(meal.totals.proteinG),
          items: meal.items.slice(0, 12).map((item) => ({
            name: item.foodName.slice(0, 60),
            grams: round(item.correctedWeightG ?? item.estimatedWeightG),
            kcal: round(item.caloriesKcal),
          })),
        })),
      }
    },
  },
  recent_workouts: {
    description: "The latest workouts, newest first, with sets, reps, volume and muscle groups.",
    signature: '{"limit": 1-10}',
    args: t.Object(
      { limit: t.Integer({ minimum: 1, maximum: 10 }) },
      { additionalProperties: false },
    ),
    run: async (userId, { limit }: { limit: number }) => {
      const { sessions } = await Workouts.list(userId, { limit })
      return sessions.map((session) => ({
        date: toDateKey(session.startedAt),
        title: session.sessionTitle.slice(0, 60),
        split: session.workoutSplit,
        completed: Boolean(session.completedAt),
        sets: session.totalSets,
        reps: session.totalReps,
        volumeKg: round(session.totalVolumeKg),
        muscleGroups: session.muscleGroups,
      }))
    },
  },
  exercise_progress: {
    description:
      "For each exercise the user has done: the heaviest working weight and the last session's sets.",
    signature: "{}",
    args: t.Object({}, { additionalProperties: false }),
    run: (userId) => exerciseProgress(userId, 15),
  },
  search_exercises: {
    description:
      "Exercises in the app's library, to plan with exercises the user can open in the app.",
    signature:
      '{"name"?: string, "muscleGroup"?: "Chest"|"Back"|"Shoulders"|"Arms"|"Legs"|"Core"|"Recovery", "equipment"?: "barbell"|"dumbbell"|"cable"|"machine"|"bodyweight"}',
    args: t.Object(
      {
        name: t.Optional(t.String({ maxLength: 40 })),
        muscleGroup: t.Optional(t.String({ maxLength: 30 })),
        equipment: t.Optional(t.String({ maxLength: 30 })),
      },
      { additionalProperties: false },
    ),
    run: (_userId, args: { name?: string; muscleGroup?: string; equipment?: string }) =>
      searchExercises(args),
  },
  past_meals: {
    description:
      "The user's own recent meals, newest first, one per dish, to suggest again with fromMeal.",
    signature: '{"days": 7-60}',
    args: t.Object(
      { days: t.Integer({ minimum: 7, maximum: 60 }) },
      { additionalProperties: false },
    ),
    run: async (userId, { days }: { days: number }, today) => {
      const { meals } = await Meals.list(userId, { limit: 80 })
      return distinctMeals(meals, shiftDateKey(today, -days), 20)
    },
  },
  search_foods: {
    description:
      "Foods in the app's catalogue with nutrition per 100 g and a usual serving, to build a new meal from foodIds.",
    signature: '{"query": string}',
    args: t.Object(
      { query: t.String({ minLength: 1, maxLength: 40 }) },
      { additionalProperties: false },
    ),
    run: async (_userId, { query }: { query: string }) => {
      const { foods } = await Foods.search({ q: query, limit: 8 })
      return foods.map((food) => ({
        foodId: food.id,
        name: food.name,
        kcalPer100: food.caloriesPer100,
        proteinPer100G: food.proteinPer100G,
        usualServingG: food.servingSize,
        hasPhoto: Boolean(food.imageUrl),
      }))
    },
  },
  weight_history: {
    description: "The user's logged body weight over recent days.",
    signature: '{"days": 7-180}',
    args: t.Object(
      { days: t.Integer({ minimum: 7, maximum: 180 }) },
      { additionalProperties: false },
    ),
    run: async (userId, { days }: { days: number }, today) => {
      const { weights } = await Health.weights(userId, {
        from: shiftDateKey(today, -days),
        to: today,
      })
      return weights.map((row) => ({ date: row.loggedDate, kg: row.weightKg }))
    },
  },
}

export type ToolCall = { name: string; arguments: unknown }
export type ToolRecord = { name: string; ok: boolean; ms: number; chars: number; error?: string }

/**
 * Runs the model's tool calls inside the sandbox: only listed tools, only valid arguments, each
 * with a time limit and a size limit. A refused or failed call becomes an error the model reads.
 */
export async function runTools(
  calls: ToolCall[],
  userId: string,
  today: string,
  budget: number,
): Promise<{ results: unknown[]; records: ToolRecord[] }> {
  const results: unknown[] = []
  const records: ToolRecord[] = []
  for (const call of calls.slice(0, Math.min(budget, MAX_CALLS_PER_STEP))) {
    const started = Date.now()
    const name = typeof call?.name === "string" ? call.name.slice(0, 40) : "?"
    const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined
    const args = call?.arguments ?? {}
    let result: unknown
    let error: string | undefined
    if (!tool) error = `Unknown tool. Use one of: ${Object.keys(TOOLS).join(", ")}.`
    else if (!Value.Check(tool.args, args)) error = `Invalid arguments. Expected ${tool.signature}.`
    else {
      try {
        result = await withTimeout(tool.run(userId, args as never, today), TOOL_TIMEOUT_MS)
      } catch {
        error = "The lookup failed. Answer without it."
      }
    }
    let json = JSON.stringify(error ? { name, error } : { name, result })
    if (json.length > MAX_RESULT_CHARS) json = `${json.slice(0, MAX_RESULT_CHARS)}…(cut)`
    results.push(json)
    records.push({ name, ok: !error, ms: Date.now() - started, chars: json.length, error })
  }
  return { results, records }
}

/** The tool list as the system prompt shows it. */
export function toolGuide() {
  return Object.entries(TOOLS)
    .map(([name, tool]) => `- ${name} ${tool.signature}: ${tool.description}`)
    .join("\n")
}
