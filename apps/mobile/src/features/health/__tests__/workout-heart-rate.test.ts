import { activeCalories } from "../utils/calories"
import {
  bestRecovery,
  heartRateZones,
  maxHeartRate,
  workoutHeartRate,
  type HeartRateSample,
} from "../utils/heart-rate"

const T0 = 1_764_320_000_000

/** One reading a second from `bpm(second)`. */
const readings = (seconds: number, bpm: (second: number) => number): HeartRateSample[] =>
  Array.from({ length: seconds }, (_, second) => [T0 + second * 1000, bpm(second)])

describe("heart rate zones", () => {
  test("counts seconds in each zone by share of the maximum", () => {
    // 100 bpm of 200 is easy (50%); 130 warm-up (65%); 150 aerobic (75%); 170 hard (85%); 190 peak.
    const samples: HeartRateSample[] = [100, 130, 150, 170, 190].flatMap((bpm, zone) =>
      readings(10, () => bpm).map(([at, value]): HeartRateSample => [at + zone * 10_000, value]),
    )
    expect(heartRateZones(samples, 200)).toEqual([10, 10, 10, 10, 10])
  })

  test("does not count a gap in the readings", () => {
    const samples: HeartRateSample[] = [
      [T0, 100],
      [T0 + 600_000, 100],
    ]
    // The 10 minutes between are skipped: 15 s at most, then the last reading's 1 s.
    expect(heartRateZones(samples, 200)).toEqual([16, 0, 0, 0, 0])
  })

  test("uses the age estimate, or the default when the age is unknown", () => {
    expect(maxHeartRate(null)).toBe(185)
    expect(maxHeartRate("1956-01-01")).toBeLessThan(185)
  })
})

describe("recovery", () => {
  test("finds how far the heart rate fell in the best minute", () => {
    // Up to 170 over a minute, then down to 120 over the next.
    const samples = readings(180, (s) =>
      s < 60 ? 100 + s * (70 / 60) : 170 - (s - 60) * (50 / 120),
    )
    const drop = bestRecovery(samples)
    expect(drop).not.toBeNull()
    expect(drop!).toBeGreaterThanOrEqual(24)
    expect(drop!).toBeLessThanOrEqual(35)
  })

  test("is null for a flat or short workout", () => {
    expect(bestRecovery(readings(120, () => 140))).toBeNull()
    expect(bestRecovery(readings(30, (s) => 170 - s))).toBeNull()
    expect(bestRecovery([])).toBeNull()
  })

  test("a single noisy reading is not a recovery", () => {
    const samples = readings(180, (s) => (s === 30 ? 220 : 130))
    expect(bestRecovery(samples)).toBeNull()
  })

  test("puts the summary together", () => {
    expect(workoutHeartRate([], 190)).toBeNull()
    const summary = workoutHeartRate(
      readings(60, () => 150),
      200,
    )!
    expect(summary).toMatchObject({ average: 150, max: 150, recovery: null })
    expect(summary.zones.reduce((sum, seconds) => sum + seconds, 0)).toBe(60)
  })
})

describe("active calories", () => {
  const body = { weightKg: 80, birthDate: "1996-01-01", gender: "male" as const }
  const hour = 3_600_000

  test("uses the typical rate for strength training with no heart rate", () => {
    // (3.5 - 1) METs x 80 kg x 1 h = 200 kcal.
    expect(activeCalories([], T0, T0 + hour, body)).toBe(200)
  })

  test("follows the heart rate where the watch covers the workout", () => {
    const steady = (bpm: number) => readings(3600, () => bpm)
    const easy = activeCalories(steady(100), T0, T0 + hour, body)!
    const hard = activeCalories(steady(160), T0, T0 + hour, body)!
    expect(hard).toBeGreaterThan(easy)
    // A man of 80 kg at 160 bpm for an hour is on the order of 700-900 kcal in all, 600-800 above rest.
    expect(hard).toBeGreaterThan(500)
    expect(hard).toBeLessThan(900)
  })

  test("never goes below zero at a low heart rate", () => {
    expect(
      activeCalories(
        readings(600, () => 40),
        T0,
        T0 + 600_000,
        body,
      ),
    ).toBeGreaterThanOrEqual(0)
  })

  test("averages the two formulas when the sex is not known, and needs weight and time", () => {
    const steady = readings(600, () => 140)
    const male = activeCalories(steady, T0, T0 + 600_000, body)!
    const female = activeCalories(steady, T0, T0 + 600_000, { ...body, gender: "female" })!
    const other = activeCalories(steady, T0, T0 + 600_000, { ...body, gender: null })!
    expect(other).toBeGreaterThanOrEqual(Math.min(male, female))
    expect(other).toBeLessThanOrEqual(Math.max(male, female))
    expect(activeCalories(steady, T0, T0 + 600_000, { ...body, weightKg: null })).toBeNull()
    expect(activeCalories(steady, T0, T0, body)).toBeNull()
  })

  test("without an age it still estimates from the typical rate", () => {
    expect(
      activeCalories(
        readings(600, () => 150),
        T0,
        T0 + hour,
        { ...body, birthDate: null },
      ),
    ).toBe(200)
  })

  test("ignores readings outside the workout", () => {
    const outside = readings(600, () => 190).map(([at, bpm]): HeartRateSample => [at - hour, bpm])
    expect(activeCalories(outside, T0, T0 + hour, body)).toBe(200)
  })
})
