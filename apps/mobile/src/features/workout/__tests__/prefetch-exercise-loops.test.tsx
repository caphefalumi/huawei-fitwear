import { onlineManager } from "@tanstack/react-query"
import { act, render } from "@testing-library/react-native"

import { PrefetchExerciseLoops } from "../components/prefetch-exercise-loops"
import { loadExerciseLoop } from "../utils/exercise-loop-cache"

jest.mock("../store/plan-preferences.store", () => ({
  useRoutines: () => ({
    today: { exercises: [{ key: "bench-press" }, { key: "unknown" }, { key: "plank" }] },
  }),
}))
jest.mock("../utils/exercise-loop-cache", () => ({ loadExerciseLoop: jest.fn() }))

afterEach(() => onlineManager.setOnline(true))

it("downloads today's animations, and again once back online", async () => {
  jest.mocked(loadExerciseLoop).mockRejectedValue(new Error("offline"))
  await render(<PrefetchExerciseLoops />)

  expect(jest.mocked(loadExerciseLoop).mock.calls).toEqual([["0025"], ["0463"]])

  await act(async () => onlineManager.setOnline(false))
  expect(loadExerciseLoop).toHaveBeenCalledTimes(2)
  await act(async () => onlineManager.setOnline(true))
  expect(loadExerciseLoop).toHaveBeenCalledTimes(4)
})
