import type { MealLog, MealType } from "../hooks/meals-hooks"
import { recentMeals, weekDays, weekInsights, type DayTargets } from "../utils/meal-insights"

let next = 0
const meal = (
  targetDate: string,
  hour: number,
  mealType: MealType,
  foods: [string, number, number][],
): MealLog => {
  const items = foods.map(([name, kcal, protein]) => ({
    id: `item-${next++}`,
    name,
    detail: "100g",
    kcal,
    macros: { protein, carbs: 10, fat: 5 },
    glyph: "wheat" as const,
  }))
  return {
    id: `meal-${next++}`,
    name: mealType,
    date: targetDate,
    time: `${hour}:00`,
    targetDate,
    loggedAt: new Date(`${targetDate}T${String(hour).padStart(2, "0")}:30:00`).toISOString(),
    mealType,
    imageUrl: null,
    items,
    kcal: items.reduce((sum, item) => sum + item.kcal, 0),
    macros: {
      protein: items.reduce((sum, item) => sum + item.macros.protein, 0),
      carbs: 10 * items.length,
      fat: 5 * items.length,
    },
  }
}

const target: DayTargets = {
  calorieTargetKcal: 2000,
  proteinTargetG: 100,
  carbsTargetG: 250,
  fatTargetG: 70,
}

describe("weekInsights", () => {
  const meals = [
    meal("2026-12-07", 7, "breakfast", [["Phở bò", 500, 30]]),
    meal("2026-12-07", 12, "lunch", [["Cơm tấm", 1400, 75]]),
    meal("2026-12-06", 8, "breakfast", [["Pho bo", 450, 25]]),
    meal("2026-12-06", 19, "dinner", [["Salad", 300, 10]]),
    // Outside the window.
    meal("2026-11-20", 7, "breakfast", [["Phở bò", 500, 30]]),
  ]
  const targets = new Map([
    ["2026-12-07", target],
    ["2026-12-06", target],
  ])
  const result = weekInsights(meals, "2026-12-08", targets)

  it("covers the seven days that end on the last day", () => {
    expect(result.days).toEqual(weekDays("2026-12-08"))
    expect(result.days[0]).toBe("2026-12-02")
    expect(result.mealCount).toBe(4)
    expect(result.loggedDays).toBe(2)
    expect(result.averageKcal).toBe(1325)
  })

  it("takes the median time of each meal type", () => {
    expect(result.timing.map((entry) => entry.mealType)).toEqual(["breakfast", "lunch", "dinner"])
    expect(result.timing[0]).toEqual({ mealType: "breakfast", count: 2, usualMinutes: 480 })
  })

  it("counts foods regardless of accents and case", () => {
    expect(result.topFoods[0]).toEqual({ name: "Phở bò", count: 2, averageKcal: 475 })
  })

  it("counts calories within 10% and protein at target as hits", () => {
    // 1900 kcal and 105 g protein on the 7th; 750 kcal and 35 g on the 6th.
    expect(result.hits).toEqual({ days: 2, calories: 1, protein: 1 })
  })

  it("skips days without a target", () => {
    expect(weekInsights(meals, "2026-12-08", new Map()).hits.days).toBe(0)
  })
})

describe("recentMeals", () => {
  it("keeps the newest meal of each set of foods", () => {
    const older = meal("2026-12-01", 7, "breakfast", [["Oats", 300, 10]])
    const newer = meal("2026-12-05", 7, "breakfast", [["Oats", 320, 11]])
    const other = meal("2026-12-04", 12, "lunch", [["Rice", 600, 20]])
    expect(recentMeals([older, other, newer]).map((entry) => entry.id)).toEqual([
      newer.id,
      other.id,
    ])
  })
})
