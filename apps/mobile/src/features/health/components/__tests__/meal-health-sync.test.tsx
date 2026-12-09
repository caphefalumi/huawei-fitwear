import { act, render } from "@testing-library/react-native"
import { Platform } from "react-native"

import { showToast } from "@/components/feedback/toast"
import { useAuth } from "@/features/auth"
import { useMeals } from "@/features/meals"

import { syncMealsToDeviceHealth } from "../../api/meal-sync"
import { useHealthPrefs } from "../../store/health-prefs.store"
import { MealHealthSync } from "../meal-health-sync"

jest.mock("expo", () => ({ isRunningInExpoGo: jest.fn(() => false) }))
jest.mock("@/components/feedback/toast", () => ({ showToast: jest.fn() }))
jest.mock("@/features/auth", () => ({ useAuth: jest.fn() }))
jest.mock("@/features/meals", () => ({ useMeals: jest.fn() }))
jest.mock("../../api/meal-sync", () => ({ syncMealsToDeviceHealth: jest.fn() }))

const history = [
  {
    id: "m1",
    name: "Lunch",
    mealType: "lunch",
    loggedAt: "2026-12-09T05:00:00.000Z",
    kcal: 500,
    macros: { protein: 30, carbs: 50, fat: 15 },
  },
]

function meals(state: "ready" | "loading" | "offline" | "error", list = history) {
  jest.mocked(useMeals).mockReturnValue({ history: list, historyState: state } as never)
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.replaceProperty(Platform, "OS", "android")
  jest.mocked(useAuth).mockReturnValue({ user: { id: "user-1" } } as never)
  jest.mocked(syncMealsToDeviceHealth).mockImplementation(async (_user, _meals, synced) => ({
    synced: { ...synced, m1: "fp" },
    error: null,
  }))
  useHealthPrefs.setState({ syncMeals: true, syncedMeals: {} })
  meals("ready")
})

test("writes the meals and remembers what went through", async () => {
  await render(<MealHealthSync />)
  expect(syncMealsToDeviceHealth).toHaveBeenCalledWith(
    "user-1",
    [
      {
        id: "m1",
        name: "Lunch",
        mealType: "lunch",
        loggedAt: "2026-12-09T05:00:00.000Z",
        kcal: 500,
        proteinG: 30,
        carbsG: 50,
        fatG: 15,
      },
    ],
    {},
  )
  expect(useHealthPrefs.getState().syncedMeals).toEqual({ m1: "fp" })
})

test("does nothing with sync off, signed out, or before the meals are known", async () => {
  useHealthPrefs.setState({ syncMeals: false })
  await render(<MealHealthSync />)
  expect(syncMealsToDeviceHealth).not.toHaveBeenCalled()

  useHealthPrefs.setState({ syncMeals: true })
  for (const state of ["loading", "offline", "error"] as const) {
    meals(state, [])
    await render(<MealHealthSync />)
  }
  jest.mocked(useAuth).mockReturnValue({ user: null } as never)
  meals("ready")
  await render(<MealHealthSync />)
  expect(syncMealsToDeviceHealth).not.toHaveBeenCalled()
})

test("does nothing on a platform with no health app", async () => {
  jest.replaceProperty(Platform, "OS", "web")
  await render(<MealHealthSync />)
  expect(syncMealsToDeviceHealth).not.toHaveBeenCalled()
})

test("turning sync on writes the meals", async () => {
  useHealthPrefs.setState({ syncMeals: false })
  await render(<MealHealthSync />)
  expect(syncMealsToDeviceHealth).not.toHaveBeenCalled()
  await act(async () => useHealthPrefs.setState({ syncMeals: true }))
  expect(syncMealsToDeviceHealth).toHaveBeenCalledTimes(1)
})

test("says once when Health did not take the meals, and keeps the rest of the record", async () => {
  jest
    .mocked(syncMealsToDeviceHealth)
    .mockResolvedValue({ synced: { other: "fp" }, error: new Error("Allow it in Health Connect.") })
  const screen = await render(<MealHealthSync />)
  expect(showToast).toHaveBeenCalledTimes(1)
  expect(showToast).toHaveBeenCalledWith({
    message: "Not synced to Health Connect: Allow it in Health Connect.",
  })
  expect(useHealthPrefs.getState().syncedMeals).toEqual({ other: "fp" })
  // The next change tries again, without a second toast.
  meals("ready", [...history])
  screen.rerender(<MealHealthSync />)
  await act(async () => {})
  expect(syncMealsToDeviceHealth).toHaveBeenCalledTimes(2)
  expect(showToast).toHaveBeenCalledTimes(1)
})
