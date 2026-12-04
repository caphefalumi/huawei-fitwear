import { QueryClient, type InfiniteData } from "@tanstack/react-query"

import { deleteMealLog, mealsQueryKeys, saveMeal, type MealLog } from "@/features/meals"
import type { WorkoutPage } from "@/features/workout/api/workout-api"
import { workoutQueryKeys } from "@/features/workout/hooks/workout-hooks"
import { addQueuedWorkout } from "@/features/workout/utils/offline-workout"
import { ApiError, apiRequest } from "@/lib/api/client"
import { clearOutboxRows, readOutboxRows } from "@/lib/storage/database"

jest.mock("@/lib/analytics/posthog", () => ({ captureException: jest.fn() }))
jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn(),
}))

const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })

beforeEach(async () => {
  client.clear()
  jest.mocked(apiRequest).mockRejectedValue(new ApiError("No connection", 0, "NETWORK_ERROR"))
  await clearOutboxRows("a")
})

test("a meal logged and deleted offline shows at once and keeps both uploads", async () => {
  const history = mealsQueryKeys.history("a")
  client.setQueryData(history, [])
  const food = { foodName: "Rice", estimatedWeightG: 100, caloriesKcal: 130 }
  const { queued } = await saveMeal(client, "a", {
    id: "meal-1",
    mealType: "lunch",
    targetDate: "2026-12-01",
    loggedAt: "2026-12-01T12:00:00.000Z",
    items: [{ ...food, proteinG: 3, carbsG: 28, fatG: 0 }],
  })
  expect(queued).toBe(true)
  expect(client.getQueryData<MealLog[]>(history)).toMatchObject([{ id: "meal-1", kcal: 130 }])

  expect(await deleteMealLog(client, "a", "meal-1")).toBe(true)
  expect(client.getQueryData<MealLog[]>(history)).toEqual([])
  expect((await readOutboxRows("a")).map((row) => row.id)).toEqual(["meal-1", "delete-meal-1"])
})

test("a workout saved offline appears once in history with its totals", () => {
  const history = workoutQueryKeys.history("a")
  client.setQueryData(history, { pages: [{ count: 0, sessions: [] }], pageParams: [0] })
  client.setQueryData(workoutQueryKeys.catalog("a"), [{ id: "squat", muscleGroup: "Legs" }])
  const body = {
    id: "workout-1",
    sessionTitle: "Legs",
    workoutSplit: "Legs",
    startedAt: "2026-12-01T10:00:00.000Z",
    completedAt: "2026-12-01T11:00:00.000Z",
    sets: [
      { exerciseId: "squat", weightKg: 20, userConfirmedReps: 5, isWarmup: true },
      { exerciseId: "squat", weightKg: 40, userConfirmedReps: 8 },
    ],
  }
  addQueuedWorkout(client, "a", body)
  addQueuedWorkout(client, "a", body)
  expect(client.getQueryData<InfiniteData<WorkoutPage>>(history)?.pages[0]).toMatchObject({
    count: 1,
    sessions: [{ id: "workout-1", totalSets: 1, totalReps: 8, totalVolumeKg: 320 }],
  })
  expect(client.getQueryData(workoutQueryKeys.detail("a", "workout-1"))).toMatchObject({
    sets: [{ isWarmup: true }, { userConfirmedReps: 8 }],
  })
})
