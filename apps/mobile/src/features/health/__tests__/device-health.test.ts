import * as healthKit from "@kingstinct/react-native-healthkit"
import { Platform } from "react-native"
import * as healthConnect from "react-native-health-connect"

import {
  allowWorkoutSync,
  readDeviceHealth,
  shareWorkoutWithDeviceHealth,
  writeWorkoutToDeviceHealth,
} from "../api/device-health"

jest.mock("react-native-health-connect", () => ({
  initialize: jest.fn(),
  requestPermission: jest.fn(),
  getGrantedPermissions: jest.fn(),
  readRecords: jest.fn(),
  insertRecords: jest.fn(),
  ExerciseType: { STRENGTH_TRAINING: 70 },
}))

jest.mock("@kingstinct/react-native-healthkit", () => ({
  isHealthDataAvailable: jest.fn(),
  requestAuthorization: jest.fn(),
  getMostRecentQuantitySample: jest.fn(),
  saveWorkoutSample: jest.fn(),
  authorizationStatusFor: jest.fn(),
  AuthorizationStatus: { sharingDenied: 1, sharingAuthorized: 2 },
  WorkoutActivityType: { traditionalStrengthTraining: 50 },
}))

const session = {
  id: "workout-1",
  userId: "user-1",
  sessionTitle: "Strength",
  workoutSplit: "Full body",
  startedAt: "2026-11-20T10:00:00.000Z",
  completedAt: "2026-11-20T11:00:00.000Z",
  avgHeartRateBpm: null,
  maxHeartRateBpm: null,
}

