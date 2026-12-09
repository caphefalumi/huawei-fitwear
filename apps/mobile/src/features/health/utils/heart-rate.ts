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
 * Estimated maximum heart rate: 208 − 0.7 × age (Tanaka, 2001), which fits adults better than
 * 220 − age. Without a usable age it is the estimate for a 33-year-old.
 */
export function maxHeartRate(birthDate: string | null | undefined) {
  const age = ageOn(birthDate)
  const estimate = age === null ? DEFAULT_LIMIT : Math.round(208 - 0.7 * age)
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, estimate))
}

/** The heart rate to warn at: the wearer's own limit, or else their estimated maximum. Staying above it means slowing down. */
export function heartRateLimit(birthDate: string | null | undefined, own: number | null) {
  if (own !== null) return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.round(own)))
  return maxHeartRate(birthDate)
}

/** A gap between readings longer than this is not counted: the watch was off or the sensor lost. */
export const MAX_GAP_MS = 15_000

/** Recovery compares a reading with the one a minute later, give or take a few seconds. */
const RECOVERY_MS = 60_000
const RECOVERY_SLACK_MS = 5_000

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

/** Zones as a share of the maximum heart rate, as on Garmin and Apple Watch: easy to peak. */
export const ZONE_NAMES = ["Easy", "Warm-up", "Aerobic", "Hard", "Peak"] as const
const ZONE_STARTS = [0, 0.6, 0.7, 0.8, 0.9]

/** Seconds spent in each zone. */
export function heartRateZones(samples: HeartRateSample[], max: number) {
  const seconds = ZONE_NAMES.map(() => 0)
  samples.forEach(([at, bpm], index) => {
    const next = samples[index + 1]?.[0]
    const ms = next === undefined ? 1000 : Math.min(Math.max(next - at, 0), MAX_GAP_MS)
    const share = bpm / max
    let zone = 0
    ZONE_STARTS.forEach((start, position) => {
      if (share >= start) zone = position
    })
    seconds[zone] = (seconds[zone] ?? 0) + ms / 1000
  })
  return seconds.map((value) => Math.round(value))
}

/** Each reading as the median of the five around it, so one noisy reading is neither a peak nor a trough. */
function smoothed(samples: HeartRateSample[]) {
  return samples.map(([at], index) => {
    const around = samples
      .slice(Math.max(0, index - 2), index + 3)
      .map(([, bpm]) => bpm)
      .sort((a, b) => a - b)
    return [at, around[Math.floor(around.length / 2)]!] as HeartRateSample
  })
}

/**
 * How far the heart rate fell in the best minute of the workout: from a reading to the one a
 * minute later. A fitter heart recovers more between sets. Null when nothing fell by 5 bpm or more.
 */
export function bestRecovery(samples: HeartRateSample[]) {
  const readings = smoothed(samples)
  let best = 0
  let later = 0
  for (const [at, bpm] of readings) {
    // The reading nearest a minute on; readings come in time order, so this only moves forward.
    const target = at + RECOVERY_MS
    while (
      later + 1 < readings.length &&
      Math.abs(readings[later + 1]![0] - target) <= Math.abs(readings[later]![0] - target)
    )
      later++
    const reading = readings[later]
    if (!reading || Math.abs(reading[0] - target) > RECOVERY_SLACK_MS) continue
    best = Math.max(best, bpm - reading[1])
  }
  return best >= 5 ? Math.round(best) : null
}

/** What the watch's readings say about a workout: for the summary screen. */
export function workoutHeartRate(samples: HeartRateSample[], max: number) {
  const summary = heartRateSummary(samples)
  if (!summary) return null
  return {
    ...summary,
    zones: heartRateZones(samples, max),
    recovery: bestRecovery(samples),
  }
}
