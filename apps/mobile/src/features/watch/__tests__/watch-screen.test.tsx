import { act, fireEvent, render, screen } from "@testing-library/react-native"
import { Linking } from "react-native"

import { useHealthPrefs } from "@/features/health/store/health-prefs.store"

import { usePairing } from "../pairing.store"
import { WatchScreen } from "../screens/watch-screen"
import { useWatchStore } from "../store"

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}))
jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(async () => {}),
  selectionAsync: jest.fn(async () => {}),
  NotificationFeedbackType: { Success: "success" },
}))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock("expo-router", () => ({ router: { back: jest.fn() } }))
jest.mock("@/features/auth", () => ({
  useAuth: () => ({ user: { id: "u1", birthDate: "1996-01-01" } }),
}))

beforeEach(() => {
  useHealthPrefs.setState({ heartRateAlerts: true, heartRateLimit: null })
  usePairing.setState({ enabled: false, name: "" })
  useWatchStore.setState({ status: "off", error: null })
})

test("goes from setup to searching to the connected watch's name", async () => {
  await render(<WatchScreen />)
  expect(screen.getByText("Connect watch")).toBeTruthy()
  expect(screen.getByText("Open VoocHealth on your watch")).toBeTruthy()

  await act(() => {
    usePairing.setState({ enabled: true })
    useWatchStore.setState({ status: "searching" })
  })
  expect(screen.getByText("Stop searching")).toBeTruthy()

  await act(() => {
    usePairing.setState({ name: "HUAWEI WATCH 5" })
    useWatchStore.setState({ status: "connected" })
  })
  expect(screen.getByText("HUAWEI WATCH 5")).toBeTruthy()
  expect(screen.getByText("Forget watch")).toBeTruthy()
  expect(screen.queryByText("Open VoocHealth on your watch")).toBeNull()
})

test("offers the settings app when Bluetooth permission is refused", async () => {
  usePairing.setState({ enabled: true })
  useWatchStore.setState({ status: "searching", error: "Bluetooth permissions denied." })
  const open = jest.spyOn(Linking, "openSettings").mockResolvedValue()

  await render(<WatchScreen />)

  expect(screen.getByText("Open settings")).toBeTruthy()
  expect(open).not.toHaveBeenCalled()
})

test("the heart rate warning starts at the wearer's estimated maximum and can be changed", async () => {
  jest.useFakeTimers({ now: new Date(2026, 5, 15) })
  await render(<WatchScreen />)
  // 208 - 0.7 x 30
  expect(screen.getByText("187 bpm")).toBeTruthy()
  expect(screen.getByText("Your estimated maximum at 30, from your birth date.")).toBeTruthy()

  await fireEvent.press(screen.getByLabelText("Lower the limit"))
  expect(useHealthPrefs.getState().heartRateLimit).toBe(182)
  expect(screen.getByText("182 bpm")).toBeTruthy()

  await fireEvent.press(screen.getByText("Use the limit for my age"))
  expect(useHealthPrefs.getState().heartRateLimit).toBeNull()

  await fireEvent(screen.getByLabelText("High heart rate warning"), "valueChange", false)
  expect(useHealthPrefs.getState().heartRateAlerts).toBe(false)
  expect(screen.queryByText("187 bpm")).toBeNull()
  jest.useRealTimers()
})
