import { keepInjuries, useInjuries } from "@/features/recovery"

import { keepPlanPreferences, usePlanPreferences } from "../store/plan-preferences.store"
import { keepTrainingWeights, useTrainingWeights } from "../store/training-weights.store"
import { keepWorkoutLog, useWorkoutLog } from "../store/workout-log.store"

const mockFiles = new Map<string, string>()

jest.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: class {
    uri: string
    constructor(_directory: string, name: string) {
      this.uri = name
    }
    get exists() {
      return mockFiles.has(this.uri)
    }
    textSync() {
      return mockFiles.get(this.uri)!
    }
    create() {
      mockFiles.set(this.uri, "")
    }
    writeSync(value: string) {
      mockFiles.set(this.uri, value)
    }
    moveSync(destination: { uri: string }) {
      mockFiles.set(destination.uri, mockFiles.get(this.uri)!)
      mockFiles.delete(this.uri)
      this.uri = destination.uri
    }
    delete() {
      mockFiles.delete(this.uri)
    }
  },
}))

const keepAll = (owner: string) => {
  const stops = [
    keepPlanPreferences(owner),
    keepTrainingWeights(owner),
    keepInjuries(owner),
    keepWorkoutLog(owner),
  ]
  return () => stops.forEach((stop) => stop())
}

beforeEach(() => mockFiles.clear())

test("plan settings, loads, injuries and finished routines come back after a restart", () => {
  const stop = keepAll("member-a")
  usePlanPreferences.getState().setMinutes(60)
  usePlanPreferences.getState().toggleLike("barbell-squat")
  usePlanPreferences.getState().dismissHint()
  useTrainingWeights.setState({ level: "Strong", custom: { "barbell-squat": 80 } })
  useInjuries.getState().add("Knee", "Moderate")
  useWorkoutLog.getState().add({ date: "2026-12-02", routine: "Full Body B" })
  stop()

  expect(usePlanPreferences.getState().minutes).toBe(45)
  expect(useInjuries.getState().injuries).toEqual([])

  const again = keepAll("member-a")
  expect(usePlanPreferences.getState()).toMatchObject({
    minutes: 60,
    likes: ["barbell-squat"],
    hintDismissed: true,
  })
  expect(useTrainingWeights.getState()).toMatchObject({
    level: "Strong",
    custom: { "barbell-squat": 80 },
  })
  expect(useInjuries.getState().injuries.map((injury) => injury.area)).toEqual(["Knee"])
  expect(useWorkoutLog.getState().finished).toEqual([
    { date: "2026-12-02", routine: "Full Body B" },
  ])
  again()
})

test("another account starts from the defaults", () => {
  const stop = keepAll("member-a")
  usePlanPreferences.getState().setMinutes(90)
  useInjuries.getState().add("Wrist", "Mild")
  stop()

  const other = keepAll("member-b")
  expect(usePlanPreferences.getState().minutes).toBe(45)
  expect(useInjuries.getState().injuries).toEqual([])
  other()
})

test("saved values that are not valid fall back to the defaults", () => {
  mockFiles.set(
    "workout-preferences-member-a.json",
    JSON.stringify({ minutes: 999, likes: ["plank"], experience: "Expert" }),
  )
  mockFiles.set("injuries-member-a.json", JSON.stringify({ injuries: [{ area: "Tail" }] }))
  mockFiles.set("training-weights-member-a.json", "not json")

  const stop = keepAll("member-a")
  expect(usePlanPreferences.getState()).toMatchObject({
    minutes: 45,
    likes: ["plank"],
    experience: "Regular",
  })
  expect(useInjuries.getState().injuries).toEqual([])
  expect(useTrainingWeights.getState().custom).toEqual({})
  stop()
})
