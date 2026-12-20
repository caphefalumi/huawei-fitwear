import { and, desc, eq, exists, inArray, isNull, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { status } from "elysia"

import { getDb, mealItems as mealItemsTable, mealLogs as mealLogsTable } from "../../db"
import { isDateKey, shiftDateKey, toDateKey } from "../../lib/date"
import { generateId } from "../../lib/id"
import { sumNutrition, type NutritionTotals } from "../../lib/nutrition"
import { Targets } from "../targets/service"
import type {
  MealCreateBody,
  MealItemBody,
  MealItemUpdateBody,
  MealLeftoversBody,
  MealListQuery,
  MealUpdateBody,
} from "./index"
import {
  attachDraftMealPhoto,
  copyMealPhoto,
  deleteMealImage,
  saveMealImage,
} from "./photo-storage"
import { shortTitle } from "./title"

const DEFAULT_LIMIT = 20
const round1 = (value: number) => Math.round(value * 10) / 10
// Allow for small clock differences between the device and the server.
const FUTURE_TOLERANCE_MS = 5 * 60_000

export type MealItemRecord = typeof mealItemsTable.$inferSelect
export type MealLogRecord = typeof mealLogsTable.$inferSelect

export type MealWithItems = MealLogRecord & {
  items: MealItemRecord[]
  totals: NutritionTotals
}

const itemTotals = (items: MealItemRecord[]): NutritionTotals =>
  sumNutrition(
    items.map((item) => ({
      caloriesKcal: item.caloriesKcal,
      proteinG: item.proteinG,
      carbsG: item.carbsG,
      fatG: item.fatG,
    })),
  )

const buildItemRow = (mealLogId: string, item: MealItemBody, createdAt: Date) => ({
  id: generateId(),
  mealLogId,
  foodName: item.foodName,
  servingUnit: item.servingUnit ?? "g",
  estimatedWeightG: item.estimatedWeightG,
  correctedWeightG: item.correctedWeightG ?? null,
  caloriesKcal: item.caloriesKcal,
  proteinG: item.proteinG,
  carbsG: item.carbsG,
  fatG: item.fatG,
  aiConfidence: item.aiConfidence ?? null,
  boundingBoxJson: item.boundingBoxJson ?? null,
  createdAt,
})

export abstract class Meals {
  static async create(
    userId: string,
    body: MealCreateBody,
    d1?: D1Database,
    extraStatements: BatchItem<"sqlite">[] = [],
  ): Promise<MealWithItems> {
    const db = getDb(d1)
    if (body.id) {
      const existing = await db
        .select({ userId: mealLogsTable.userId })
        .from(mealLogsTable)
        .where(eq(mealLogsTable.id, body.id))
        .get()
      // `byId` answers "not found" for another user's meal, and nothing is written.
      if (existing) return Meals.byId(userId, body.id, d1)
    }
    const now = new Date()
    const loggedAt = body.loggedAt === undefined ? now : new Date(body.loggedAt)
    if (body.targetDate && !isDateKey(body.targetDate)) {
      throw status(400, { success: false, message: "targetDate must be a valid calendar date" })
    }

    if (Number.isNaN(loggedAt.getTime())) {
      throw status(400, { success: false, message: "loggedAt must be a valid ISO timestamp" })
    }

    const mealLog = {
      id: body.id ?? generateId(),
      userId,
      targetDate: body.targetDate ?? toDateKey(loggedAt),
      mealType: body.mealType,
      title: body.title?.trim() ? shortTitle(body.title.trim()) : null,
      imageUrl: body.imageUrl ?? null,
      leftoversImageUrl: null,
      scaleReferenceType: body.scaleReferenceType ?? "finger",
      aiConfidenceOverall: body.aiConfidenceOverall ?? null,
      loggedAt,
      createdAt: now,
    }
    if (body.image) mealLog.imageUrl = await saveMealImage(userId, mealLog.id, body.image)
    else if (body.photoId)
      mealLog.imageUrl = await attachDraftMealPhoto(userId, mealLog.id, body.photoId)
    else if (body.copyPhotoFrom)
      mealLog.imageUrl = await copyMealPhoto(userId, body.copyPhotoFrom, mealLog.id)

    const itemRows = body.items.map((item) => buildItemRow(mealLog.id, item, now))

    try {
      await db.batch([
        db.insert(mealLogsTable).values(mealLog),
        db.insert(mealItemsTable).values(itemRows),
        ...extraStatements,
      ])
    } catch (error) {
      if (body.id) {
        const raced = await db
          .select({ userId: mealLogsTable.userId })
          .from(mealLogsTable)
          .where(eq(mealLogsTable.id, body.id))
          .get()
        if (raced) return Meals.byId(userId, body.id, d1)
      }
      if (body.image || body.photoId || body.copyPhotoFrom) {
        try {
          await deleteMealImage(userId, mealLog.id)
        } catch (cleanupError) {
          console.error("Meal image rollback failed", { mealId: mealLog.id, error: cleanupError })
        }
      }
      throw error
    }

    return { ...mealLog, items: itemRows, totals: itemTotals(itemRows) }
  }

  static async list(userId: string, query: MealListQuery, d1?: D1Database) {
    const db = getDb(d1)
    if (query.date && !isDateKey(query.date))
      throw status(400, { success: false, message: "date must be a valid calendar date" })
    const limit = query.limit ?? DEFAULT_LIMIT
    const offset = query.offset ?? 0

    const where = query.date
      ? and(eq(mealLogsTable.userId, userId), eq(mealLogsTable.targetDate, query.date))
      : eq(mealLogsTable.userId, userId)

    const logs = await db
      .select()
      .from(mealLogsTable)
      .where(where)
      .orderBy(desc(mealLogsTable.loggedAt))
      .limit(limit)
      .offset(offset)
      .all()

    if (logs.length === 0) {
      return { meals: [] as MealWithItems[], count: 0 }
    }

    const items = await db
      .select()
      .from(mealItemsTable)
      .where(
        inArray(
          mealItemsTable.mealLogId,
          logs.map((log) => log.id),
        ),
      )
      .all()

    const grouped = new Map<string, MealItemRecord[]>()
    for (const item of items) {
      const bucket = grouped.get(item.mealLogId)
      if (bucket) bucket.push(item)
      else grouped.set(item.mealLogId, [item])
    }

    const meals = logs.map((log) => {
      const logItems = grouped.get(log.id) ?? []
      return { ...log, items: logItems, totals: itemTotals(logItems) }
    })

    return { meals, count: meals.length }
  }

  static async byId(userId: string, mealId: string, d1?: D1Database): Promise<MealWithItems> {
    const db = getDb(d1)

    const log = await db
      .select()
      .from(mealLogsTable)
      .where(and(eq(mealLogsTable.id, mealId), eq(mealLogsTable.userId, userId)))
      .get()

    if (!log) {
      throw status(404, { success: false, message: "Meal log not found" })
    }

    const items = await db
      .select()
      .from(mealItemsTable)
      .where(eq(mealItemsTable.mealLogId, mealId))
      .all()

    return { ...log, items, totals: itemTotals(items) }
  }

  static async update(userId: string, mealId: string, body: MealUpdateBody, d1?: D1Database) {
    const db = getDb(d1)
    const existing = await Meals.byId(userId, mealId, d1)

    const { loggedAt: loggedAtInput, photoId, ...fields } = body
    const changes: Partial<MealLogRecord> = { ...fields }
    if (loggedAtInput !== undefined) {
      const loggedAt = new Date(loggedAtInput)
      if (Number.isNaN(loggedAt.getTime()))
        throw status(400, { success: false, message: "loggedAt must be a valid ISO timestamp" })
      if (loggedAt.getTime() > Date.now() + FUTURE_TOLERANCE_MS)
        throw status(400, { success: false, message: "loggedAt cannot be in the future" })
      changes.loggedAt = loggedAt
      changes.targetDate = body.targetDate ?? toDateKey(loggedAt)
    }
    if (changes.targetDate !== undefined) {
      if (!isDateKey(changes.targetDate))
        throw status(400, { success: false, message: "targetDate must be a valid calendar date" })
      // targetDate is the client's local day, so it may differ from the UTC day by one.
      const reference = toDateKey(changes.loggedAt ?? existing.loggedAt)
      if (
        changes.targetDate !== reference &&
        changes.targetDate !== shiftDateKey(reference, -1) &&
        changes.targetDate !== shiftDateKey(reference, 1)
      )
        throw status(400, { success: false, message: "targetDate must match loggedAt" })
    }

    // After the checks above, so a refused change leaves the old photo.
    if (photoId) changes.imageUrl = await attachDraftMealPhoto(userId, mealId, photoId)

    if (Object.keys(changes).length)
      await db.update(mealLogsTable).set(changes).where(eq(mealLogsTable.id, mealId)).run()

    return Meals.byId(userId, mealId, d1)
  }

  static async remove(userId: string, mealId: string, d1?: D1Database) {
    const db = getDb(d1)
    await Meals.byId(userId, mealId, d1)

    await db.batch([
      db.delete(mealItemsTable).where(eq(mealItemsTable.mealLogId, mealId)),
      db.delete(mealLogsTable).where(eq(mealLogsTable.id, mealId)),
    ])
    await deleteMealImage(userId, mealId)

    return { success: true, message: "Meal log deleted" }
  }

  static async addItem(userId: string, mealId: string, item: MealItemBody, d1?: D1Database) {
    const db = getDb(d1)
    await Meals.byId(userId, mealId, d1)

    const row = buildItemRow(mealId, item, new Date())
    await db.insert(mealItemsTable).values(row).run()

    return Meals.byId(userId, mealId, d1)
  }

  static async updateItem(
    userId: string,
    mealId: string,
    itemId: string,
    body: MealItemUpdateBody,
    d1?: D1Database,
  ) {
    const db = getDb(d1)
    await Meals.byId(userId, mealId, d1)

    const existing = await db
      .select()
      .from(mealItemsTable)
      .where(and(eq(mealItemsTable.id, itemId), eq(mealItemsTable.mealLogId, mealId)))
      .get()

    if (!existing) {
      throw status(404, { success: false, message: "Meal item not found" })
    }

    if (Object.keys(body).length)
      await db.update(mealItemsTable).set(body).where(eq(mealItemsTable.id, itemId)).run()

    return Meals.byId(userId, mealId, d1)
  }

  static async removeItem(userId: string, mealId: string, itemId: string, d1?: D1Database) {
    const db = getDb(d1)
    const meal = await Meals.byId(userId, mealId, d1)

    if (!meal.items.some((item) => item.id === itemId)) {
      throw status(404, { success: false, message: "Meal item not found" })
    }

    if (meal.items.length === 1) {
      return Meals.remove(userId, mealId, d1)
    }

    await db.delete(mealItemsTable).where(eq(mealItemsTable.id, itemId)).run()

    return Meals.byId(userId, mealId, d1)
  }

  /**
   * Takes what was left after eating off the meal in one write. Each item keeps the share that
   * was eaten, an item not eaten at all is removed, and the photo of the leftovers is kept. A
   * meal's leftovers are taken off once: every item change checks that none were logged yet,
   * so two requests racing cannot shrink the items twice.
   */
  static async applyLeftovers(
    userId: string,
    mealId: string,
    body: MealLeftoversBody,
    d1?: D1Database,
  ) {
    const db = getDb(d1)
    const meal = await Meals.byId(userId, mealId, d1)
    if (meal.leftoversImageUrl)
      throw status(409, { success: false, message: "Leftovers are already logged for this meal." })
    const eaten = new Map(body.items.map((item) => [item.id, item.eaten]))
    if (eaten.size !== body.items.length)
      throw status(400, { success: false, message: "List each item once." })
    for (const id of eaten.keys())
      if (!meal.items.some((item) => item.id === id))
        throw status(404, { success: false, message: "Meal item not found" })
    if (meal.items.every((item) => eaten.get(item.id) === 0))
      throw status(400, {
        success: false,
        message: "Nothing was eaten, so there is nothing to log. Delete the meal instead.",
      })

    const unlogged = exists(
      db
        .select({ id: mealLogsTable.id })
        .from(mealLogsTable)
        .where(and(eq(mealLogsTable.id, mealId), isNull(mealLogsTable.leftoversImageUrl))),
    )
    const changes: BatchItem<"sqlite">[] = []
    for (const item of meal.items) {
      const share = eaten.get(item.id) ?? 1
      const where = and(eq(mealItemsTable.id, item.id), unlogged)
      if (share === 0) changes.push(db.delete(mealItemsTable).where(where))
      else if (share < 1)
        changes.push(db.update(mealItemsTable).set(eatenPortion(item, share)).where(where))
    }
    const leftoversImageUrl = await attachDraftMealPhoto(userId, mealId, body.photoId, "leftovers")
    try {
      // Items first: the meal row marks the leftovers as logged, which the item checks read.
      const markLogged = db
        .update(mealLogsTable)
        .set({ leftoversImageUrl })
        .where(and(eq(mealLogsTable.id, mealId), isNull(mealLogsTable.leftoversImageUrl)))
      const statements: BatchItem<"sqlite">[] = [...changes, markLogged]
      await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]])
    } catch (error) {
      await deleteMealImage(userId, mealId, ["leftovers"]).catch((cleanupError) =>
        console.error("Leftovers photo rollback failed", { mealId, error: cleanupError }),
      )
      throw error
    }
    return Meals.byId(userId, mealId, d1)
  }

  static async dailySummary(userId: string, date?: string, d1?: D1Database) {
    const targetDate = date ?? toDateKey()
    if (!isDateKey(targetDate))
      throw status(400, { success: false, message: "date must be a valid calendar date" })
    const db = getDb(d1)
    const [totals, resolvedTargets] = await Promise.all([
      db
        .select({
          caloriesKcal: sql<number>`coalesce(sum(${mealItemsTable.caloriesKcal}), 0)`,
          proteinG: sql<number>`coalesce(sum(${mealItemsTable.proteinG}), 0)`,
          carbsG: sql<number>`coalesce(sum(${mealItemsTable.carbsG}), 0)`,
          fatG: sql<number>`coalesce(sum(${mealItemsTable.fatG}), 0)`,
          mealCount: sql<number>`count(distinct ${mealLogsTable.id})`,
        })
        .from(mealLogsTable)
        .leftJoin(mealItemsTable, eq(mealItemsTable.mealLogId, mealLogsTable.id))
        .where(and(eq(mealLogsTable.userId, userId), eq(mealLogsTable.targetDate, targetDate)))
        .get(),
      Targets.resolve(userId, targetDate, d1),
    ])
    const consumed = sumNutrition([totals!])
    const { targets, profileComplete, missingFields, targetReached } = resolvedTargets

    return {
      targetDate,
      profileComplete,
      missingFields,
      targetReached,
      targets,
      consumed,
      remaining: targets && {
        caloriesKcal: Math.round(targets.calorieTargetKcal - consumed.caloriesKcal),
        proteinG: Math.round(targets.proteinTargetG - consumed.proteinG),
        carbsG: Math.round(targets.carbsTargetG - consumed.carbsG),
        fatG: Math.round(targets.fatTargetG - consumed.fatG),
      },
      mealCount: totals!.mealCount,
    }
  }
}

/** The part of an item that was eaten, as `share` of what was served. */
function eatenPortion(item: MealItemRecord, share: number) {
  const served = item.correctedWeightG ?? item.estimatedWeightG
  return {
    correctedWeightG: Math.max(1, Math.round(served * share)),
    caloriesKcal: Math.round(item.caloriesKcal * share),
    proteinG: round1(item.proteinG * share),
    carbsG: round1(item.carbsG * share),
    fatG: round1(item.fatG * share),
  }
}
