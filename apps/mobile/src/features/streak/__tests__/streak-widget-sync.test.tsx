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
const downloaded = { localUri: "file:///cache/pet.png" }
let mockDownload: () => Promise<typeof downloaded> = async () => downloaded
jest.mock("expo-asset", () => ({
  Asset: { fromModule: () => ({ downloadAsync: () => mockDownload() }) },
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
const state = (days: string[], loading = false, unavailable = false) => ({
  ...computeStreak(days, "2026-12-08"),
  loading,
  unavailable,
  refresh: jest.fn(),
})

beforeEach(() => {
  jest.clearAllMocks()
  mockDownload = async () => downloaded
  clearStreakWidget()
  update.mockClear()
  Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
})

test("sends the streak and the shared pet picture to the widget", async () => {
  jest.mocked(useStreak).mockReturnValue(state(["2026-12-06", "2026-12-07", "2026-12-08"]))
  await render(<StreakWidgetSync />)
  await act(async () => {})
  expect(mockCopy).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith({
    count: 3,
    mood: "Happy",
    line: "A few days in a row. Keep it up!",
    image: "file:///group/widgets/pet-happy-baby.png",
  })
})

test("waits for the streak to load and skips unchanged updates", async () => {
  jest.mocked(useStreak).mockReturnValue(state([], true))
  const screen = await render(<StreakWidgetSync />)
  await act(async () => {})
  expect(update).not.toHaveBeenCalled()

  jest.mocked(useStreak).mockReturnValue(state([]))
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

test("leaves the widget alone when history could not load", async () => {
  jest.mocked(useStreak).mockReturnValue(state([], false, true))
  await render(<StreakWidgetSync />)
  await act(async () => {})
  expect(update).not.toHaveBeenCalled()
})

test("an image copy that finishes after sign-out never writes the old streak", async () => {
  let release = () => {}
  mockDownload = () => new Promise((resolve) => (release = () => resolve(downloaded)))
  jest.mocked(useStreak).mockReturnValue(state(["2026-12-07", "2026-12-08"]))
  await render(<StreakWidgetSync />)
  // Sign-out lands while the pet picture is still being copied.
  clearStreakWidget()
  release()
  await act(async () => {})
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ count: 0, image: null }))
})
