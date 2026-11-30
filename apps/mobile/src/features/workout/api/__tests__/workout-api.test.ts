import {
  fetchExerciseCatalog,
  fetchPreviousProgression,
  fetchWorkoutHistory,
  fetchWorkoutSession,
  fetchWorkoutStats,
  writeWorkout,
} from "@/features/workout/api/workout-api"
import { apiRequest } from "@/lib/api/client"

jest.mock("@/lib/api/client", () => ({ apiRequest: jest.fn() }))

const request = jest.mocked(apiRequest)

afterEach(() => jest.clearAllMocks())

test("the exercise catalog is read page by page until the reported count is reached", async () => {
  request
    .mockResolvedValueOnce({ exercises: [{ id: "a" }, { id: "b" }], count: 3 } as never)
    .mockResolvedValueOnce({ exercises: [{ id: "c" }] } as never)

  const exercises = await fetchExerciseCatalog()

  expect(exercises.map((exercise) => exercise.id)).toEqual(["a", "b", "c"])
  expect(request).toHaveBeenNthCalledWith(1, "/exercises?limit=200", { signal: undefined })
  expect(request).toHaveBeenNthCalledWith(2, "/exercises?limit=200&offset=2", {
    signal: undefined,
  })
})

test("an empty page before the full catalog arrives is an error, not an endless loop", async () => {
  request
    .mockResolvedValueOnce({ exercises: [{ id: "a" }], count: 5 } as never)
    .mockResolvedValueOnce({ exercises: [] } as never)

  await expect(fetchExerciseCatalog()).rejects.toThrow(
    "The exercise catalog could not be fully loaded.",
  )
})

test("history pages by offset of twenty", async () => {
  request.mockResolvedValueOnce({ sessions: [], count: 0 } as never)
  await fetchWorkoutHistory(40)
  expect(request).toHaveBeenCalledWith("/workouts?limit=20&offset=40", { signal: undefined })
})

test("stats cover the last 365 days, from the date a year ago", async () => {
  jest.useFakeTimers().setSystemTime(new Date("2026-11-30T12:00:00Z"))
  try {
    request.mockResolvedValueOnce({ byDate: [] } as never)
    await fetchWorkoutStats()
    expect(request).toHaveBeenCalledWith("/workouts/stats?from=2025-11-30", { signal: undefined })
  } finally {
    jest.useRealTimers()
  }
})

test("progression excludes the current session and encodes the cut-off time", async () => {
  request.mockResolvedValueOnce({ exercises: [] } as never)
  await fetchPreviousProgression({ id: "s/1", startedAt: "2026-11-29T18:00:00.000Z" })
  expect(request).toHaveBeenCalledWith(
    "/workouts/progression?excludeSessionId=s%2F1&before=2026-11-29T18%3A00%3A00.000Z",
    { signal: undefined },
  )
})

test("a single session is fetched by an encoded id", async () => {
  request.mockResolvedValueOnce({ id: "x" } as never)
  await fetchWorkoutSession("a b")
  expect(request).toHaveBeenCalledWith("/workouts/a%20b", { signal: undefined })
})

test("writes pass the body only when one is given", async () => {
  request.mockResolvedValue({} as never)

  await writeWorkout({ path: "/workouts/1", method: "DELETE" })
  expect(request).toHaveBeenLastCalledWith("/workouts/1", { method: "DELETE" })

  await writeWorkout({ path: "/workouts", method: "POST", body: { name: "Push" } })
  expect(request).toHaveBeenLastCalledWith("/workouts", {
    method: "POST",
    body: { name: "Push" },
  })
})
