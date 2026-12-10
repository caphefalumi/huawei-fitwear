import { Platform } from "react-native"

import { fitUploadLimit } from "@/features/camera/api/fit-upload-limit"
import { apiRequest } from "@/lib/api/client"
import { deviceRegion } from "@/lib/locale/region"

import type { FoodEntry, NutritionSummary } from "../hooks/meals-hooks"

export type ApiMealItem = {
  id?: string
  foodName: string
  estimatedWeightG: number
  servingUnit?: "g" | "ml"
  correctedWeightG?: number | null
  caloriesKcal: number
  proteinG: number
  carbsG: number
  fatG: number
  aiConfidence?: number | null
}

export type ApiMeal = {
  id: string
  mealType: "breakfast" | "lunch" | "dinner" | "snack"
  /** A short name the photo analysis gave the meal, when it had one. */
  title?: string | null
  targetDate: string
  loggedAt: string
  imageUrl: string | null
  /** The photo of what was left after eating, once leftovers are logged. */
  leftoversImageUrl?: string | null
  items: ApiMealItem[]
}

/** A meal keeps up to two photos: the meal as served, and what was left after eating. */
export type MealPhotoKind = "served" | "leftovers"

/** The share of each item the photo suggests was left, or null where it could not tell. */
export type LeftoversEstimate = { items: { id: string; left: number | null }[] }

type ApiFood = {
  id: string
  name: string
  servingUnit: "g" | "ml"
  glyph: FoodEntry["glyph"]
  caloriesPer100: number
  proteinPer100G: number
  carbsPer100G: number
  fatPer100G: number
  servingSize?: number | null
  imageUrl?: string | null
  imageCredit?: string | null
}

type Nutrient = "kcal" | "protein" | "carbs" | "fat"

export type BarcodeProduct = {
  name?: string
  brand?: string
  servingUnit: "g" | "ml"
  per100: Partial<Record<Nutrient, number>>
}

export type LabelReading = {
  name: string | null
  basis:
    | { kind: "per100"; unit: "g" | "ml" }
    | { kind: "serving"; unit: "g" | "ml"; amount: number }
    | null
  nutrition: Record<Nutrient, number | null>
}

export type MealWriteInput = {
  path: string
  method: string
  body?: unknown
}

export type AnalyzeMealInput = {
  photoId: string
  /** Up to two more photos of the same meal from other angles. */
  morePhotoIds?: string[]
  description?: string
  portionVolumeMl?: number
  /** Take the meal detector's answer as it is, without the Gemma fallback. */
  developerMode?: boolean
}

export type MealAnalysis = {
  items: ApiMealItem[]
  title?: string
  source?: "detector" | "gemma"
}

const PHOTO_TYPES: Record<string, string> = {
  heic: "image/heic",
  heif: "image/heif",
  png: "image/png",
  webp: "image/webp",
}
/** Originals are a few megabytes, too much for the usual request timeout on a slow network. */
const UPLOAD_TIMEOUT_MS = 60_000

/** Uploads the original photo, shrunk first only if over the limit; the server resizes it and converts it to WebP. */
export async function uploadMealPhoto(original: string): Promise<string> {
  const uri = await fitUploadLimit(original)
  const body = new FormData()
  if (Platform.OS === "web") {
    body.append("image", await (await fetch(uri)).blob(), "meal")
  } else {
    const extension = uri.split(".").pop()?.toLowerCase() ?? ""
    const type = PHOTO_TYPES[extension] ?? "image/jpeg"
    // React Native FormData accepts a URI-backed file part.
    const file = { uri, type, name: `meal.${PHOTO_TYPES[extension] ? extension : "jpg"}` }
    body.append("image", file as unknown as Blob)
  }
  const options = { method: "POST", body, timeoutMs: UPLOAD_TIMEOUT_MS }
  return (await apiRequest<{ photoId: string }>("/meals/photos", options)).photoId
}

