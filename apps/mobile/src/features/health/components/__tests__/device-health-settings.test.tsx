import { fireEvent, render } from "@testing-library/react-native"
import { isRunningInExpoGo } from "expo"
import { Platform } from "react-native"

import { readDeviceHealth, shareWorkoutWithDeviceHealth } from "@/features/health/api/device-health"
import { DeviceHealthSettings } from "@/features/health/components/device-health-settings"
import { fetchWorkoutHistory } from "@/features/workout/api/workout-api"

jest.mock("expo", () => ({ isRunningInExpoGo: jest.fn(() => false) }))
jest.mock("@/features/health/api/device-health", () => ({
  readDeviceHealth: jest.fn(),
  shareWorkoutWithDeviceHealth: jest.fn(),
}))
jest.mock("@/features/workout/api/workout-api", () => ({ fetchWorkoutHistory: jest.fn() }))

beforeEach(() => {
  jest.mocked(isRunningInExpoGo).mockReturnValue(false)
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
