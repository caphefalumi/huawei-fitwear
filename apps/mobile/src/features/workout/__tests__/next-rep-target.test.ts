import { nextRepTarget } from "../utils/routines"

test("moves the target toward what was done, by at most 2 reps", () => {
  expect(nextRepTarget(10, [11, 11], 10)).toBe(11)
  expect(nextRepTarget(10, [15, 15], 10)).toBe(12)
  expect(nextRepTarget(10, [1], 10)).toBe(8)
})

test("never goes far below the catalog default, and ignores sets at 0", () => {
  expect(nextRepTarget(7, [1], 10)).toBe(6)
  expect(nextRepTarget(10, [0, 0], 10)).toBe(10)
  expect(nextRepTarget(30, [5], 30, "seconds")).toBe(20)
})