const originalPlatform = Platform.OS
function platform(os: "android" | "ios") {
  Object.defineProperty(Platform, "OS", { configurable: true, value: os })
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

test("Health Connect denies access without reading or writing", async () => {
  platform("android")
  jest.mocked(healthConnect.requestPermission).mockResolvedValue([])

  await expect(readDeviceHealth("weight")).rejects.toThrow("permission was not granted")
  await expect(shareWorkoutWithDeviceHealth(session)).rejects.toThrow("permission was not granted")
  expect(healthConnect.readRecords).not.toHaveBeenCalled()
  expect(healthConnect.insertRecords).not.toHaveBeenCalled()
})

test("Health Connect reads weight and writes an idempotent workout after permission", async () => {
  platform("android")
  jest
    .mocked(healthConnect.requestPermission)
    .mockImplementation(async (permissions) => permissions)
  jest.mocked(healthConnect.readRecords).mockResolvedValue({
    records: [{ time: "2026-11-20T09:00:00.000Z", weight: { inKilograms: 72.5 } }],
  } as never)
  jest.mocked(healthConnect.insertRecords).mockResolvedValue(["health-record"])
  jest
    .mocked(healthConnect.getGrantedPermissions)
    .mockResolvedValue([{ accessType: "write", recordType: "ExerciseSession" }] as never)

  await expect(readDeviceHealth("weight")).resolves.toEqual({
    value: 72.5,
    time: new Date("2026-11-20T09:00:00.000Z"),
  })
  await shareWorkoutWithDeviceHealth(session)
  expect(healthConnect.requestPermission).toHaveBeenCalledWith([
    { accessType: "read", recordType: "Weight" },
  ])
  expect(healthConnect.requestPermission).toHaveBeenCalledWith([
    { accessType: "write", recordType: "ExerciseSession" },
    { accessType: "write", recordType: "HeartRate" },
  ])
  expect(healthConnect.insertRecords).toHaveBeenCalledWith([
    expect.objectContaining({
      recordType: "ExerciseSession",
      metadata: { clientRecordId: "voochealth:user-1:workout-1", clientRecordVersion: 1 },
    }),
  ])
})

test("Apple Health reads heart rate and shares a completed workout", async () => {
  platform("ios")
  jest.mocked(healthKit.requestAuthorization).mockResolvedValue(true)
  jest.mocked(healthKit.getMostRecentQuantitySample).mockResolvedValue({
    quantity: 82,
    startDate: new Date("2026-11-20T09:00:00.000Z"),
  } as never)
  jest.mocked(healthKit.saveWorkoutSample).mockResolvedValue({} as never)

  await expect(readDeviceHealth("heartRate")).resolves.toEqual({
    value: 82,
    time: new Date("2026-11-20T09:00:00.000Z"),
  })
  await shareWorkoutWithDeviceHealth(session)
  expect(healthKit.requestAuthorization).toHaveBeenCalledWith({
    toRead: ["HKQuantityTypeIdentifierHeartRate"],
  })
  expect(healthKit.requestAuthorization).toHaveBeenCalledWith({
    toShare: ["HKWorkoutTypeIdentifier", "HKQuantityTypeIdentifierHeartRate"],
  })
  expect(healthKit.saveWorkoutSample).toHaveBeenCalledWith(
    50,
    [],
    new Date(session.startedAt),
    new Date(session.completedAt),
    undefined,
    { HKSyncIdentifier: "voochealth:user-1:workout-1", HKSyncVersion: 1 },
  )
})

test("Apple Health does not claim a write succeeded when permission is denied", async () => {
  platform("ios")
  jest.mocked(healthKit.requestAuthorization).mockResolvedValue(true)
  jest.mocked(healthKit.saveWorkoutSample).mockRejectedValue(new Error("Authorization denied"))
  await expect(shareWorkoutWithDeviceHealth(session)).rejects.toThrow("Authorization denied")
})

describe("syncing a finished workout with the watch's heart rate", () => {
  const START = Date.parse(session.startedAt)
  const workout = {
    id: "workout-1",
    userId: "user-1",
    title: "Strength",
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    heartRate: [
      [START - 60_000, 90],
      [START + 1000, 120],
      [START + 2000, 400],
      [START + 3000, 150],
    ] as [number, number][],
  }

  beforeEach(() => {
    jest.mocked(healthKit.saveWorkoutSample).mockResolvedValue({} as never)
    jest.mocked(healthConnect.insertRecords).mockResolvedValue([])
  })

  test("Health Connect gets the workout and the readings taken during it", async () => {
    platform("android")
    jest.mocked(healthConnect.getGrantedPermissions).mockResolvedValue([
      { accessType: "write", recordType: "ExerciseSession" },
      { accessType: "write", recordType: "HeartRate" },
    ] as never)
    await writeWorkoutToDeviceHealth(workout)
    expect(healthConnect.requestPermission).not.toHaveBeenCalled()
    const records = jest.mocked(healthConnect.insertRecords).mock.calls[0]![0]
    expect(records).toHaveLength(2)
    expect(records[1]).toEqual({
      recordType: "HeartRate",
      startTime: new Date(START + 1000).toISOString(),
      endTime: new Date(START + 4000).toISOString(),
      // The reading before the workout and the one no sensor gives are left out.
      samples: [
        { time: new Date(START + 1000).toISOString(), beatsPerMinute: 120 },
        { time: new Date(START + 3000).toISOString(), beatsPerMinute: 150 },
      ],
      metadata: { clientRecordId: "voochealth:user-1:workout-1:hr:0", clientRecordVersion: 1 },
    })
  })

  test("Health Connect without heart rate access still gets the workout", async () => {
    platform("android")
    jest
      .mocked(healthConnect.getGrantedPermissions)
      .mockResolvedValue([{ accessType: "write", recordType: "ExerciseSession" }] as never)
    await writeWorkoutToDeviceHealth(workout)
    const records = jest.mocked(healthConnect.insertRecords).mock.calls[0]![0]
    expect(records.map((record) => record.recordType)).toEqual(["ExerciseSession"])
  })

  test("nothing is written, and nothing asked, once workout access is taken away", async () => {
    platform("android")
    jest.mocked(healthConnect.getGrantedPermissions).mockResolvedValue([] as never)
    await expect(writeWorkoutToDeviceHealth(workout)).rejects.toThrow("write workouts")
    expect(healthConnect.requestPermission).not.toHaveBeenCalled()
    expect(healthConnect.insertRecords).not.toHaveBeenCalled()
  })

  test("Apple Health saves the readings with the workout", async () => {
    platform("ios")
    await writeWorkoutToDeviceHealth(workout)
    expect(healthKit.requestAuthorization).not.toHaveBeenCalled()
    const [, samples] = jest.mocked(healthKit.saveWorkoutSample).mock.calls[0]!
    expect(samples).toEqual([
      expect.objectContaining({
        quantityType: "HKQuantityTypeIdentifierHeartRate",
        unit: "count/min",
        quantity: 120,
        startDate: new Date(START + 1000),
      }),
      expect.objectContaining({ quantity: 150, startDate: new Date(START + 3000) }),
    ])
  })

  test("Apple Health without heart rate access saves the workout alone", async () => {
    platform("ios")
    jest
      .mocked(healthKit.authorizationStatusFor)
      .mockImplementation((type) => (type === "HKWorkoutTypeIdentifier" ? 2 : 1) as never)
    await writeWorkoutToDeviceHealth(workout)
    expect(jest.mocked(healthKit.saveWorkoutSample).mock.calls[0]![1]).toEqual([])
  })

  test("turning sync on reports whether workouts may be written", async () => {
    platform("ios")
    jest.mocked(healthKit.authorizationStatusFor).mockReturnValue(1 as never)
    await expect(allowWorkoutSync()).resolves.toBe(false)
    platform("android")
    jest
      .mocked(healthConnect.requestPermission)
      .mockResolvedValue([{ accessType: "write", recordType: "HeartRate" }] as never)
    await expect(allowWorkoutSync()).resolves.toBe(false)
    jest
      .mocked(healthConnect.requestPermission)
      .mockResolvedValue([{ accessType: "write", recordType: "ExerciseSession" }] as never)
    await expect(allowWorkoutSync()).resolves.toBe(true)
  })
})
