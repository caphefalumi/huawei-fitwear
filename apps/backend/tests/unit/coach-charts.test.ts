import { describe, expect, it } from "bun:test"

import { dateRange, pickChartRequests } from "../../src/modules/coach/charts"

describe("pickChartRequests", () => {
  it("keeps known metrics, takes the nearest range, and falls back to 14 days", () => {
    expect(pickChartRequests([{ metric: "protein", days: 60 }])).toEqual([
      { metric: "protein", days: 90 },
    ])
    expect(pickChartRequests([{ metric: "protein", days: 365 }])).toEqual([
      { metric: "protein", days: 90 },
    ])
    expect(pickChartRequests([{ metric: "protein" }])).toEqual([{ metric: "protein", days: 14 }])
    expect(
      pickChartRequests([
        { metric: "calories", days: 7 },
        { metric: "weight", days: 45 },
      ]),
    ).toEqual([
      { metric: "calories", days: 7 },
      { metric: "weight", days: 30 },
    ])
  })

  it("drops unknown metrics, junk and duplicates, and caps the count", () => {
    expect(
      pickChartRequests([
        { metric: "sleep_score", days: 7 },
        null,
        "calories",
        { metric: "protein", days: 30 },
        { metric: "protein", days: 30 },
        { metric: "weight", days: 90 },
        { metric: "workout_sets", days: 7 },
      ]),
    ).toEqual([
      { metric: "protein", days: 30 },
      { metric: "weight", days: 90 },
    ])
  })
})

describe("dateRange", () => {
  it("lists the days oldest first, ending today", () => {
    expect(dateRange("2026-03-02", 3)).toEqual(["2026-02-28", "2026-03-01", "2026-03-02"])
  })
})
