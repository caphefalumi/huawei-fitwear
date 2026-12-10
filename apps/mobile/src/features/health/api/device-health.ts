import type * as HealthKit from "@kingstinct/react-native-healthkit"
import { Linking, Platform } from "react-native"
import type * as HealthConnect from "react-native-health-connect"

import type { WorkoutSession } from "@/features/workout/hooks/workout-hooks"

import type { HeartRateSample } from "../utils/heart-rate"

type Metric = "weight" | "heartRate"
export type HealthMeasurement = { value: number; time: Date }

async function androidHealth() {
  // Health Connect is Android-only; loading it on iOS or web would access a missing native module.
  const health: typeof HealthConnect = require("react-native-health-connect")
  if (!(await health.initialize().catch(() => false)))
    throw new Error(
      "Health Connect is unavailable. Install or update Health Connect and try again.",
    )
  return health
}

async function appleHealth() {
  // HealthKit is iOS-only; loading it on Android or web would access a missing native module.
  const health: typeof HealthKit = require("@kingstinct/react-native-healthkit")
  if (!health.isHealthDataAvailable())
    throw new Error("Apple Health is unavailable on this device.")
  return health
}

export async function readDeviceHealth(metric: Metric): Promise<HealthMeasurement | null> {
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const recordType = metric === "weight" ? "Weight" : "HeartRate"
    const granted = await health.requestPermission([{ accessType: "read", recordType }])
    if (
      !granted.some(
        (permission) => permission.accessType === "read" && permission.recordType === recordType,
      )
    ) {
      throw new Error("Health Connect permission was not granted.")
    }
    const options = {
      timeRangeFilter: {
        operator: "between" as const,
        startTime: new Date(Date.now() - 30 * 86400000).toISOString(),
        endTime: new Date().toISOString(),
      },
      ascendingOrder: false,
      pageSize: 1,
    }
    if (metric === "weight") {
      const { records } = await health.readRecords("Weight", options)
      return records[0]
        ? { value: records[0].weight.inKilograms, time: new Date(records[0].time) }
        : null
    }
    const { records } = await health.readRecords("HeartRate", options)
    const sample = records[0]?.samples.reduce<(typeof records)[number]["samples"][number] | null>(
      (latest, item) => (!latest || item.time > latest.time ? item : latest),
      null,
    )
    return sample ? { value: sample.beatsPerMinute, time: new Date(sample.time) } : null
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    if (metric === "weight") {
      await health.requestAuthorization({ toRead: ["HKQuantityTypeIdentifierBodyMass"] })
      const sample = await health.getMostRecentQuantitySample(
        "HKQuantityTypeIdentifierBodyMass",
        "kg",
      )
      return sample ? { value: sample.quantity, time: sample.startDate } : null
    }
    await health.requestAuthorization({ toRead: ["HKQuantityTypeIdentifierHeartRate"] })
    const sample = await health.getMostRecentQuantitySample(
      "HKQuantityTypeIdentifierHeartRate",
      "count/min",
    )
    return sample ? { value: sample.quantity, time: sample.startDate } : null
  }
  throw new Error("Health data is only available on supported Android and iOS devices.")
}

/** Opens the system screen where the user can grant what they denied earlier. */
export async function openDeviceHealthSettings(): Promise<void> {
  if (Platform.OS === "android") {
    const health: typeof HealthConnect = require("react-native-health-connect")
    health.openHealthConnectSettings()
    return
  }
  await Linking.openSettings()
}

export async function isDeviceHealthAvailable(): Promise<boolean> {
  if (Platform.OS === "android") {
    const health: typeof HealthConnect = require("react-native-health-connect")
    return (await health.getSdkStatus()) === health.SdkAvailabilityStatus.SDK_AVAILABLE
  }
  if (Platform.OS === "ios") {
    const health: typeof HealthKit = require("@kingstinct/react-native-healthkit")
    return health.isHealthDataAvailable()
  }
  return false
}

/** Asks for everything the app uses. HealthKit does not reveal which reads were allowed. */
export async function connectDeviceHealth(): Promise<void> {
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const granted = await health.requestPermission([
      { accessType: "read", recordType: "Weight" },
      { accessType: "read", recordType: "HeartRate" },
      { accessType: "read", recordType: "Steps" },
      { accessType: "write", recordType: "ExerciseSession" },
    ])
    if (!granted.length) throw new Error("Health Connect permission was not granted.")
    return
  }
  const health = await appleHealth()
  await health.requestAuthorization({
    toRead: [
      "HKQuantityTypeIdentifierBodyMass",
      "HKQuantityTypeIdentifierHeartRate",
      "HKQuantityTypeIdentifierStepCount",
    ],
    toShare: ["HKWorkoutTypeIdentifier"],
  })
}

