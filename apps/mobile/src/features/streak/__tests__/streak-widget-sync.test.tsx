import { act, render } from "@testing-library/react-native"
import { Platform } from "react-native"

import { useStreak } from "../hooks/use-streak"
import { computeStreak } from "../utils/streak"
import StreakWidget from "../widget/streak-widget"
import { clearStreakWidget, StreakWidgetSync } from "../widget/streak-widget-sync"

jest.mock("../hooks/use-streak", () => ({ useStreak: jest.fn() }))
jest.mock("../widget/streak-widget", () => ({
  __esModule: true,
  default: { updateSnapshot: jest.fn(), reload: jest.fn() },
}))
jest.mock("expo-widgets", () => ({ widgetsDirectory: "file:///group/widgets" }))
jest.mock("expo-asset", () => ({
  Asset: {
    fromModule: () => ({ downloadAsync: async () => ({ localUri: "file:///cache/pet.png" }) }),
  },
}))
const mockCopy = jest.fn()
jest.mock("expo-file-system", () => ({
  File: class {
    uri: string
    exists = false
    constructor(...parts: string[]) {
      this.uri = parts.join("/")
    }
    copy(target: unknown) {
      mockCopy(target)
    }
  },
}))

const update = jest.mocked(StreakWidget.updateSnapshot)

beforeEach(() => {
  jest.clearAllMocks()
  clearStreakWidget()
  update.mockClear()
  Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
})

test("sends the streak and the shared pet picture to the widget", async () => {
  jest
    .mocked(useStreak)
    .mockReturnValue({
      ...computeStreak(["2026-12-06", "2026-12-07", "2026-12-08"], "2026-12-08"),
      loading: false,
    })
  await render(<StreakWidgetSync />)
  await act(async () => {})
  expect(mockCopy).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith({
    count: 3,
    mood: "Happy",
    line: "A few days in a row. Keep it up!",
    image: "file:///group/widgets/pet-happy.png",
  })
})

test("waits for the streak to load and skips unchanged updates", async () => {
  jest.mocked(useStreak).mockReturnValue({ ...computeStreak([], "2026-12-08"), loading: true })
  const screen = await render(<StreakWidgetSync />)
  await act(async () => {})
  expect(update).not.toHaveBeenCalled()

  jest.mocked(useStreak).mockReturnValue({ ...computeStreak([], "2026-12-08"), loading: false })
  await screen.rerender(<StreakWidgetSync />)
  await act(async () => {})
  await screen.rerender(<StreakWidgetSync />)
  await act(async () => {})
  expect(update).toHaveBeenCalledTimes(1)
})

test("signing out clears the widget", () => {
  clearStreakWidget()
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ count: 0, image: null }))
})
