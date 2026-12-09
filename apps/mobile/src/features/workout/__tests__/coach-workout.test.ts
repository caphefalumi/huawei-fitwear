import { routineFromSuggestion, type SuggestedWorkout } from "../utils/coach-workout"
import type { Routine } from "../utils/routines"

const target: Routine = { name: "Full Body A", sets: 0, minutes: 0, exercises: [] }

const entry = (id: string, extra: Partial<SuggestedWorkout["exercises"][number]> = {}) => ({
  id,
  name: "Server name",
  sets: 3,
  reps: 8,
  unit: "reps" as const,
  restSeconds: 90,
  ...extra,
})

describe("routineFromSuggestion", () => {
  it("keeps the replaced routine's name and takes names from this app's catalogue", () => {
    const routine = routineFromSuggestion(target, {
      title: "Push",
      exercises: [entry("bench-press", { sets: 4 }), entry("incline-dumbbell-press")],
    })
    expect(routine?.name).toBe("Full Body A")
    expect(routine?.exercises.map((item) => item.name)).not.toContain("Server name")
    expect(routine?.exercises[0]).toMatchObject({
      key: "bench-press",
      sets: 4,
      reps: 8,
      rest: 90,
      prescription: "4x8",
    })
    expect(routine?.sets).toBe(7)
    expect(routine?.minutes).toBeGreaterThan(0)
  })

  it("clamps numbers to what the routine editor allows", () => {
    const routine = routineFromSuggestion(target, {
      title: "Push",
      exercises: [
        entry("bench-press", { sets: 99, reps: 5000, restSeconds: 9000 }),
        entry("incline-dumbbell-press", { sets: 0, reps: 0, restSeconds: -5 }),
      ],
    })
    expect(routine?.exercises.map(({ sets, reps, rest }) => ({ sets, reps, rest }))).toEqual([
      { sets: 20, reps: 999, rest: 600 },
      { sets: 1, reps: 1, rest: 0 },
    ])
  })

  it("skips exercises this version doesn't have and repeats, and refuses a workout left too small", () => {
    const workout = (ids: string[]) => ({ title: "Mix", exercises: ids.map((id) => entry(id)) })
    expect(
      routineFromSuggestion(target, workout(["bench-press", "no-such-lift", "bench-press"])),
    ).toBeNull()
    expect(
      routineFromSuggestion(
        target,
        workout(["bench-press", "no-such-lift", "incline-dumbbell-press"]),
      )?.exercises.map((item) => item.key),
    ).toEqual(["bench-press", "incline-dumbbell-press"])
  })
})
