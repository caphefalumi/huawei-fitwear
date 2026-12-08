import { EVENING_HOUR, widgetTimeline } from "../widget/widget-timeline"

const at = (day: number, hour = 0) => new Date(2026, 11, day, hour).getTime()
const summary = (states: ReturnType<typeof widgetTimeline>) =>
  states.map((state) => [new Date(state.from).getDate(), state.status, state.count, state.mood])

test("a done day stays done until midnight, then the streak is at risk and ends", () => {
  const states = widgetTimeline(["2026-12-06", "2026-12-07", "2026-12-08"], "2026-12-08", 3)
  expect(summary(states)).toEqual([
    [8, "done", 3, "happy"],
    [9, "keep", 3, "happy"],
    [9, "urgent", 3, "happy"],
    [10, "start", 0, "waiting"],
    [11, "start", 0, "annoyed"],
  ])
  expect(states[0]).toMatchObject({ from: at(8), headline: "Done today" })
  expect(states[1]).toMatchObject({ from: at(9), headline: "Log today to keep it" })
  expect(states[2]).toMatchObject({ from: at(9, EVENING_HOUR), headline: "Ends at midnight" })
  expect(states[3]).toMatchObject({ headline: "Start a streak today" })
})

test("an open day turns urgent in the evening only when no freeze covers it", () => {
  const week = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]
  const states = widgetTimeline([...week, "2026-12-07"], "2026-12-08", 1)
  // Seven days earned a freeze, so today can be missed.
  expect(summary(states)).toEqual([
    [8, "keep", 7, "veryHappy"],
    [9, "keep", 7, "waiting"],
    [9, "urgent", 7, "waiting"],
  ])
  expect(states[0].line).toBe("A streak freeze covers today if you miss it.")
  expect(states[1].line).toBe("You took a day off. Come back today.")
})

test("with no streak for over a week the pet is crying, and the widget asks for a new start", () => {
  const states = widgetTimeline(["2026-11-29"], "2026-12-08")
  expect(states).toHaveLength(8)
  expect(states.every((state) => state.status === "start" && state.count === 0)).toBe(true)
  expect(states[0].mood).toBe("crying")
  expect(widgetTimeline([], "2026-12-08", 0)).toEqual([
    expect.objectContaining({ status: "start", mood: "ready", stage: "baby" }),
  ])
})
