import { routineDoneOn } from "../utils/done-today"

test("a routine is done today from the local log or a saved workout", () => {
  expect(routineDoneOn("2026-12-10", "Full Body A", [], [])).toBe(false)
  expect(
    routineDoneOn(
      "2026-12-10",
      "Full Body A",
      [{ date: "2026-12-10", routine: "Full Body A" }],
      [],
    ),
  ).toBe(true)
  const at = new Date(2026, 11, 10, 9).toISOString()
  expect(
    routineDoneOn(
      "2026-12-10",
      "Full Body A",
      [],
      [{ completedAt: at, sessionTitle: "Full Body A" }],
    ),
  ).toBe(true)
  expect(
    routineDoneOn(
      "2026-12-10",
      "Full Body B",
      [],
      [{ completedAt: at, sessionTitle: "Full Body A" }],
    ),
  ).toBe(false)
})
