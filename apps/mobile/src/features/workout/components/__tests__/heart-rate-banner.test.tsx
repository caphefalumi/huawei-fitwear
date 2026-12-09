import { render } from "@testing-library/react-native"
import * as Haptics from "expo-haptics"
import * as Notifications from "expo-notifications"
import { AppState } from "react-native"

import { resetWatchSession, useWatchStore } from "@/features/watch/store"

import { HeartRateBanner } from "../heart-rate-banner"

jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(() => Promise.resolve()),
  NotificationFeedbackType: { Warning: "warning" },
}))
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve()),
  scheduleNotificationAsync: jest.fn(() => Promise.resolve("id")),
  AndroidImportance: { HIGH: 4 },
}))

const NOW = 1764320000000
let at = NOW
// Each reading a second after the last, as the watch takes them.
const send = (bpm: number, high: boolean, id = "one") =>
  useWatchStore
    .getState()
    .receiveHeartRate({ id, bpm: [bpm], at: [(at += 1000)], high, limit: 180 })

const appState = (state: string) =>
  Object.defineProperty(AppState, "currentState", { configurable: true, value: state })

beforeEach(() => {
  jest.clearAllMocks()
  appState("active")
  jest.spyOn(Date, "now").mockReturnValue(NOW)
  resetWatchSession()
})

afterEach(() => jest.restoreAllMocks())

test("shows nothing until this workout's heart rate arrives", async () => {
  const screen = await render(<HeartRateBanner sessionId="one" now={NOW} />)
  expect(screen.toJSON()).toBeNull()
  send(130, false, "other")
  await screen.rerender(<HeartRateBanner sessionId="one" now={NOW} />)
  expect(screen.toJSON()).toBeNull()
})

test("shows the heart rate, then warns once when the watch says it is high", async () => {
  send(150, false)
  const screen = await render(<HeartRateBanner sessionId="one" now={NOW} />)
  expect(screen.getByLabelText("Heart rate 150 beats per minute")).toBeTruthy()

  send(186, true)
  await screen.rerender(<HeartRateBanner sessionId="one" now={NOW + 1000} />)
  expect(screen.getByRole("alert", { name: /Heart rate high, 186 beats per minute/ })).toBeTruthy()
  expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1)
  // In view, the banner is enough: no notification.
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled()

  send(188, true)
  await screen.rerender(<HeartRateBanner sessionId="one" now={NOW + 2000} />)
  expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1)
})

test("notifies when the app is in the background", async () => {
  appState("background")
  send(150, false)
  const screen = await render(<HeartRateBanner sessionId="one" now={NOW} />)
  send(190, true)
  await screen.rerender(<HeartRateBanner sessionId="one" now={NOW} />)
  await new Promise((resolve) => setImmediate(resolve))
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      content: expect.objectContaining({ title: "Heart rate high" }),
    }),
  )
})

test("hides an old reading once the watch goes quiet", async () => {
  send(150, false)
  const screen = await render(<HeartRateBanner sessionId="one" now={NOW + 30_000} />)
  expect(screen.toJSON()).toBeNull()
})