export async function fetchMeals(signal?: AbortSignal): Promise<ApiMeal[]> {
  const all: ApiMeal[] = []
  let offset = 0
  while (true) {
    const result = await apiRequest<{ meals: ApiMeal[] }>(`/meals?limit=100&offset=${offset}`, {
      signal,
    })
    all.push(...result.meals)
    if (result.meals.length < 100) return all
    offset += result.meals.length
  }
}

export function fetchMeal(id: string, signal?: AbortSignal): Promise<ApiMeal> {
  return apiRequest<ApiMeal>(`/meals/${encodeURIComponent(id)}`, { signal })
}

export function fetchMealSummary(date: string, signal?: AbortSignal): Promise<NutritionSummary> {
  return apiRequest<NutritionSummary>(`/meals/summary?date=${date}`, { signal })
}

export async function fetchMealPhoto(
  id: string,
  signal?: AbortSignal,
  kind: MealPhotoKind = "served",
): Promise<string> {
  const path = `/meals/${encodeURIComponent(id)}/${kind === "served" ? "photo" : "leftovers/photo"}`
  return (await apiRequest<{ imageUrl: string }>(path, { signal })).imageUrl
}

/** Suggests how much of each item was left, from a photo taken after eating. Saves nothing. */
export function estimateLeftovers(mealId: string, photoId: string) {
  return apiRequest<LeftoversEstimate>(`/meals/${encodeURIComponent(mealId)}/leftovers/estimate`, {
    method: "POST",
    body: { photoId },
  })
}

/**
 * The model reads up to three photos and writes every item, which often takes longer than the
 * usual request timeout; cutting it short told the user to check a connection that was fine.
 */
const ANALYSIS_TIMEOUT_MS = 60_000

/** The phone's country goes along, since portions differ between countries. */
export function analyzeMeal(input: AnalyzeMealInput): Promise<MealAnalysis> {
  const region = deviceRegion()
  return apiRequest<MealAnalysis>("/meals/analyze", {
    method: "POST",
    body: { ...input, ...(region ? { region } : {}) },
    timeoutMs: ANALYSIS_TIMEOUT_MS,
  })
}

export function readNutritionLabel(photoId: string) {
  return apiRequest<LabelReading>("/meals/analyze-label", {
    method: "POST",
    body: { photoId },
  })
}

export async function searchFoods(query: string, signal?: AbortSignal): Promise<FoodEntry[]> {
  // Servings come in the size usual in the phone's country, where the catalogue has one.
  const region = deviceRegion()
  const path = `/foods?q=${encodeURIComponent(query)}${region ? `&region=${region}` : ""}`
  const result = await apiRequest<{ foods: ApiFood[] }>(path, {
    signal,
  })
  return result.foods.map((food) => ({
    id: food.id,
    name: food.name,
    serving: `Per 100 ${food.servingUnit}`,
    unit: food.servingUnit,
    glyph: food.glyph,
    servingSize: food.servingSize ?? undefined,
    image: food.imageUrl ?? undefined,
    imageCredit: food.imageCredit ?? undefined,
    per100: {
      kcal: food.caloriesPer100,
      protein: food.proteinPer100G,
      carbs: food.carbsPer100G,
      fat: food.fatPer100G,
    },
  }))
}

export async function lookupBarcodeFood(
  barcode: string,
  signal: AbortSignal,
): Promise<BarcodeProduct | null> {
  const { food, product } = await apiRequest<{ food: ApiFood | null; product?: BarcodeProduct }>(
    `/foods/barcode/${encodeURIComponent(barcode)}`,
    { signal },
  )
  if (product) return product
  if (!food) return null
  return {
    name: food.name,
    servingUnit: food.servingUnit,
    per100: {
      kcal: food.caloriesPer100,
      protein: food.proteinPer100G,
      carbs: food.carbsPer100G,
      fat: food.fatPer100G,
    },
  }
}

export function writeMeal({ path, method, body }: MealWriteInput): Promise<unknown> {
  return apiRequest<unknown>(path, { method, ...(body === undefined ? {} : { body }) })
}
