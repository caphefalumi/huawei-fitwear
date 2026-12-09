import { act, fireEvent, render } from "@testing-library/react-native"
import { isRunningInExpoGo } from "expo"
import { Platform } from "react-native"

import {
  allowMealSync,
  allowWorkoutSync,
  readDeviceHealth,
  shareWorkoutWithDeviceHealth,
} from "@/features/health/api/device-health"
import { DeviceHealthSettings } from "@/features/health/components/device-health-settings"
import { useHealthPrefs } from "@/features/health/store/health-prefs.store"
import { fetchWorkoutHistory } from "@/features/workout/api/workout-api"

jest.mock("expo", () => ({ isRunningInExpoGo: jest.fn(() => false) }))
// The mock of expo above leaves out what expo-haptics loads.
jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()) }))
jest.mock("@/features/health/api/device-health", () => ({
  allowMealSync: jest.fn(),
  allowWorkoutSync: jest.fn(),
  readDeviceHealth: jest.fn(),
  shareWorkoutWithDeviceHealth: jest.fn(),
}))
jest.mock("@/features/workout/api/workout-api", () => ({ fetchWorkoutHistory: jest.fn() }))

beforeEach(() => {
  jest.mocked(isRunningInExpoGo).mockReturnValue(false)
  useHealthPrefs.setState({ syncWorkouts: false, syncMeals: false })
})

afterEach(() => jest.clearAllMocks())

test("renders nothing on web", async () => {
  jest.replaceProperty(Platform, "OS", "web")
  const screen = await render(<DeviceHealthSettings />)
  expect(screen.toJSON()).toBeNull()
})

test("Expo Go explains that a development build is needed", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest.mocked(isRunningInExpoGo).mockReturnValue(true)
  const screen = await render(<DeviceHealthSettings />)
  expect(screen.getByText(/Apple Health needs a development build/)).toBeTruthy()
  expect(screen.queryByText("Read latest weight")).toBeNull()
})

test("reading the latest weight shows the value and time", async () => {
  jest.replaceProperty(Platform, "OS", "android")
  jest.mocked(readDeviceHealth).mockResolvedValue({
    value: 71.26,
    time: new Date("2026-11-29T08:00:00Z"),
  } as never)
  const screen = await render(<DeviceHealthSettings />)

  await fireEvent.press(screen.getByText("Read latest weight"))
  expect(await screen.findByText(/71\.3 kg/)).toBeTruthy()
  expect(readDeviceHealth).toHaveBeenCalledWith("weight")
  expect(screen.getByText("Health Connect")).toBeTruthy()
})

test("a heart-rate read with no data explains why", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest.mocked(readDeviceHealth).mockResolvedValue(null)
  const screen = await render(<DeviceHealthSettings />)

  await fireEvent.press(screen.getByText("Read latest heart rate"))
  expect(await screen.findByText(/No data available or access was not granted/)).toBeTruthy()
})

test("sharing picks the most recently completed workout across pages", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest
    .mocked(fetchWorkoutHistory)
    .mockResolvedValueOnce({
      count: 3,
      sessions: [
        { sessionTitle: "Pull", completedAt: "2026-11-20T10:00:00Z" },
        { sessionTitle: "Draft", completedAt: "" },
      ],
    } as never)
    .mockResolvedValueOnce({
      count: 3,
      sessions: [{ sessionTitle: "Legs", completedAt: "2026-11-27T10:00:00Z" }],
    } as never)
  const screen = await render(<DeviceHealthSettings />)

  await fireEvent.press(screen.getByText("Share latest completed workout"))
  expect(await screen.findByText("Shared Legs with Apple Health.")).toBeTruthy()
  expect(shareWorkoutWithDeviceHealth).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTitle: "Legs" }),
  )
})

test("with no completed workout nothing is shared", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest.mocked(fetchWorkoutHistory).mockResolvedValueOnce({ count: 0, sessions: [] } as never)
  const screen = await render(<DeviceHealthSettings />)

  await fireEvent.press(screen.getByText("Share latest completed workout"))
  expect(await screen.findByText("No completed workout to share.")).toBeTruthy()
  expect(shareWorkoutWithDeviceHealth).not.toHaveBeenCalled()
})

test("sync turns on only once the health app allows writing workouts", async () => {
  jest.replaceProperty(Platform, "OS", "android")
  jest.mocked(allowWorkoutSync).mockResolvedValueOnce(false)
  const screen = await render(<DeviceHealthSettings />)
  const toggle = screen.getByLabelText("Sync workouts to Health Connect")
  await act(async () => fireEvent(toggle, "valueChange", true))
  expect(useHealthPrefs.getState().syncWorkouts).toBe(false)
  expect(screen.getByText(/did not allow VoocHealth to save workouts/)).toBeTruthy()

  jest.mocked(allowWorkoutSync).mockResolvedValueOnce(true)
  await act(async () => fireEvent(toggle, "valueChange", true))
  expect(useHealthPrefs.getState().syncWorkouts).toBe(true)
  expect(screen.getByText("Finished workouts will be saved to Health Connect.")).toBeTruthy()

  await act(async () => fireEvent(toggle, "valueChange", false))
  expect(useHealthPrefs.getState().syncWorkouts).toBe(false)
})

test("meal sync turns on only once the health app allows writing nutrition", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest.mocked(allowMealSync).mockResolvedValueOnce(false)
  const screen = await render(<DeviceHealthSettings />)
  const toggle = screen.getByLabelText("Sync meals to Apple Health")
  await act(async () => fireEvent(toggle, "valueChange", true))
  expect(useHealthPrefs.getState().syncMeals).toBe(false)
  expect(screen.getByText(/did not allow VoocHealth to save nutrition/)).toBeTruthy()

  jest.mocked(allowMealSync).mockResolvedValueOnce(true)
  await act(async () => fireEvent(toggle, "valueChange", true))
  expect(useHealthPrefs.getState().syncMeals).toBe(true)
  expect(screen.getByText("Meals will be saved to Apple Health.")).toBeTruthy()

  await act(async () => fireEvent(toggle, "valueChange", false))
  expect(useHealthPrefs.getState().syncMeals).toBe(false)
})
