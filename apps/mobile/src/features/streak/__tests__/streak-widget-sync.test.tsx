import { act, render } from "@testing-library/react-native"
import { Platform } from "react-native"

import { useStreak } from "../hooks/use-streak"
import { computeStreak } from "../utils/streak"
import StreakWidget from "../widget/streak-widget"
import { clearStreakWidget, StreakWidgetSync } from "../widget/streak-widget-sync"

jest.mock("../hooks/use-streak", () => ({ useStreak: jest.fn() }))
jest.mock("../widget/streak-widget", () => ({
  __esModule: true,
  default: { updateSnapshot: jest.fn(), updateTimeline: jest.fn(), reload: jest.fn() },
}))
jest.mock("expo-widgets", () => ({ widgetsDirectory: "file:///group/widgets" }))
jest.mock("expo-linking", () => ({ createURL: (path: string) => `mobile://${path.slice(1)}` }))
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
const timeline = jest.mocked(StreakWidget.updateTimeline)
const state = (days: string[], loading = false, unavailable = false) => ({
  ...computeStreak(days, "2026-12-08"),
  days: new Set(days),
  today: "2026-12-08",
  loading,
  unavailable,
  refresh: jest.fn(),
})
const midnight = (day: number) => new Date(2026, 11, day).getTime()

beforeEach(() => {
  jest.clearAllMocks()
  mockDownload = async () => downloaded
  clearStreakWidget()
  update.mockClear()
  timeline.mockClear()
  Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
})

test("sends the week ahead, with each pet picture copied once, for Android to pick by the clock", async () => {
  jest.mocked(useStreak).mockReturnValue(state(["2026-12-06", "2026-12-07", "2026-12-08"]))
  await render(<StreakWidgetSync />)
  await act(async () => {})
  const props = update.mock.calls[0]![0]
  expect(props.url).toBe("mobile://streak")
  expect(props.entries[0]).toEqual({
    from: midnight(8),
    count: 3,
    status: "done",
    headline: "Done today",
    line: "A few days in a row. Keep it up!",
    mood: "Happy",
    image: "file:///group/widgets/pet-happy-baby.png",
  })
  expect(props.entries[1]).toMatchObject({ from: midnight(9), status: "keep", count: 3 })
  expect(props.entries.at(-1)).toMatchObject({ status: "start", mood: "Don't leave me alone" })
  // Happy, waiting, annoyed, fuming and lonely: one copy each, however many entries share it.
  expect(mockCopy).toHaveBeenCalledTimes(5)
  expect(timeline).not.toHaveBeenCalled()
})

test("on iPhone each entry becomes a WidgetKit timeline entry at its time", async () => {
  Object.defineProperty(Platform, "OS", { configurable: true, value: "ios" })
  jest.mocked(useStreak).mockReturnValue(state(["2026-12-07", "2026-12-08"]))
  await render(<StreakWidgetSync />)
  await act(async () => {})
  expect(update).not.toHaveBeenCalled()
  const entries = timeline.mock.calls[0]![0]
  expect(entries[0]!.date).toEqual(new Date(midnight(8)))
  expect(entries[0]!.props.entries).toEqual([expect.objectContaining({ status: "done", count: 2 })])
  expect(entries[2]).toMatchObject({
    date: new Date(2026, 11, 9, 18),
    props: {
      entries: [expect.objectContaining({ status: "urgent", headline: "Ends at midnight" })],
    },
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
  expect(update).toHaveBeenCalledWith({
    url: "mobile://streak",
    entries: [],
    message: "Sign in to see your streak.",
  })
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
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ entries: [] }))
})
