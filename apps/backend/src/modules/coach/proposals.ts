import { Value } from "@sinclair/typebox/value"
import { and, eq, inArray } from "drizzle-orm"
import { status, t } from "elysia"

import { coachProposals, exercises as exercisesTable, foods as foodsTable, getDb } from "../../db"
import { shiftDateKey, toDateKey } from "../../lib/date"
import { generateId } from "../../lib/id"
import { scalePer100 } from "../../lib/nutrition"
import type { MealCreateBody } from "../meals"
import { Meals } from "../meals/service"

/** Meals one answer may suggest. */
export const MAX_PROPOSALS = 4
/** A suggestion not saved within a week is stale: the user's day has moved on. */
const PROPOSAL_TTL_MS = 7 * 86_400_000

const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const
type MealType = (typeof MEAL_TYPES)[number]

/** A meal as the model may suggest it: a past meal again, or foods from the catalogue. */
export const mealSuggestion = t.Object(
  {
    date: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
    mealType: t.Union(MEAL_TYPES.map((type) => t.Literal(type))),
    fromMeal: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
    foods: t.Optional(
      t.Array(
        t.Object(
          {
            foodId: t.String({ minLength: 1, maxLength: 64 }),
            grams: t.Number({ minimum: 5, maximum: 1500 }),
          },
          { additionalProperties: false },
        ),
        { minItems: 1, maxItems: 8 },
      ),
    ),
  },
  { additionalProperties: false },
)

export type ProposalPhoto =
  | { kind: "meal"; mealId: string; imageUrl: string }
  | { kind: "food"; url: string; credit: string | null }

/** Workouts one answer may suggest. */
export const MAX_WORKOUT_PROPOSALS = 2

/** A workout as the model may suggest it: exercises from the library with sets, reps and rest. */
export const workoutSuggestion = t.Object(
  {
    title: t.String({ minLength: 1, maxLength: 60 }),
    exercises: t.Array(
      t.Object(
        {
          exerciseId: t.String({ minLength: 1, maxLength: 64 }),
          sets: t.Integer({ minimum: 1, maximum: 8 }),
          reps: t.Integer({ minimum: 1, maximum: 60 }),
          restSeconds: t.Optional(t.Integer({ minimum: 0, maximum: 300 })),
        },
        { additionalProperties: false },
      ),
      { minItems: 2, maxItems: 10 },
    ),
  },
  { additionalProperties: false },
)

/**
 * Keeps only the fields of a workout the server reads. The model sometimes adds stray keys, and
 * rejecting a good workout for them helps nobody; every value kept is still checked.
 */
function pickWorkout(item: unknown) {
  if (typeof item !== "object" || item === null) return item
  const { title, exercises } = item as { title?: unknown; exercises?: unknown }
  return {
    title,
    exercises: Array.isArray(exercises)
      ? exercises.map((entry) => {
          if (typeof entry !== "object" || entry === null) return entry
          const { exerciseId, sets, reps, restSeconds } = entry as Record<string, unknown>
          return { exerciseId, sets, reps, ...(restSeconds === undefined ? {} : { restSeconds }) }
        })
      : exercises,
  }
}

/** The workout a card shows and Use applies: the app's own copy of the exercise names and units. */
export type WorkoutPlan = {
  title: string
  /** An estimate of the time it takes, in minutes. */
  minutes: number
  sets: number
  exercises: {
    id: string
    name: string
    muscleGroup: string
    sets: number
    reps: number
    unit: "reps" | "seconds"
    restSeconds: number
  }[]
}

/** What the app shows on a suggestion card, and exactly what Save writes. */
export type WorkoutProposalView = WorkoutPlan & {
  id: string
  kind: "use_workout"
  status: "pending" | "saved" | "dismissed"
}

/** What the app shows on a suggestion card, and exactly what Save writes. */
export type MealProposalView = {
  id: string
  kind: "log_meal"
  status: "pending" | "saved" | "dismissed"
  date: string
  mealType: MealType
  title: string
  items: { name: string; grams: number; kcal: number }[]
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number }
  photo: ProposalPhoto | null
  /** The meal Save creates, so the app can open it afterwards. */
  mealId: string
}

export type ProposalView = MealProposalView | WorkoutProposalView

