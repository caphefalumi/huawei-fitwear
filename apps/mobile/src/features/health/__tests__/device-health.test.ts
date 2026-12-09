import * as healthKit from "@kingstinct/react-native-healthkit"
import { Platform } from "react-native"
import * as healthConnect from "react-native-health-connect"

import {
  allowMealSync,
  allowWorkoutSync,
  deleteMealFromDeviceHealth,
  readDeviceHealth,
  shareWorkoutWithDeviceHealth,
  writeMealToDeviceHealth,
  writeWorkoutToDeviceHealth,
} from "../api/device-health"

jest.mock("react-native-health-connect", () => ({
  initialize: jest.fn(),
  requestPermission: jest.fn(),
  getGrantedPermissions: jest.fn(),
  readRecords: jest.fn(),
  insertRecords: jest.fn(),
  deleteRecordsByUuids: jest.fn(),
  ExerciseType: { STRENGTH_TRAINING: 70 },
  MealType: { BREAKFAST: 1, LUNCH: 2, DINNER: 3, SNACK: 4 },
}))

jest.mock("@kingstinct/react-native-healthkit", () => ({
  isHealthDataAvailable: jest.fn(),
  requestAuthorization: jest.fn(),
  getMostRecentQuantitySample: jest.fn(),
  saveWorkoutSample: jest.fn(),
  saveQuantitySample: jest.fn(),
  deleteObjects: jest.fn(),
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
    { accessType: "write", recordType: "ActiveCaloriesBurned" },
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
    toShare: [
      "HKWorkoutTypeIdentifier",
      "HKQuantityTypeIdentifierHeartRate",
      "HKQuantityTypeIdentifierActiveEnergyBurned",
    ],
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

describe("energy burned in a synced workout", () => {
  const base = {
    id: "workout-1",
    userId: "user-1",
    title: "Strength",
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    activeKcal: 312,
  }

  beforeEach(() => {
    jest.mocked(healthKit.saveWorkoutSample).mockResolvedValue({} as never)
    jest.mocked(healthConnect.insertRecords).mockResolvedValue([])
  })

  test("Health Connect gets the energy as a record of its own", async () => {
    platform("android")
    jest.mocked(healthConnect.getGrantedPermissions).mockResolvedValue([
      { accessType: "write", recordType: "ExerciseSession" },
      { accessType: "write", recordType: "ActiveCaloriesBurned" },
    ] as never)
    await writeWorkoutToDeviceHealth(base)
    const records = jest.mocked(healthConnect.insertRecords).mock.calls[0]![0]
    expect(records[1]).toEqual({
      recordType: "ActiveCaloriesBurned",
      startTime: session.startedAt,
      endTime: session.completedAt,
      energy: { value: 312, unit: "kilocalories" },
      metadata: { clientRecordId: "voochealth:user-1:workout-1:energy", clientRecordVersion: 1 },
    })
  })

  test("Health Connect leaves the energy out without access, or without a usable value", async () => {
    platform("android")
    jest
      .mocked(healthConnect.getGrantedPermissions)
      .mockResolvedValue([{ accessType: "write", recordType: "ExerciseSession" }] as never)
    await writeWorkoutToDeviceHealth(base)
    jest.mocked(healthConnect.getGrantedPermissions).mockResolvedValue([
      { accessType: "write", recordType: "ExerciseSession" },
      { accessType: "write", recordType: "ActiveCaloriesBurned" },
    ] as never)
    await writeWorkoutToDeviceHealth({ ...base, activeKcal: null })
    await writeWorkoutToDeviceHealth({ ...base, activeKcal: 0 })
    for (const [records] of jest.mocked(healthConnect.insertRecords).mock.calls)
      expect(records.map((record) => record.recordType)).toEqual(["ExerciseSession"])
  })

  test("Apple Health totals the energy on the workout when sharing it is allowed", async () => {
    platform("ios")
    await writeWorkoutToDeviceHealth(base)
    expect(jest.mocked(healthKit.saveWorkoutSample).mock.calls[0]![4]).toEqual({
      energyBurned: 312,
    })
    jest.mocked(healthKit.authorizationStatusFor).mockReturnValue(1 as never)
    await writeWorkoutToDeviceHealth(base)
    expect(jest.mocked(healthKit.saveWorkoutSample).mock.calls[1]![4]).toBeUndefined()
  })
})

describe("syncing a logged meal", () => {
  const meal = {
    id: "meal-1",
    userId: "user-1",
    name: "Chicken rice",
    mealType: "lunch" as const,
    loggedAt: "2026-11-20T12:30:00.000Z",
    kcal: 640,
    proteinG: 42.5,
    carbsG: 70,
    fatG: 18,
  }

  test("Health Connect asks to write nutrition", async () => {
    platform("android")
    jest
      .mocked(healthConnect.requestPermission)
      .mockResolvedValue([{ accessType: "write", recordType: "Nutrition" }] as never)
    expect(await allowMealSync()).toBe(true)
    expect(healthConnect.requestPermission).toHaveBeenCalledWith([
      { accessType: "write", recordType: "Nutrition" },
    ])
    jest.mocked(healthConnect.requestPermission).mockResolvedValue([])
    expect(await allowMealSync()).toBe(false)
  })

  test("Apple Health asks to share the four nutrients, and needs all of them", async () => {
    platform("ios")
    jest.mocked(healthKit.requestAuthorization).mockResolvedValue(true)
    expect(await allowMealSync()).toBe(true)
    expect(healthKit.requestAuthorization).toHaveBeenCalledWith({
      toShare: [
        "HKQuantityTypeIdentifierDietaryEnergyConsumed",
        "HKQuantityTypeIdentifierDietaryProtein",
        "HKQuantityTypeIdentifierDietaryCarbohydrates",
        "HKQuantityTypeIdentifierDietaryFatTotal",
      ],
    })
    jest
      .mocked(healthKit.authorizationStatusFor)
      .mockImplementation((type) => (String(type).endsWith("FatTotal") ? 1 : 2) as never)
    expect(await allowMealSync()).toBe(false)
  })

  test("Health Connect gets one nutrition record that a later write replaces", async () => {
    platform("android")
    jest
      .mocked(healthConnect.getGrantedPermissions)
      .mockResolvedValue([{ accessType: "write", recordType: "Nutrition" }] as never)
    jest.mocked(healthConnect.insertRecords).mockResolvedValue([])
    await writeMealToDeviceHealth(meal)
    expect(healthConnect.requestPermission).not.toHaveBeenCalled()
    const record = jest.mocked(healthConnect.insertRecords).mock.calls[0]![0][0] as unknown as {
      metadata: { clientRecordVersion: number }
    }
    const at = Date.parse(meal.loggedAt)
    expect(record).toMatchObject({
      recordType: "Nutrition",
      name: "Chicken rice",
      mealType: 2,
      startTime: new Date(at - 1000).toISOString(),
      endTime: meal.loggedAt,
      energy: { value: 640, unit: "kilocalories" },
      protein: { value: 42.5, unit: "grams" },
      totalCarbohydrate: { value: 70, unit: "grams" },
      totalFat: { value: 18, unit: "grams" },
      metadata: { clientRecordId: "voochealth:user-1:meal:meal-1" },
    })
    // The version only goes up, so a later edit wins over this write.
    expect(record.metadata.clientRecordVersion).toBeGreaterThan(1_700_000_000_000)
  })

  test("Health Connect refuses, and asks nothing, once nutrition access is taken away", async () => {
    platform("android")
    jest.mocked(healthConnect.getGrantedPermissions).mockResolvedValue([] as never)
    await expect(writeMealToDeviceHealth(meal)).rejects.toThrow("write nutrition")
    expect(healthConnect.requestPermission).not.toHaveBeenCalled()
    expect(healthConnect.insertRecords).not.toHaveBeenCalled()
  })

  test("Apple Health gets a sample for each nutrient, each with its own sync identifier", async () => {
    platform("ios")
    jest.mocked(healthKit.saveQuantitySample).mockResolvedValue(undefined as never)
    await writeMealToDeviceHealth(meal)
    expect(healthKit.requestAuthorization).not.toHaveBeenCalled()
    const at = new Date(meal.loggedAt)
    const calls = jest.mocked(healthKit.saveQuantitySample).mock.calls
    expect(calls.map(([type, unit, value]) => [type, unit, value])).toEqual([
      ["HKQuantityTypeIdentifierDietaryEnergyConsumed", "kcal", 640],
      ["HKQuantityTypeIdentifierDietaryProtein", "g", 42.5],
      ["HKQuantityTypeIdentifierDietaryCarbohydrates", "g", 70],
      ["HKQuantityTypeIdentifierDietaryFatTotal", "g", 18],
    ])
    expect(calls[1]![3]).toEqual(at)
    expect(calls[1]![5]).toMatchObject({
      HKSyncIdentifier: "voochealth:user-1:meal:meal-1:proteinG",
      HKFoodType: "Chicken rice",
    })
  })

  test("a meal with no valid time is refused", async () => {
    platform("android")
    await expect(writeMealToDeviceHealth({ ...meal, loggedAt: "soon" })).rejects.toThrow("time")
  })

  test("deleting takes the meal out of Health Connect by its record id", async () => {
    platform("android")
    jest.mocked(healthConnect.deleteRecordsByUuids).mockResolvedValue(undefined)
    await deleteMealFromDeviceHealth("user-1", "meal-1")
    expect(healthConnect.deleteRecordsByUuids).toHaveBeenCalledWith(
      "Nutrition",
      [],
      ["voochealth:user-1:meal:meal-1"],
    )
  })

  test("deleting takes each nutrient out of Apple Health by its sync identifier", async () => {
    platform("ios")
    jest.mocked(healthKit.deleteObjects).mockResolvedValue(1)
    await deleteMealFromDeviceHealth("user-1", "meal-1")
    const calls = jest.mocked(healthKit.deleteObjects).mock.calls
    expect(calls).toHaveLength(4)
    expect(calls[2]).toEqual([
      "HKQuantityTypeIdentifierDietaryCarbohydrates",
      {
        metadata: {
          withMetadataKey: "HKSyncIdentifier",
          operatorType: 4,
          value: "voochealth:user-1:meal:meal-1:carbsG",
        },
      },
    ])
  })
})