/**
 * Today's step count, or null when steps cannot be read. Never asks for access: steps count
 * only once the user has connected health data.
 */
export async function readStepsToday(): Promise<number | null> {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date()
  if (Platform.OS === "android") {
    const health: typeof HealthConnect = require("react-native-health-connect")
    if (!(await health.initialize().catch(() => false))) return null
    const granted = await health.getGrantedPermissions()
    if (!granted.some((p) => p.accessType === "read" && p.recordType === "Steps")) return null
    const result = await health.aggregateRecord({
      recordType: "Steps",
      timeRangeFilter: {
        operator: "between",
        startTime: start.toISOString(),
        endTime: end.toISOString(),
      },
    })
    return result.COUNT_TOTAL
  }
  if (Platform.OS === "ios") {
    const health: typeof HealthKit = require("@kingstinct/react-native-healthkit")
    if (!health.isHealthDataAvailable()) return null
    const result = await health.queryStatisticsForQuantity(
      "HKQuantityTypeIdentifierStepCount",
      ["cumulativeSum"],
      { filter: { date: { startDate: start, endDate: end } }, unit: "count" },
    )
    return result.sumQuantity?.quantity ?? null
  }
  return null
}

export type StepsAccess = "granted" | "missing" | "unsupported"

/**
 * Whether today's steps can be read. "missing" covers users who connected health data before
 * steps were asked for, as well as those who never connected it. Never prompts.
 */
export async function stepsAccess(): Promise<StepsAccess> {
  if (Platform.OS === "android") {
    const health: typeof HealthConnect = require("react-native-health-connect")
    if (!(await health.initialize().catch(() => false))) return "unsupported"
    const granted = await health.getGrantedPermissions()
    return granted.some((p) => p.accessType === "read" && p.recordType === "Steps")
      ? "granted"
      : "missing"
  }
  if (Platform.OS === "ios") {
    const health: typeof HealthKit = require("@kingstinct/react-native-healthkit")
    if (!health.isHealthDataAvailable()) return "unsupported"
    // HealthKit hides whether a read was allowed; it only says whether it was ever asked.
    const status = await health.getRequestStatusForAuthorization({
      toRead: ["HKQuantityTypeIdentifierStepCount"],
    })
    // AuthorizationRequestStatus.shouldRequest; the enum lives in a package the app does not import.
    return Number(status) === 1 ? "missing" : "granted"
  }
  return "unsupported"
}

/** Asks for steps alone. Call only from the user's tap. Returns whether steps can be read now. */
export async function requestStepsAccess(): Promise<boolean> {
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const granted = await health.requestPermission([{ accessType: "read", recordType: "Steps" }])
    return granted.some((p) => p.accessType === "read" && p.recordType === "Steps")
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    await health.requestAuthorization({ toRead: ["HKQuantityTypeIdentifierStepCount"] })
    return true
  }
  return false
}

/** A finished workout as Apple Health and Health Connect store it. */
export type HealthWorkout = {
  id: string
  userId: string
  title: string
  startedAt: string | number
  completedAt: string | number
  /** The watch's readings during it: [time in ms, bpm]. */
  heartRate?: HeartRateSample[]
  /** Estimated active energy in kcal; left out when it could not be worked out. */
  activeKcal?: number | null
}

/** Health Connect takes a heart rate record of at most a few thousand samples; this stays well under. */
const HR_SAMPLES_PER_RECORD = 1000

/**
 * Asks to write workouts and heart rate, for the "Sync workouts" setting. Returns whether
 * workouts may be written. Call only when the user turns the setting on.
 */
export async function allowWorkoutSync(): Promise<boolean> {
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const granted = await health.requestPermission([
      { accessType: "write", recordType: "ExerciseSession" },
      { accessType: "write", recordType: "HeartRate" },
      { accessType: "write", recordType: "ActiveCaloriesBurned" },
    ])
    return granted.some(
      (permission) =>
        permission.accessType === "write" && permission.recordType === "ExerciseSession",
    )
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    await health.requestAuthorization({
      toShare: [
        "HKWorkoutTypeIdentifier",
        "HKQuantityTypeIdentifierHeartRate",
        "HKQuantityTypeIdentifierActiveEnergyBurned",
      ],
    })
    return (
      health.authorizationStatusFor("HKWorkoutTypeIdentifier") ===
      health.AuthorizationStatus.sharingAuthorized
    )
  }
  return false
}

/**
 * Writes a finished workout, and the watch's heart rate during it, to Apple Health or Health
 * Connect. Never asks for access: it writes only what the user already allowed, so it can run
 * on its own after a workout. Writing the same workout again replaces it.
 */
