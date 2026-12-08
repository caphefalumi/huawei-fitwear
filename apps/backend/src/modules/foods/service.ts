import { asc, eq, or, sql } from "drizzle-orm"
import { status } from "elysia"

import { foodServings, getDb, foods as foodsTable, type Food } from "../../db"
import { scalePer100 } from "../../lib/nutrition"
import type { FoodSearchQuery } from "./index"
import { normalizeFoodSearch } from "./search-text"

const DEFAULT_LIMIT = 25

/** Two capital letters, ISO 3166-1 alpha-2, as the phone's region setting gives it. */
export const REGION = "^[A-Z]{2}$"

/**
 * The usual serving of each food in `region`, where it differs from the catalogue's. The table
 * holds a few rows per country, so one country is read whole rather than as a list of IDs.
 */
export async function regionalServings(region: string | undefined, d1?: D1Database) {
  if (!region) return new Map<string, number>()
  const rows = await getDb(d1)
    .select({ foodId: foodServings.foodId, servingSize: foodServings.servingSize })
    .from(foodServings)
    .where(eq(foodServings.region, region))
    .all()
  return new Map(rows.map((row) => [row.foodId, row.servingSize]))
}

// searchName is for matching only and stays out of responses.
function publicFood(
  { searchName: _searchName, ...food }: Food,
  servings: Map<string, number> = new Map(),
) {
  return { ...food, servingSize: servings.get(food.id) ?? food.servingSize }
}

export abstract class Foods {
  static async search(query: FoodSearchQuery, d1?: D1Database) {
    const term = query.q?.trim()
    const normalized = term ? normalizeFoodSearch(term) : ""
    const names = sql`'|' || ${foodsTable.searchName} || '|'`
    const rows = await getDb(d1)
      .select()
      .from(foodsTable)
      .where(
        term
          ? or(
              sql`instr(lower(${foodsTable.name}), lower(${term})) > 0`,
              normalized ? sql`instr(${foodsTable.searchName}, ${normalized}) > 0` : undefined,
            )
          : undefined,
      )
      // A whole name first, then names that start with the term.
      .orderBy(
        ...(normalized
          ? [
              sql`instr(${names}, ${`|${normalized}|`}) > 0 DESC`,
              sql`instr(${names}, ${`|${normalized}`}) > 0 DESC`,
            ]
          : []),
        asc(foodsTable.name),
      )
      .limit(query.limit ?? DEFAULT_LIMIT)
      .all()
    const servings = await regionalServings(query.region, d1)
    return { foods: rows.map((food) => publicFood(food, servings)), count: rows.length }
  }

  static async byId(foodId: string, d1?: D1Database, region?: string) {
    const db = getDb(d1)
    const food = await db.select().from(foodsTable).where(eq(foodsTable.id, foodId)).get()
    if (!food) {
      throw status(404, { success: false, message: "Food not found" })
    }
    return publicFood(food, await regionalServings(region, d1))
  }

  static async estimatePortion(foodId: string, weightG: number, d1?: D1Database) {
    const food = await Foods.byId(foodId, d1)
    return {
      food,
      weightG,
      nutrition: scalePer100(food, weightG),
    }
  }
}
