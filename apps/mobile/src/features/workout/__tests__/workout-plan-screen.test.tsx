import { act, fireEvent, render } from "@testing-library/react-native"
import { router } from "expo-router"

import { useAuth } from "@/features/auth/hooks/auth-hooks"
import { dateKey, useHealth } from "@/features/health"
import { useInjuries } from "@/features/recovery"
import { usePlanPreferences } from "@/features/workout"
import { WorkoutPlanScreen } from "@/features/workout/screens/workout-plan-screen"
import { useWorkoutLog } from "@/features/workout/store/workout-log.store"
import { planNow, useDemoClock } from "@/lib/time/demo-clock"

jest.mock("expo-router", () => {
  const { useEffect } = require("react")
  return {
    router: { push: jest.fn() },
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  }
})
jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn(),
}))
jest.mock("@/features/auth/hooks/auth-hooks", () => ({ useAuth: jest.fn() }))
jest.mock("@/features/health", () => ({
  ...jest.requireActual("@/features/health"),
  useHealth: jest.fn(),
}))
jest.mock("@/features/workout/hooks/workout-hooks", () => ({
  ...jest.requireActual("@/features/workout/hooks/workout-hooks"),
  useWorkouts: () => ({ sessions: [] }),
}))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(useAuth).mockReturnValue({ user: { id: "user-1" } } as never)
  jest.mocked(useHealth).mockReturnValue({
    sex: "Male",
    plan: { goal: "Maintain", sessions: 3, activity: "Moderate", targetWeightKg: null },
  } as never)
  useInjuries.setState({ injuries: [] })
  usePlanPreferences.setState({ minutes: 45, likes: [], dislikes: [] })
  useWorkoutLog.setState({ finished: [] })
  // Demo date on the coming Monday, so Monday, Wednesday and Friday are training days.
  useDemoClock.setState({ offsetDays: (8 - new Date().getDay()) % 7 })
})

test("shows each day's session in the week strip and previews a tapped day", async () => {
  const screen = await render(<WorkoutPlanScreen />)
  expect(screen.getByLabelText(/^Mon \d+, Full Body [AB]$/)).toBeTruthy()
  expect(screen.getByLabelText(/^Tue \d+, Rest day$/)).toBeTruthy()
  expect(screen.getByRole("header", { name: "Today" })).toBeTruthy()

  await fireEvent.press(screen.getByLabelText(/^Tue \d+, Rest day$/))
  expect(screen.getByRole("header", { name: "Tuesday" })).toBeTruthy()
  expect(screen.getAllByText("Rest and recover.").length).toBeGreaterThan(0)

  await fireEvent.press(screen.getByLabelText(/^Wed \d+, Full Body [AB]$/))
  expect(screen.getByRole("header", { name: "Wednesday" })).toBeTruthy()
  expect(screen.getByText("Planned")).toBeTruthy()
})

test("opens exercise preferences from the Today heading", async () => {
  const screen = await render(<WorkoutPlanScreen />)
  await fireEvent.press(screen.getByText("Exercise preferences"))
  expect(router.push).toHaveBeenCalledWith("/exercise-preferences")
})

test("says what changed when the plan settings change", async () => {
  const screen = await render(<WorkoutPlanScreen />)
  expect(screen.queryByText(/^Plan updated/)).toBeNull()
  await act(async () => usePlanPreferences.getState().setMinutes(30))
  expect(screen.getByText("Plan updated - 30 min")).toBeTruthy()
})

test("marks today's routine done once it is saved", async () => {
  const first = await render(<WorkoutPlanScreen />)
  expect(first.getByText("View and start ›")).toBeTruthy()
  const label: string = first.getByLabelText(/^Current routine, /).props.accessibilityLabel
  const name = label.replace(/^Current routine, /, "").replace(/ - \d+ min$/, "")
  await first.unmount()

  useWorkoutLog.setState({ finished: [{ date: dateKey(planNow()), routine: name }] })
  const screen = await render(<WorkoutPlanScreen />)
  expect(screen.getByText("DONE ✓")).toBeTruthy()
  expect(screen.queryByText("View and start ›")).toBeNull()
})
