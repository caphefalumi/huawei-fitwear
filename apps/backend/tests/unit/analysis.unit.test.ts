import { describe, expect, it, test } from "bun:test"

import { parseMealAnalysis } from "../../src/modules/meals/analysis"
import { shortTitle } from "../../src/modules/meals/title"

describe("Meal analysis result validation", () => {
  it("preserves portion nutrition and uncertainty for user review", () => {
    const item = {
      foodName: "Rice",
      estimatedWeightG: 200,
      caloriesKcal: 260,
      proteinG: 5,
      carbsG: 57,
      fatG: 1,
      aiConfidence: 0.65,
    }
    expect(parseMealAnalysis("```json\n" + JSON.stringify({ items: [item] }) + "\n```")).toEqual({
      items: [item],
    })
  })
  it("accepts no detected food instead of manufacturing a meal", () => {
    expect(parseMealAnalysis('{"items":[]}')).toEqual({ items: [] })
  })
  it.each([
    "not json",
    '{"items":[{"foodName":"Rice"}]}',
    '{"items":[{"foodName":"Rice","estimatedWeightG":200,"caloriesKcal":-10,"proteinG":5,"carbsG":57,"fatG":1}]}',
    '{"items":[],"aiConfidenceOverall":2}',
  ])("rejects unusable provider output: %s", (text) => {
    expect(() => parseMealAnalysis(text)).toThrow()
  })
})

describe("meal title", () => {
  const item = {
    foodName: "Rice",
    estimatedWeightG: 150,
    caloriesKcal: 200,
    proteinG: 4,
    carbsG: 44,
    fatG: 0.4,
  }

  test("keeps a short title and cuts a long one at a word", () => {
    expect(
      parseMealAnalysis(JSON.stringify({ title: " Pho  with rolls ", items: [item] })).title,
    ).toBe("Pho with rolls")
    const long = parseMealAnalysis(
      JSON.stringify({
        title: "Bánh Mì Chảo (Vietnamese sizzling pan dish with eggs, shrimp and pate)",
        items: [item],
      }),
    ).title!
    expect(long.length).toBeLessThanOrEqual(40)
    expect(long).toBe("Bánh Mì Chảo (Vietnamese sizzling pan")
    expect(shortTitle("x".repeat(60))).toHaveLength(40)
  })

  test("drops an empty title", () => {
    expect(parseMealAnalysis(JSON.stringify({ title: "  ", items: [item] }))).not.toHaveProperty(
      "title",
    )
  })
})
