import { fireEvent, render } from "@testing-library/react-native"
import { router } from "expo-router"

import { StreakChip } from "../components/streak-chip"
import { useStreak } from "../hooks/use-streak"
import { computeStreak } from "../utils/streak"

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
jest.mock("../hooks/use-streak", () => ({ useStreak: jest.fn() }))

const streak = (days: string[], loading = false, unavailable = false) => ({
  ...computeStreak(days, "2026-12-08"),
  days: new Set(days),
  today: "2026-12-08",
  loading,
  unavailable,
  refresh: jest.fn(),
})

beforeEach(() => jest.clearAllMocks())

test("shows a placeholder, not a broken streak, while history loads", async () => {
  jest.mocked(useStreak).mockReturnValue(streak([], true))
  const screen = await render(<StreakChip />)
  expect(screen.getByText("–")).toBeTruthy()
  expect(screen.getByLabelText("Streak, loading")).toBeTruthy()
})

test("shows a placeholder, not a zero streak, when history could not load", async () => {
  jest.mocked(useStreak).mockReturnValue(streak([], false, true))
  const screen = await render(<StreakChip />)
  expect(screen.getByText("–")).toBeTruthy()
  expect(screen.getByLabelText("Streak, not loaded")).toBeTruthy()
})

test("shows the count, warns when at risk, and opens the streak", async () => {
  jest.mocked(useStreak).mockReturnValue(streak(["2026-12-06", "2026-12-07"]))
  const screen = await render(<StreakChip />)
  expect(screen.getByText("2")).toBeTruthy()
  const chip = screen.getByLabelText("Streak 2 days, Ready, log something today to keep it")
  fireEvent.press(chip)
  expect(router.push).toHaveBeenCalledWith("/streak")
})
