import { addDays, computeStreak, petMood } from "../utils/streak"

const TODAY = "2026-12-08"
const run = (from: string, days: number) =>
  Array.from({ length: days }, (_, index) => addDays(from, index))

describe("computeStreak", () => {
  it("is empty without activity", () => {
    expect(computeStreak([], TODAY)).toMatchObject({ count: 0, best: 0, daysOff: 0, mood: "ready" })
  })

  it("keeps a streak alive while today is still open", () => {
    const streak = computeStreak(run("2026-12-05", 3), TODAY)
    expect(streak).toMatchObject({ count: 3, todayDone: false, daysOff: 0, atRisk: true })
    expect(streak.mood).toBe("happy")
  })

  it("counts today once it is done", () => {
    expect(computeStreak(run("2026-12-05", 4), TODAY)).toMatchObject({
      count: 4,
      todayDone: true,
      atRisk: false,
    })
  })

  it("breaks after a missed day without a freeze", () => {
    const streak = computeStreak(["2026-12-05", "2026-12-06"], TODAY)
    // The 7th was missed; today is still open.
    expect(streak).toMatchObject({ count: 0, best: 2, daysOff: 1, mood: "waiting" })
  })

  it("earns a freeze every 7 days and uses it on a missed day", () => {
    // Nov 28 – Dec 4 (7 days), Dec 5 missed, Dec 6 – 8 active.
    const days = [...run("2026-11-28", 7), ...run("2026-12-06", 3)]
    const streak = computeStreak(days, TODAY)
    expect(streak.frozenDays).toEqual(["2026-12-05"])
    expect(streak).toMatchObject({ count: 10, best: 10, freezes: 0 })
  })

  it("holds at most two freezes", () => {
    const streak = computeStreak(run("2026-11-01", 28), "2026-11-29")
    expect(streak.freezes).toBe(2)
  })

  it("reaches the pet stages at 7, 30 and 100 days", () => {
    expect(computeStreak(run("2026-12-02", 7), TODAY).stage).toBe("young")
    expect(computeStreak(run("2026-11-09", 30), TODAY).stage).toBe("grown")
    expect(computeStreak(run("2026-08-31", 100), TODAY).stage).toBe("legend")
  })

  it("ignores days after today", () => {
    expect(computeStreak(["2026-12-09"], TODAY).count).toBe(0)
  })
})

describe("petMood", () => {
  it.each([
    [0, 0, "ready"],
    [3, 0, "happy"],
    [7, 0, "veryHappy"],
    [0, 1, "waiting"],
    [0, 3, "annoyed"],
    [0, 5, "fuming"],
    [0, 7, "lonely"],
    [0, 12, "crying"],
  ] as const)("count %i with %i days off is %s", (count, daysOff, mood) => {
    expect(petMood(count, daysOff)).toBe(mood)
  })
})
