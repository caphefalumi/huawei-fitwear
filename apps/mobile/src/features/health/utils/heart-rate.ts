/** A limit the wearer may set: below it a brisk walk would warn, above it nothing would. */
export const MIN_LIMIT = 120
export const MAX_LIMIT = 220
/** Used when the age is unknown: the estimated maximum of a 33-year-old. */
const DEFAULT_LIMIT = 185

/** One reading: when it was taken, in ms, and beats per minute. */
export type HeartRateSample = [at: number, bpm: number]

export function ageOn(birthDate: string | null | undefined, now = new Date()) {
  if (!birthDate) return null
  const birth = new Date(birthDate)
  if (Number.isNaN(birth.getTime())) return null
  let age = now.getFullYear() - birth.getFullYear()
  const beforeBirthday =
    now.getMonth() < birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())
  if (beforeBirthday) age -= 1
  return age >= 10 && age <= 110 ? age : null
}

/**
 * The heart rate to warn at: the wearer's own limit, or else their estimated maximum, 208 − 0.7 ×
 * age (Tanaka, 2001), which fits adults better than 220 − age. Staying above it means slowing down.
 */
export function heartRateLimit(birthDate: string | null | undefined, own: number | null) {
  if (own !== null) return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.round(own)))
  const age = ageOn(birthDate)
  const estimate = age === null ? DEFAULT_LIMIT : Math.round(208 - 0.7 * age)
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, estimate))
}

/** The average and highest heart rate of a workout, for its record; null with no readings. */
export function heartRateSummary(samples: HeartRateSample[]) {
  if (!samples.length) return null
  let total = 0
  let max = 0
  for (const [, bpm] of samples) {
    total += bpm
    max = Math.max(max, bpm)
  }
  return { average: Math.round(total / samples.length), max }
}
