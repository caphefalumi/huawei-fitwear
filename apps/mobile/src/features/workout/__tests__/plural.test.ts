import { repsLabel, repsWord } from "../utils/plural"

test("a single rep is singular and every other count, zero included, is plural", () => {
  expect([0, 1, 2, 12].map(repsLabel)).toEqual(["0 reps", "1 rep", "2 reps", "12 reps"])
  expect(repsWord(1)).toBe("rep")
  expect(repsWord(0)).toBe("reps")
})
