import { junkFoods, mealFit, reasonText } from "../utils/meal-fit"

const item = (name: string, detail: string, kcal = 0) => ({ name, detail, kcal })
const totals = (kcal: number, protein: number, carbs: number, fat: number) => ({
  kcal,
  protein,
  carbs,
  fat,
})
const base = {
  mealType: "lunch" as const,
  goal: "maintenance" as const,
  calorieTargetKcal: 2200,
  consumedKcal: 600,
}

describe("junk food", () => {
  it("matches fast food and sweets by whole word, in English and Vietnamese", () => {
    expect(
      junkFoods([
        item("Gà rán", "200g"),
        item("French fries", "120g"),
        item("Trà sữa trân châu", "500ml"),
        item("Pancakes", "150g"),
        item("Protein snack bar", "60g"),
        item("Phở bò", "450g"),
        item("Cơm tấm", "350g"),
      ]),
    ).toEqual(["Gà rán", "French fries", "Trà sữa trân châu"])
  })
})

describe("mealFit", () => {
  it("says nothing about a balanced meal", () => {
    expect(
      mealFit({
        ...base,
        items: [item("Cơm gà", "400g")],
        totals: totals(620, 38, 80, 14),
      }),
    ).toBeNull()
  })

  it("flags fast food for every goal and names it", () => {
    const fit = mealFit({
      ...base,
      goal: "muscle_gain",
      items: [item("Fried chicken", "250g"), item("Coca-Cola", "330ml")],
      totals: totals(820, 45, 70, 40),
    })
    expect(fit?.title).toBe("This looks like fast food or sweets")
    expect(fit?.reasons[0]).toEqual({ kind: "junk", foods: ["Fried chicken", "Coca-Cola"] })
    expect(reasonText(fit!.reasons[0])).toBe(
      "Fried chicken and Coca-Cola are usually high in fat, sugar or salt.",
    )
  })

  it("for weight loss, flags calorie-dense plates, counting solid food only", () => {
    const fit = mealFit({
      ...base,
      goal: "weight_loss",
      calorieTargetKcal: null,
      items: [item("Bánh mì thịt", "200g", 550), item("Cà phê sữa", "250ml", 120)],
      totals: totals(670, 22, 80, 24),
    })
    // The coffee is a drink, so it counts toward neither side: 550 kcal over 200 g.
    expect(fit?.reasons).toContainEqual({ kind: "dense", kcalPer100g: 275 })
    expect(fit?.title).toBe("Not a great fit for losing weight")
    expect(fit?.tip).toBe("Try a smaller portion, or fill half the plate with vegetables.")
  })

  it("flags a meal that takes the day well over the calorie target", () => {
    const fit = mealFit({
      ...base,
      consumedKcal: 1900,
      items: [item("Cơm gà", "400g")],
      totals: totals(620, 38, 80, 14),
    })
    expect(fit?.reasons).toEqual([{ kind: "over_target", overKcal: 320 }])
    // Within 10% of the target is estimate noise, not a warning.
    expect(
      mealFit({
        ...base,
        consumedKcal: 1700,
        items: [item("Cơm gà", "400g")],
        totals: totals(620, 38, 80, 14),
      }),
    ).toBeNull()
  })

  it("flags fat above 45% of calories", () => {
    const fit = mealFit({
      ...base,
      items: [item("Thịt kho", "250g")],
      totals: totals(600, 30, 10, 48),
    })
    expect(fit?.reasons).toEqual([{ kind: "fatty", fatShare: 72 }])
    expect(fit?.title).toBe("Heavier than your plan")
    // Without a goal set, the same plate is still judged on fat.
    expect(
      mealFit({
        ...base,
        goal: null,
        items: [item("Thịt kho", "250g")],
        totals: totals(600, 30, 10, 48),
      })?.title,
    ).toBe("Heavier than your plan")
  })

  it("for muscle gain, flags a main meal under 20 g of protein, but not a snack", () => {
    const meal = { ...base, goal: "muscle_gain" as const, items: [item("Xôi", "300g")] }
    const fit = mealFit({ ...meal, totals: totals(520, 12, 100, 6) })
    expect(fit?.reasons).toEqual([{ kind: "low_protein", proteinG: 12 }])
    expect(fit?.tip).toBe("Add a protein source such as eggs, chicken, fish or tofu.")
    expect(mealFit({ ...meal, mealType: "snack", totals: totals(520, 12, 100, 6) })).toBeNull()
    // Going over the target is the plan when gaining.
    expect(mealFit({ ...meal, consumedKcal: 2400, totals: totals(700, 40, 90, 15) })).toBeNull()
  })

  it("ignores small bites and empty meals", () => {
    expect(
      mealFit({
        ...base,
        goal: "weight_loss",
        items: [item("Peanuts", "30g")],
        totals: totals(170, 7, 5, 14),
      }),
    ).toBeNull()
    expect(mealFit({ ...base, items: [], totals: totals(0, 0, 0, 0) })).toBeNull()
  })
})
