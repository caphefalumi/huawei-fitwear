import { render } from "@testing-library/react-native"

import { useAuth } from "@/features/auth"
import { posthog } from "@/lib/analytics/posthog"

import { useDaySummary } from "../../hooks/meals-hooks"
import { MealFitNotice } from "../meal-fit-notice"

jest.mock("@/features/auth", () => ({ useAuth: jest.fn() }))
jest.mock("@/lib/analytics/posthog", () => ({ posthog: { capture: jest.fn() } }))
jest.mock("../../hooks/meals-hooks", () => ({
  localDate: () => "2026-12-08",
  useDaySummary: jest.fn(),
}))

const meal = (name: string, detail: string, kcal: number, protein: number, fat: number) => ({
  id: name,
  name,
  detail,
  kcal,
  macros: { protein, carbs: 40, fat },
  glyph: "drumstick" as const,
})

function setUp(goal: "weight_loss" | "maintenance" | "muscle_gain", consumed = 0) {
  jest.mocked(useAuth).mockReturnValue({ user: { fitnessGoal: goal } } as never)
  jest.mocked(useDaySummary).mockReturnValue({
    targets: { calorieTargetKcal: 2000 },
    consumed: { caloriesKcal: consumed },
  } as never)
}

beforeEach(() => jest.clearAllMocks())

test("warns about fast food with the meal's own numbers and a tip", async () => {
  setUp("weight_loss")
  const items = [meal("Gà rán", "250g", 700, 40, 45)]
  const screen = await render(
    <MealFitNotice
      items={items}
      totals={{ kcal: 700, protein: 40, carbs: 40, fat: 45 }}
      mealType="dinner"
    />,
  )
  expect(screen.getByText("This looks like fast food or sweets")).toBeTruthy()
  expect(screen.getByText("Gà rán is usually high in fat, sugar or salt.")).toBeTruthy()
  expect(screen.getByText("Calorie dense: about 280 kcal per 100 g.")).toBeTruthy()
  expect(screen.getByText("High in fat: 58% of its calories.")).toBeTruthy()
  expect(posthog?.capture).toHaveBeenCalledWith("meal_fit_warning_shown", {
    reasons: "junk,dense,fatty",
  })
})

test("counts what was already eaten today against the calorie target", async () => {
  setUp("maintenance", 1800)
  const items = [meal("Cơm gà", "400g", 600, 38, 14)]
  const screen = await render(
    <MealFitNotice
      items={items}
      totals={{ kcal: 600, protein: 38, carbs: 80, fat: 14 }}
      mealType="lunch"
    />,
  )
  expect(screen.getByText("Takes today 400 kcal over your calorie target.")).toBeTruthy()
})

test("shows nothing for a meal that suits the goal", async () => {
  setUp("muscle_gain")
  const items = [meal("Cơm gà", "400g", 600, 38, 14)]
  const screen = await render(
    <MealFitNotice
      items={items}
      totals={{ kcal: 600, protein: 38, carbs: 80, fat: 14 }}
      mealType="lunch"
    />,
  )
  expect(screen.toJSON()).toBeNull()
  expect(posthog?.capture).not.toHaveBeenCalled()
})