type StoredPayload = { meal: Omit<MealCreateBody, "id">; view: Omit<MealProposalView, "status"> }

const notFound = () =>
  status(404, {
    success: false,
    code: "proposal_not_found",
    message: "This suggestion is no longer available.",
  })

const round1 = (value: number) => Math.round(value * 10) / 10

function totalsOf(items: MealCreateBody["items"]) {
  return {
    kcal: Math.round(items.reduce((sum, item) => sum + item.caloriesKcal, 0)),
    proteinG: round1(items.reduce((sum, item) => sum + item.proteinG, 0)),
    carbsG: round1(items.reduce((sum, item) => sum + item.carbsG, 0)),
    fatG: round1(items.reduce((sum, item) => sum + item.fatG, 0)),
  }
}

const titleOf = (items: { name: string }[]) => {
  const names = items.slice(0, 3).map((item) => item.name)
  const title = names.join(", ") + (items.length > 3 ? ` +${items.length - 3}` : "")
  return title.length <= 80 ? title : `${title.slice(0, 77)}...`
}

/**
 * Turns the model's meal suggestions into proposals. Every number comes from the user's own past
 * meal or from the food catalogue, never from the model, and a suggestion that names a meal the
 * user doesn't own, an unknown food or a date out of range is dropped.
 */
export async function proposeMeals(
  userId: string,
  conversationId: string,
  suggestions: unknown[],
  today: string,
  now = new Date(),
): Promise<ProposalView[]> {
  const valid = suggestions
    .slice(0, MAX_PROPOSALS)
    .filter((item) => Value.Check(mealSuggestion, item))
    .map((item) => item as typeof mealSuggestion.static)
    .filter(
      (item) =>
        Boolean(item.fromMeal) !== Boolean(item.foods) &&
        item.date >= shiftDateKey(today, -1) &&
        item.date <= shiftDateKey(today, 7),
    )
  if (!valid.length) return []

  const foodIds = [
    ...new Set(valid.flatMap((item) => item.foods?.map((food) => food.foodId) ?? [])),
  ]
  const catalogue = foodIds.length
    ? await getDb().select().from(foodsTable).where(inArray(foodsTable.id, foodIds)).all()
    : []
  const foodById = new Map(catalogue.map((food) => [food.id, food]))

  const built: StoredPayload[] = []
  for (const item of valid) {
    const mealId = generateId()
    let items: MealCreateBody["items"]
    let photo: ProposalPhoto | null = null
    let copyPhotoFrom: string | undefined
    if (item.fromMeal) {
      // `byId` answers "not found" for a meal of another user.
      const past = await Meals.byId(userId, item.fromMeal).catch(() => null)
      if (!past || !past.items.length) continue
      items = past.items.map((row) => ({
        foodName: row.foodName,
        servingUnit: row.servingUnit,
        estimatedWeightG: row.estimatedWeightG,
        ...(row.correctedWeightG == null ? {} : { correctedWeightG: row.correctedWeightG }),
        caloriesKcal: row.caloriesKcal,
        proteinG: row.proteinG,
        carbsG: row.carbsG,
        fatG: row.fatG,
      }))
      if (past.imageUrl?.startsWith("/meals/")) {
        copyPhotoFrom = past.id
        photo = { kind: "meal", mealId: past.id, imageUrl: past.imageUrl }
      }
    } else {
      const picked = item.foods!.map((entry) => ({ entry, food: foodById.get(entry.foodId) }))
      if (picked.some(({ food }) => !food)) continue
      items = picked.map(({ entry, food }) => {
        const grams = Math.round(entry.grams)
        const nutrition = scalePer100(food!, grams)
        return {
          foodName: food!.name,
          servingUnit: food!.servingUnit === "ml" ? "ml" : "g",
          estimatedWeightG: grams,
          caloriesKcal: nutrition.caloriesKcal,
          proteinG: nutrition.proteinG,
          carbsG: nutrition.carbsG,
          fatG: nutrition.fatG,
        } as const
      })
      const pictured = picked.find(({ food }) => food!.imageUrl?.startsWith("https://"))?.food
      if (pictured)
        photo = { kind: "food", url: pictured.imageUrl!, credit: pictured.imageCredit ?? null }
    }
    const view: Omit<MealProposalView, "status"> = {
      id: `prop-${generateId()}`,
      kind: "log_meal",
      date: item.date,
      mealType: item.mealType,
      title: titleOf(items.map((row) => ({ name: row.foodName }))),
      items: items.map((row) => ({
        name: row.foodName,
        grams: Math.round(row.correctedWeightG ?? row.estimatedWeightG),
        kcal: Math.round(row.caloriesKcal),
      })),
      totals: totalsOf(items),
      photo,
      mealId,
    }
    built.push({
      meal: { targetDate: item.date, mealType: item.mealType, items, copyPhotoFrom },
      view,
    })
  }
  if (!built.length) return []

  const db = getDb()
  await db
    .insert(coachProposals)
    .values(
      built.map(({ meal, view }) => ({
        id: view.id,
        userId,
        conversationId,
        kind: "log_meal" as const,
        payload: JSON.stringify(meal),
        targetId: view.mealId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
      })),
    )
    .run()
  return built.map(({ view }) => ({ ...view, status: "pending" }))
}

