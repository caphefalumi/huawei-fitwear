import type { HeartRateSample } from "./heart-rate"
import { ageOn, MAX_GAP_MS } from "./heart-rate"

/** Strength training with rests between sets: 3.5 METs (2024 Compendium of Physical Activities). */
const STRENGTH_MET = 3.5
const KJ_PER_KCAL = 4.184

export type BodyProfile = {
  weightKg: number | null | undefined
  birthDate: string | null | undefined
  gender: "male" | "female" | "other" | null | undefined
}

/** Energy per minute from heart rate, age and weight (Keytel et al., 2005); the average for an unknown sex. */
function keytelPerMinute(
  bpm: number,
  weightKg: number,
  age: number,
  gender: BodyProfile["gender"],
) {
  const male = (-55.0969 + 0.6309 * bpm + 0.1988 * weightKg + 0.2017 * age) / KJ_PER_KCAL
  const female = (-20.4022 + 0.4472 * bpm - 0.1263 * weightKg + 0.074 * age) / KJ_PER_KCAL
  return gender === "male" ? male : gender === "female" ? female : (male + female) / 2
}

/**
 * Estimated active energy of a workout in kcal, above what the body spends at rest. Where the
 * watch's heart rate covers the workout it uses that; the rest of the time it uses the typical
 * rate for strength training. Null without a usable weight or time. It is an estimate: a wrist
 * sensor misreads under load, so apps should say so.
 */
export function activeCalories(
  samples: HeartRateSample[],
  startedAt: number,
  completedAt: number,
  body: BodyProfile,
) {
  const weight = body.weightKg
  const durationMs = completedAt - startedAt
  if (!weight || !Number.isFinite(weight) || weight < 20 || weight > 400) return null
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null
  const resting = weight / 60
  const age = ageOn(body.birthDate)
  let coveredMs = 0
  let kcal = 0
  if (age !== null) {
    const inside = samples.filter(([at]) => at >= startedAt && at <= completedAt)
    inside.forEach(([at, bpm], index) => {
      const next = inside[index + 1]?.[0] ?? Math.min(at + 1000, completedAt)
      const ms = Math.min(Math.max(next - at, 0), MAX_GAP_MS)
      coveredMs += ms
      kcal += Math.max(0, keytelPerMinute(bpm, weight, age, body.gender) - resting) * (ms / 60_000)
    })
  }
  const restMs = Math.max(0, durationMs - coveredMs)
  kcal += (STRENGTH_MET - 1) * resting * (restMs / 60_000)
  return Math.round(kcal)
}