function workoutTimes(startedAt: string | number, completedAt: string | number) {
  const start = new Date(startedAt)
  const end = new Date(completedAt)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new Error("Only completed workouts with valid start and end times can be shared.")
  }
  return { start, end }
}

export async function writeWorkoutToDeviceHealth(workout: HealthWorkout): Promise<void> {
  const { start, end } = workoutTimes(workout.startedAt, workout.completedAt)
  const syncId = `voochealth:${workout.userId}:${workout.id}`
  // Readings outside the workout, or that a sensor could not really read, are left out.
  const readings = (workout.heartRate ?? []).filter(
    ([at, bpm]) => at >= start.getTime() && at <= end.getTime() && bpm >= 25 && bpm <= 250,
  )
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const granted = await health.getGrantedPermissions()
    const may = (recordType: string) =>
      granted.some(
        (permission) =>
          "recordType" in permission &&
          permission.accessType === "write" &&
          permission.recordType === recordType,
      )
    if (!may("ExerciseSession"))
      throw new Error("Allow VoocHealth to write workouts in Health Connect.")
    const records: Parameters<typeof health.insertRecords>[0] = [
      {
        recordType: "ExerciseSession",
        exerciseType: health.ExerciseType.STRENGTH_TRAINING,
        title: workout.title,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        metadata: { clientRecordId: syncId, clientRecordVersion: 1 },
      },
    ]
    const kcal = workout.activeKcal
    if (may("ActiveCaloriesBurned") && kcal && kcal > 0 && kcal <= 20_000) {
      records.push({
        recordType: "ActiveCaloriesBurned",
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        energy: { value: kcal, unit: "kilocalories" },
        metadata: { clientRecordId: `${syncId}:energy`, clientRecordVersion: 1 },
      })
    }
    if (may("HeartRate")) {
      for (let first = 0; first < readings.length; first += HR_SAMPLES_PER_RECORD) {
        const part = readings.slice(first, first + HR_SAMPLES_PER_RECORD)
        records.push({
          recordType: "HeartRate",
          startTime: new Date(part[0]![0]).toISOString(),
          // A record must end after it starts, even with one reading.
          endTime: new Date(part.at(-1)![0] + 1000).toISOString(),
          samples: part.map(([at, bpm]) => ({
            time: new Date(at).toISOString(),
            beatsPerMinute: bpm,
          })),
          metadata: { clientRecordId: `${syncId}:hr:${first}`, clientRecordVersion: 1 },
        })
      }
    }
    await health.insertRecords(records)
    return
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    const shareHeartRate =
      health.authorizationStatusFor("HKQuantityTypeIdentifierHeartRate") ===
      health.AuthorizationStatus.sharingAuthorized
    const shareEnergy =
      health.authorizationStatusFor("HKQuantityTypeIdentifierActiveEnergyBurned") ===
      health.AuthorizationStatus.sharingAuthorized
    const kcal = workout.activeKcal
    await health.saveWorkoutSample(
      health.WorkoutActivityType.traditionalStrengthTraining,
      // Saved with the workout, so Health shows the heart rate on it.
      shareHeartRate
        ? readings.map(([at, bpm]) => ({
            quantityType: "HKQuantityTypeIdentifierHeartRate" as const,
            unit: "count/min",
            quantity: bpm,
            startDate: new Date(at),
            endDate: new Date(at),
          }))
        : [],
      start,
      end,
      shareEnergy && kcal && kcal > 0 && kcal <= 20_000 ? { energyBurned: kcal } : undefined,
      { HKSyncIdentifier: syncId, HKSyncVersion: 1 },
    )
    return
  }
  throw new Error("Sharing workouts requires a supported Android or iOS device.")
}

/** Call only in response to an explicit request to share this completed workout. */
export async function shareWorkoutWithDeviceHealth(session: WorkoutSession): Promise<void> {
  if (!session.completedAt)
    throw new Error("Only completed workouts with valid start and end times can be shared.")
  workoutTimes(session.startedAt, session.completedAt)
  if (Platform.OS !== "android" && Platform.OS !== "ios")
    throw new Error("Sharing workouts requires a supported Android or iOS device.")
  if (!(await allowWorkoutSync()))
    throw new Error(
      `${Platform.OS === "ios" ? "Apple Health" : "Health Connect"} permission was not granted.`,
    )
  await writeWorkoutToDeviceHealth({
    id: session.id,
    userId: session.userId,
    title: session.sessionTitle,
    startedAt: session.startedAt,
    completedAt: session.completedAt,
  })
}

