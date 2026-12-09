import { ageOn, heartRateLimit, heartRateSummary } from "../utils/heart-rate"

const NOW = new Date(2026, 5, 15)

describe("heart rate limit", () => {
  test("counts age from the birthday", () => {
    expect(ageOn("1996-06-15", NOW)).toBe(30)
    expect(ageOn("1996-06-16", NOW)).toBe(29)
    expect(ageOn(null, NOW)).toBeNull()
    expect(ageOn("not a date", NOW)).toBeNull()
    expect(ageOn("2025-01-01", NOW)).toBeNull()
  })

  test("estimates the maximum from age (Tanaka), or uses the wearer's own", () => {
    jest.useFakeTimers({ now: NOW })
    expect(heartRateLimit("1996-06-15", null)).toBe(187)
    expect(heartRateLimit("1956-01-01", null)).toBe(159)
    expect(heartRateLimit(null, null)).toBe(185)
    expect(heartRateLimit("1996-06-15", 172)).toBe(172)
    // A limit outside what makes sense is held to it.
    expect(heartRateLimit(null, 60)).toBe(120)
    expect(heartRateLimit(null, 260)).toBe(220)
    jest.useRealTimers()
  })

  test("sums up a workout's readings", () => {
    expect(heartRateSummary([])).toBeNull()
    expect(
      heartRateSummary([
        [1, 120],
        [2, 150],
        [3, 181],
      ]),
    ).toEqual({ average: 150, max: 181 })
  })
})
