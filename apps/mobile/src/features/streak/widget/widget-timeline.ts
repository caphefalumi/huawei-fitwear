import {
  addDays,
  computeStreak,
  MOOD_TEXT,
  type PetMood,
  type PetStage,
  type Streak,
} from "../utils/streak"
import type { WidgetStatus } from "./streak-widget.types"

/** From this hour an open day reads as urgent, the way Duolingo's widget grows anxious towards midnight. */
export const EVENING_HOUR = 18
/** How far ahead the widget knows what to show if the app is not opened again. */
export const TIMELINE_DAYS = 7

export type WidgetState = {
  from: number
  count: number
  status: WidgetStatus
  headline: string
  line: string
  mood: PetMood
  stage: PetStage
}

const at = (day: string, hour: number) => {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(year, month - 1, date, hour).getTime()
}

function stateOn(streak: Streak, day: string, evening: boolean): WidgetState {
  const base = { count: streak.count, mood: streak.mood, stage: streak.stage }
  const from = at(day, evening ? EVENING_HOUR : 0)
  if (streak.todayDone)
    return {
      ...base,
      from,
      status: "done",
      headline: "Done today",
      line: MOOD_TEXT[streak.mood].line,
    }
  if (streak.count === 0)
    return {
      ...base,
      from,
      status: "start",
      headline: "Start a streak today",
      line: MOOD_TEXT[streak.mood].line,
    }
  if (evening)
    return {
      ...base,
      from,
      status: "urgent",
      headline: "Ends at midnight",
      line: "Log a meal or a workout before midnight to keep your streak.",
    }
  return {
    ...base,
    from,
    status: "keep",
    headline: "Log today to keep it",
    line: streak.atRisk
      ? MOOD_TEXT[streak.mood].line
      : "A streak freeze covers today if you miss it.",
  }
}

/**
 * What the widget shows from midnight today until a week ahead, if nothing more is logged: a
 * state for each midnight, and an urgent one each evening the streak would end. Widgets redraw
 * on their own schedule, so the streak must not rely on the app being opened to move on.
 */
export function widgetTimeline(
  activeDays: Iterable<string>,
  today: string,
  days = TIMELINE_DAYS,
): WidgetState[] {
  const active = [...activeDays]
  const states: WidgetState[] = []
  for (let offset = 0; offset <= days; offset += 1) {
    const day = addDays(today, offset)
    const streak = computeStreak(active, day)
    states.push(stateOn(streak, day, false))
    if (streak.atRisk) states.push(stateOn(streak, day, true))
  }
  return states
}
