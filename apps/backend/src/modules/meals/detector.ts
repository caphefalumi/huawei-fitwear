/** The self-hosted detector in services/meal-detector, and what its detections mean as meal items. */
import { Value } from "@sinclair/typebox/value"
import { inArray } from "drizzle-orm"
import { t, type Static } from "elysia"

import detectorLabels from "../../../data/detector-labels.json"
import { foods, getDb } from "../../db"
import { scalePer100 } from "../../lib/nutrition"
import type { getFoodDetector } from "../../worker/bindings"
import { regionalServings } from "../foods/service"

export const MIN_DETECTOR_CONFIDENCE = 0.8
const TIMEOUT_MS = 5000
const MAX_ITEMS = 30

export const IGNORED_LABELS = new Set(["Con nguoi (Human)", "Chanh (Lime)"])
/** Detector class name to knowledge base slug. Keyed on names, since ids shift between models. */
const slugs: Record<string, string> = detectorLabels

const detectorResponse = t.Object({
  detections: t.Array(t.Object({ label: t.String(), score: t.Number({ minimum: 0, maximum: 1 }) })),
})
export type Detection = Static<typeof detectorResponse>["detections"][number]

export async function detectFoods(
  detector: NonNullable<ReturnType<typeof getFoodDetector>>,
  image: Uint8Array<ArrayBuffer>,
): Promise<Detection[]> {
  const response = await fetch(`${detector.url.replace(/\/$/, "")}/detect`, {
    method: "POST",
    headers: { Authorization: `Bearer ${detector.key}`, "Content-Type": "image/webp" },
    body: image,
    // A redirect must not carry the key to another host.
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Meal detector answered ${response.status}`)
  const result: unknown = await response.json()
  if (!Value.Check(detectorResponse, result))
    throw new Error("Meal detector sent an unexpected response")
  return result.detections.filter((detection) => !IGNORED_LABELS.has(detection.label))
}

/** Whether the detector's answer can stand without asking Gemma. */
export function isConfident(detections: Detection[]) {
  return (
    detections.length > 0 &&
    detections.every((detection) => detection.score >= MIN_DETECTOR_CONFIDENCE)
  )
}

/**
 * One meal item per detection, with one usual portion of the matching food.
 * `complete` is false when a detection has no food in the knowledge base.
 */
export async function detectedMealItems(
  detections: Detection[],
  portionVolumeMl?: number,
  region?: string,
) {
  const ids = [...new Set(detections.flatMap(({ label }) => slugs[label] ?? []))].map(
    (slug) => `kb-${slug}`,
  )
  const rows = ids.length
    ? await getDb().select().from(foods).where(inArray(foods.id, ids)).all()
    : []
  const byId = new Map(rows.map((food) => [food.id, food]))
  const servings = await regionalServings(region)
  // A measured volume only says something when there is one thing it can belong to.
  const volume = detections.length === 1 ? portionVolumeMl : undefined

  const items = detections.flatMap(({ label, score }) => {
    const food = byId.get(`kb-${slugs[label]}`)
    if (!food) return []
    const servingUnit = food.servingUnit === "ml" ? ("ml" as const) : ("g" as const)
    // Can and bottle classes name their size, e.g. coke_can_330.
    const container = /_(?:can|bottle)_(\d+)$/.exec(label)?.[1]
    const measured =
      volume === undefined
        ? undefined
        : servingUnit === "ml"
          ? volume
          : Math.round(volume * (food.densityGMl ?? 1))
    const amount =
      measured ??
      (servingUnit === "ml" && container
        ? Number(container)
        : (servings.get(food.id) ?? food.servingSize ?? 100))
    return [
      {
        foodName: food.name,
        estimatedWeightG: amount,
        servingUnit,
        ...scalePer100(food, amount),
        aiConfidence: score,
      },
    ]
  })
  return { items: items.slice(0, MAX_ITEMS), complete: items.length === detections.length }
}
