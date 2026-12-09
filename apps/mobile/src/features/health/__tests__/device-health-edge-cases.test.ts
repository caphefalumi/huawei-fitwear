import * as healthKit from "@kingstinct/react-native-healthkit"
import { Platform } from "react-native"
import * as healthConnect from "react-native-health-connect"

import {
  connectDeviceHealth,
  isDeviceHealthAvailable,
  readDeviceHealth,
  readStepsToday,
  shareWorkoutWithDeviceHealth,
} from "../api/device-health"

jest.mock("react-native-health-connect", () => ({
  initialize: jest.fn(),
  requestPermission: jest.fn(),
  readRecords: jest.fn(),
  getGrantedPermissions: jest.fn(),
  aggregateRecord: jest.fn(),
  insertRecords: jest.fn(),
  getSdkStatus: jest.fn(),
  SdkAvailabilityStatus: { SDK_AVAILABLE: 3, SDK_UNAVAILABLE: 1 },
  ExerciseType: { STRENGTH_TRAINING: 70 },
}))

jest.mock("@kingstinct/react-native-healthkit", () => ({
  isHealthDataAvailable: jest.fn(),
  requestAuthorization: jest.fn(),
  getMostRecentQuantitySample: jest.fn(),
  queryStatisticsForQuantity: jest.fn(),
  saveWorkoutSample: jest.fn(),
  authorizationStatusFor: jest.fn(),
  AuthorizationStatus: { sharingDenied: 1, sharingAuthorized: 2 },
  WorkoutActivityType: { traditionalStrengthTraining: 50 },
}))

const originalPlatform = Platform.OS

function platform(os: string) {
  Object.defineProperty(Platform, "OS", { configurable: true, value: os })
}

const session = {
  id: "workout-2",
  userId: "user-1",
  sessionTitle: "Legs",
  workoutSplit: "Lower",
  startedAt: "2026-11-25T10:00:00.000Z",
  completedAt: "2026-11-25T11:00:00.000Z",
  avgHeartRateBpm: null,
  maxHeartRateBpm: null,
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(healthConnect.initialize).mockResolvedValue(true)
  jest.mocked(healthKit.isHealthDataAvailable).mockReturnValue(true)
  jest.mocked(healthKit.authorizationStatusFor).mockReturnValue(2 as never)
})

afterAll(() => {
  Object.defineProperty(Platform, "OS", { configurable: true, value: originalPlatform })
})

test("Health Connect heart rate reads the most recent sample across the returned records", async () => {
  platform("android")
  jest
    .mocked(healthConnect.requestPermission)
    .mockResolvedValue([{ accessType: "read", recordType: "HeartRate" }] as never)
  jest.mocked(healthConnect.readRecords).mockResolvedValue({
    records: [
      {
        samples: [
          { beatsPerMinute: 88, time: "2026-11-27T07:00:00.000Z" },
          { beatsPerMinute: 102, time: "2026-11-27T09:30:00.000Z" },
          { beatsPerMinute: 95, time: "2026-11-27T08:00:00.000Z" },
        ],
      },
    ],
  } as never)

  await expect(readDeviceHealth("heartRate")).resolves.toEqual({
    value: 102,
    time: new Date("2026-11-27T09:30:00.000Z"),
  })
  expect(healthConnect.readRecords).toHaveBeenCalledWith(
    "HeartRate",
    expect.objectContaining({ pageSize: 1, ascendingOrder: false }),
  )
})

test("Health Connect returns null when there are no weight records", async () => {
  platform("android")
  jest
    .mocked(healthConnect.requestPermission)
    .mockResolvedValue([{ accessType: "read", recordType: "Weight" }] as never)
  jest.mocked(healthConnect.readRecords).mockResolvedValue({ records: [] } as never)

  await expect(readDeviceHealth("weight")).resolves.toBeNull()
})

test("Health Connect cannot start means the reading fails with a clear message", async () => {
  platform("android")
  jest.mocked(healthConnect.initialize).mockRejectedValue(new Error("no provider"))

  await expect(readDeviceHealth("weight")).rejects.toThrow("Health Connect is unavailable")
})

test("Apple Health weight reads the latest body mass in kilograms", async () => {
  platform("ios")
  const startDate = new Date("2026-11-26T06:45:00.000Z")
  jest.mocked(healthKit.getMostRecentQuantitySample).mockResolvedValue({
    quantity: 70.9,
    startDate,
  } as never)

  await expect(readDeviceHealth("weight")).resolves.toEqual({ value: 70.9, time: startDate })
  expect(healthKit.requestAuthorization).toHaveBeenCalledWith({
    toRead: ["HKQuantityTypeIdentifierBodyMass"],
  })
  expect(healthKit.getMostRecentQuantitySample).toHaveBeenCalledWith(
    "HKQuantityTypeIdentifierBodyMass",
    "kg",
  )
})

test("Apple Health returns null when no sample exists", async () => {
  platform("ios")
  jest.mocked(healthKit.getMostRecentQuantitySample).mockResolvedValue(null as never)

  await expect(readDeviceHealth("heartRate")).resolves.toBeNull()
})