/** Seconds of work in a set that counts reps, for the time a workout takes. */
const SECONDS_PER_REP_SET = 40
const DEFAULT_REST_SECONDS = 90

/**
 * Turns the model's workout suggestions into proposals. Exercise names and units come from the
 * app's library, never from the model; a suggestion that names an exercise the library does not
 * have is dropped whole, because half a workout is not what the user was told they would get.
 */
export async function proposeWorkouts(
  userId: string,
  conversationId: string,
  suggestions: unknown[],
  now = new Date(),
): Promise<WorkoutProposalView[]> {
  const valid = suggestions
    .slice(0, MAX_WORKOUT_PROPOSALS)
    .map(pickWorkout)
    .filter((item) => Value.Check(workoutSuggestion, item))
    .map((item) => item as typeof workoutSuggestion.static)
  if (!valid.length) return []

  const ids = [...new Set(valid.flatMap((item) => item.exercises.map((entry) => entry.exerciseId)))]
  const library = await getDb()
    .select()
    .from(exercisesTable)
    .where(inArray(exercisesTable.id, ids))
    .all()
  const byId = new Map(library.map((exercise) => [exercise.id, exercise]))

  const built: WorkoutProposalView[] = []
  for (const item of valid) {
    const rows = item.exercises.map((entry) => ({ entry, exercise: byId.get(entry.exerciseId) }))
    // A repeated exercise, an unknown one, or one counted in minutes is not a workout we can show.
    if (
      rows.some(({ exercise }) => !exercise || exercise.repetitionUnit === "minutes") ||
      new Set(item.exercises.map((entry) => entry.exerciseId)).size !== item.exercises.length
    )
      continue
    const exercises = rows.map(({ entry, exercise }) => ({
      id: exercise!.id,
      name: exercise!.name,
      muscleGroup: exercise!.muscleGroup,
      sets: entry.sets,
      reps: entry.reps,
      unit: exercise!.repetitionUnit === "seconds" ? ("seconds" as const) : ("reps" as const),
      restSeconds: entry.restSeconds ?? DEFAULT_REST_SECONDS,
    }))
    const seconds = exercises.reduce(
      (sum, row) =>
        sum +
        row.sets * ((row.unit === "seconds" ? row.reps : SECONDS_PER_REP_SET) + row.restSeconds),
      0,
    )
    built.push({
      id: `prop-${generateId()}`,
      kind: "use_workout",
      status: "pending",
      title: item.title.trim(),
      minutes: Math.max(1, Math.round(seconds / 60)),
      sets: exercises.reduce((sum, row) => sum + row.sets, 0),
      exercises,
    })
  }
  if (!built.length) return []

  await getDb()
    .insert(coachProposals)
    .values(
      built.map(({ id, status: _status, kind: _kind, ...plan }) => ({
        id,
        userId,
        conversationId,
        kind: "use_workout" as const,
        payload: JSON.stringify(plan satisfies WorkoutPlan),
        // Nothing is created on the server: the app keeps the routine on the phone.
        targetId: id,
        createdAt: now,
        expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
      })),
    )
    .run()
  return built
}