/** A logged meal as Apple Health and Health Connect store it: energy and the three macros. */
export type HealthMeal = {
  id: string
  userId: string
  name: string
  mealType: "breakfast" | "lunch" | "dinner" | "snack"
  loggedAt: string | number
  kcal: number
  proteinG: number
  carbsG: number
  fatG: number
}

const mealSyncId = (userId: string, id: string) => `voochealth:${userId}:meal:${id}`

/** Apple Health keeps each nutrient as a sample of its own. */
const MEAL_QUANTITIES = [
  ["HKQuantityTypeIdentifierDietaryEnergyConsumed", "kcal", "kcal"],
  ["HKQuantityTypeIdentifierDietaryProtein", "g", "proteinG"],
  ["HKQuantityTypeIdentifierDietaryCarbohydrates", "g", "carbsG"],
  ["HKQuantityTypeIdentifierDietaryFatTotal", "g", "fatG"],
] as const

/**
 * Asks to write meals' nutrition, for the "Sync meals" setting. Returns whether it may be
 * written. Call only when the user turns the setting on.
 */
export async function allowMealSync(): Promise<boolean> {
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const granted = await health.requestPermission([
      { accessType: "write", recordType: "Nutrition" },
    ])
    return granted.some(
      (permission) => permission.accessType === "write" && permission.recordType === "Nutrition",
    )
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    await health.requestAuthorization({ toShare: MEAL_QUANTITIES.map(([type]) => type) })
    return MEAL_QUANTITIES.every(
      ([type]) =>
        health.authorizationStatusFor(type) === health.AuthorizationStatus.sharingAuthorized,
    )
  }
  return false
}

/**
 * Writes one meal's nutrition to Apple Health or Health Connect. Never asks for access. Writing
 * the same meal again replaces it, so an edited meal does not appear twice.
 */
export async function writeMealToDeviceHealth(meal: HealthMeal): Promise<void> {
  const at = new Date(meal.loggedAt)
  if (!Number.isFinite(at.getTime())) throw new Error("This meal has no valid time.")
  const syncId = mealSyncId(meal.userId, meal.id)
  // A version that only goes up, so a newer write wins over an older one.
  const version = Date.now()
  if (Platform.OS === "android") {
    const health = await androidHealth()
    const granted = await health.getGrantedPermissions()
    const may = granted.some(
      (permission) =>
        "recordType" in permission &&
        permission.accessType === "write" &&
        permission.recordType === "Nutrition",
    )
    if (!may) throw new Error("Allow VoocHealth to write nutrition in Health Connect.")
    const types = {
      breakfast: health.MealType.BREAKFAST,
      lunch: health.MealType.LUNCH,
      dinner: health.MealType.DINNER,
      snack: health.MealType.SNACK,
    }
    await health.insertRecords([
      {
        recordType: "Nutrition",
        name: meal.name,
        mealType: types[meal.mealType],
        // A record spans a time; one second, ending when the meal was logged, never ends later than now.
        startTime: new Date(at.getTime() - 1000).toISOString(),
        endTime: at.toISOString(),
        energy: { value: meal.kcal, unit: "kilocalories" },
        protein: { value: meal.proteinG, unit: "grams" },
        totalCarbohydrate: { value: meal.carbsG, unit: "grams" },
        totalFat: { value: meal.fatG, unit: "grams" },
        metadata: { clientRecordId: syncId, clientRecordVersion: version },
      },
    ])
    return
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    for (const [type, unit, field] of MEAL_QUANTITIES) {
      await health.saveQuantitySample(type, unit, meal[field], at, at, {
        HKSyncIdentifier: `${syncId}:${field}`,
        HKSyncVersion: version,
        HKFoodType: meal.name,
      })
    }
    return
  }
  throw new Error("Sharing meals requires a supported Android or iOS device.")
}

/** Takes a meal out of Apple Health or Health Connect, after it was deleted in VoocHealth. */
export async function deleteMealFromDeviceHealth(userId: string, id: string): Promise<void> {
  const syncId = mealSyncId(userId, id)
  if (Platform.OS === "android") {
    const health = await androidHealth()
    await health.deleteRecordsByUuids("Nutrition", [], [syncId])
    return
  }
  if (Platform.OS === "ios") {
    const health = await appleHealth()
    for (const [type, , field] of MEAL_QUANTITIES) {
      await health.deleteObjects(type, {
        metadata: {
          withMetadataKey: "HKSyncIdentifier",
          // ComparisonPredicateOperator.equalTo; a number, so nothing extra is loaded on Android.
          operatorType: 4,
          value: `${syncId}:${field}`,
        },
      })
    }
    return
  }
  throw new Error("Sharing meals requires a supported Android or iOS device.")
}