test("Apple Health on a device without HealthKit is reported as unavailable", async () => {
  platform("ios")
  jest.mocked(healthKit.isHealthDataAvailable).mockReturnValue(false)

  await expect(readDeviceHealth("weight")).rejects.toThrow("Apple Health is unavailable")
})

test("reading on web is rejected as an unsupported platform", async () => {
  platform("web")
  await expect(readDeviceHealth("weight")).rejects.toThrow("only available on supported")
})

test("availability follows the Health Connect SDK status on Android", async () => {
  platform("android")
  jest.mocked(healthConnect.getSdkStatus).mockResolvedValueOnce(3)
  await expect(isDeviceHealthAvailable()).resolves.toBe(true)

  jest.mocked(healthConnect.getSdkStatus).mockResolvedValueOnce(1)
  await expect(isDeviceHealthAvailable()).resolves.toBe(false)
})

test("availability follows HealthKit on iOS and is false on web", async () => {
  platform("ios")
  jest.mocked(healthKit.isHealthDataAvailable).mockReturnValueOnce(false)
  await expect(isDeviceHealthAvailable()).resolves.toBe(false)

  platform("web")
  await expect(isDeviceHealthAvailable()).resolves.toBe(false)
})

test("connecting on Android asks for weight, heart rate, steps and workout write access", async () => {
  platform("android")
  jest
    .mocked(healthConnect.requestPermission)
    .mockResolvedValue([{ accessType: "read", recordType: "Weight" }] as never)

  await expect(connectDeviceHealth()).resolves.toBeUndefined()
  expect(healthConnect.requestPermission).toHaveBeenCalledWith([
    { accessType: "read", recordType: "Weight" },
    { accessType: "read", recordType: "HeartRate" },
    { accessType: "read", recordType: "Steps" },
    { accessType: "write", recordType: "ExerciseSession" },
  ])
})

test("connecting with no Health Connect grants reports denial", async () => {
  platform("android")
  jest.mocked(healthConnect.requestPermission).mockResolvedValue([] as never)

  await expect(connectDeviceHealth()).rejects.toThrow("Health Connect permission was not granted.")
})

test("connecting on iOS requests body mass, heart rate, steps and workout sharing", async () => {
  platform("ios")
  await connectDeviceHealth()
  expect(healthKit.requestAuthorization).toHaveBeenCalledWith({
    toRead: [
      "HKQuantityTypeIdentifierBodyMass",
      "HKQuantityTypeIdentifierHeartRate",
      "HKQuantityTypeIdentifierStepCount",
    ],
    toShare: ["HKWorkoutTypeIdentifier"],
  })
})

test("a workout with no completion time cannot be shared", async () => {
  platform("ios")
  await expect(
    shareWorkoutWithDeviceHealth({ ...session, completedAt: null } as never),
  ).rejects.toThrow("Only completed workouts with valid start and end times")
  expect(healthKit.saveWorkoutSample).not.toHaveBeenCalled()
})

test("a workout that ends before it starts cannot be shared", async () => {
  platform("android")
  await expect(
    shareWorkoutWithDeviceHealth({
      ...session,
      startedAt: "2026-11-25T12:00:00.000Z",
      completedAt: "2026-11-25T11:00:00.000Z",
    } as never),
  ).rejects.toThrow("Only completed workouts with valid start and end times")
  expect(healthConnect.insertRecords).not.toHaveBeenCalled()
})

test("sharing on iOS saves a traditional strength workout with the sync identifier", async () => {
  platform("ios")
  await shareWorkoutWithDeviceHealth(session as never)

  expect(healthKit.saveWorkoutSample).toHaveBeenCalledWith(
    50,
    [],
    new Date(session.startedAt),
    new Date(session.completedAt),
    undefined,
    { HKSyncIdentifier: "voochealth:user-1:workout-2", HKSyncVersion: 1 },
  )
})

test("sharing on web is rejected", async () => {
  platform("web")
  await expect(shareWorkoutWithDeviceHealth(session as never)).rejects.toThrow(
    "Sharing workouts requires a supported Android or iOS device.",
  )
})

test("steps are not read, and access is not asked for, until Steps is granted", async () => {
  platform("android")
  jest.mocked(healthConnect.getGrantedPermissions).mockResolvedValue([] as never)
  await expect(readStepsToday()).resolves.toBeNull()
  expect(healthConnect.requestPermission).not.toHaveBeenCalled()
  expect(healthConnect.aggregateRecord).not.toHaveBeenCalled()
})

test("today's steps come from Health Connect once granted", async () => {
  platform("android")
  jest
    .mocked(healthConnect.getGrantedPermissions)
    .mockResolvedValue([{ accessType: "read", recordType: "Steps" }] as never)
  jest.mocked(healthConnect.aggregateRecord).mockResolvedValue({ COUNT_TOTAL: 8123 } as never)
  await expect(readStepsToday()).resolves.toBe(8123)
})

test("today's steps come from HealthKit on iOS", async () => {
  platform("ios")
  jest
    .mocked(healthKit.queryStatisticsForQuantity)
    .mockResolvedValue({ sumQuantity: { quantity: 4200, unit: "count" }, sources: [] } as never)
  await expect(readStepsToday()).resolves.toBe(4200)
})