/** The user's decisions on proposals, for redrawing an old chat. */
export async function proposalStatuses(userId: string, ids: string[]) {
  if (!ids.length) return new Map<string, ProposalView["status"]>()
  const rows = await getDb()
    .select({ id: coachProposals.id, status: coachProposals.status })
    .from(coachProposals)
    .where(and(eq(coachProposals.userId, userId), inArray(coachProposals.id, ids)))
    .all()
  return new Map(rows.map((row) => [row.id, row.status]))
}

async function ownProposal(userId: string, id: string) {
  const row = await getDb()
    .select()
    .from(coachProposals)
    .where(and(eq(coachProposals.id, id), eq(coachProposals.userId, userId)))
    .get()
  if (!row) throw notFound()
  return row
}

const proposalDismissed = () =>
  status(409, {
    success: false,
    code: "proposal_dismissed",
    message: "You dismissed this suggestion. Ask the coach again to get it back.",
  })

const proposalExpired = () =>
  status(410, {
    success: false,
    code: "proposal_expired",
    message: "This suggestion is out of date. Ask the coach for a new one.",
  })

const proposalSaved = (kind: "log_meal" | "use_workout") =>
  status(409, {
    success: false,
    code: "proposal_saved",
    message:
      kind === "use_workout"
        ? "You already chose this workout. Change it from the routine screen instead."
        : "This meal is already saved. Delete it from the Meals tab instead.",
  })

/**
 * Saves a proposal the user confirmed. It writes what was checked when it was proposed, through
 * the same path as a meal the user logs by hand, and a second tap writes nothing new.
 */
export async function saveProposal(userId: string, id: string, now = new Date()) {
  const row = await ownProposal(userId, id)
  if (row.status === "dismissed") throw proposalDismissed()
  if (row.status === "pending" && row.expiresAt.getTime() < now.getTime()) throw proposalExpired()

  const db = getDb()
  if (row.kind === "use_workout") {
    // The routine lives on the phone, so there is nothing to write here: the answer hands back the
    // checked workout for the app to keep, as often as it asks, until the user decides.
    if (row.status === "pending") {
      const updated = await db
        .update(coachProposals)
        .set({ status: "saved", decidedAt: now })
        .where(
          and(
            eq(coachProposals.id, id),
            eq(coachProposals.userId, userId),
            eq(coachProposals.status, "pending"),
          ),
        )
        .returning({ id: coachProposals.id })
        .all()
      if (!updated.length) {
        const latest = await ownProposal(userId, id)
        if (latest.status === "dismissed") throw proposalDismissed()
      }
    }
    return { id, status: "saved" as const, workout: JSON.parse(row.payload) as WorkoutPlan }
  }

  const meal = JSON.parse(row.payload) as StoredPayload["meal"]
  if (row.status === "saved") {
    return {
      id,
      status: "saved" as const,
      mealId: row.targetId,
      date: meal.targetDate ?? toDateKey(now),
    }
  }

  // Write the meal and mark the proposal saved in one atomic D1 batch.
  const claim = db
    .update(coachProposals)
    .set({ status: "saved", decidedAt: now })
    .where(
      and(
        eq(coachProposals.id, id),
        eq(coachProposals.userId, userId),
        eq(coachProposals.status, "pending"),
      ),
    )
  const saved = await Meals.create(userId, { ...meal, id: row.targetId }, undefined, [claim])
  const latest = await ownProposal(userId, id)
  if (latest.status === "dismissed") {
    await Meals.remove(userId, saved.id).catch(() => undefined)
    throw proposalDismissed()
  }
  return { id, status: "saved" as const, mealId: saved.id, date: saved.targetDate }
}

export async function dismissProposal(userId: string, id: string, now = new Date()) {
  const row = await ownProposal(userId, id)
  if (row.status === "saved") throw proposalSaved(row.kind)
  if (row.status === "pending") {
    const updated = await getDb()
      .update(coachProposals)
      .set({ status: "dismissed", decidedAt: now })
      .where(
        and(
          eq(coachProposals.id, id),
          eq(coachProposals.userId, userId),
          eq(coachProposals.status, "pending"),
        ),
      )
      .returning({ id: coachProposals.id })
      .all()
    if (!updated.length) {
      const latest = await ownProposal(userId, id)
      if (latest.status === "saved") throw proposalSaved(latest.kind)
    }
  }
  return { id, status: "dismissed" as const }
}
