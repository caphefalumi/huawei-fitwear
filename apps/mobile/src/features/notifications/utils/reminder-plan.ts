import type { MealLog, MealType } from "@/features/meals"

/** Meals the app learns a time for. Snacks are too irregular to remind about. */
export const REMINDED_MEALS = ["breakfast", "lunch", "dinner"] as const satisfies MealType[]
/** How far back usual meal times are learned from. */
export const LEARN_DAYS = 21
/** A meal needs this many logs in the window before it gets a reminder. */
export const MIN_LOGS = 3
/** The reminder comes this long after the usual time, so it only fires when the meal is late. */
export const GRACE_MINUTES = 45
/** Reminders are planned this many days ahead; the plan is refreshed whenever the app opens. */
export const PLAN_DAYS = 7
/** Streak reminder time, as Duolingo and Snapchat send theirs in the evening. */
export const STREAK_REMINDER_MINUTES = 20 * 60
/** Nothing is sent before 7:00 or after 22:00. */
const QUIET_START = 22 * 60
const QUIET_END = 7 * 60

export type ReminderKind = "meal" | "streak" | "comeback"

export type Reminder = {
  /** Stable, so a plan that did not change keeps the same notifications. */
  id: string
  kind: ReminderKind
  at: Date
  title: string
  body: string
  /** Opened when the notification is tapped. */
  url: "/capture" | "/streak"
}

export type ReminderPrefs = { meals: boolean; streak: boolean }

export type StreakState = { count: number; todayDone: boolean; freezes: number }

export const minutesOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes()

const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

const atMinutes = (day: Date, minutes: number) => {
  const date = new Date(day)
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0)
  return date
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

/**
 * The usual time of each meal, in minutes after midnight: the median of the times it was logged
 * in the last three weeks. A median ignores the odd late dinner.
 */
export function usualMealTimes(meals: MealLog[], now: Date): Partial<Record<MealType, number>> {
  const since = new Date(now)
  since.setDate(since.getDate() - LEARN_DAYS)
  const times: Partial<Record<MealType, number[]>> = {}
  for (const meal of meals) {
    const logged = new Date(meal.loggedAt)
    if (!Number.isFinite(logged.getTime()) || logged < since || logged > now) continue
    // A meal logged long after it was eaten would teach the wrong time.
    if (meal.targetDate !== dayKey(logged)) continue
    ;(times[meal.mealType] ??= []).push(minutesOfDay(logged))
  }
  const usual: Partial<Record<MealType, number>> = {}
  for (const type of REMINDED_MEALS) {
    const list = times[type]
    if (list && list.length >= MIN_LOGS) usual[type] = median(list)
  }
  return usual
}

const quiet = (minutes: number) => minutes >= QUIET_START || minutes < QUIET_END

const mealCopy: Record<(typeof REMINDED_MEALS)[number], { title: string; body: string }> = {
  breakfast: {
    title: "Breakfast time?",
    body: "You usually log breakfast by now. Snap it in a few seconds.",
  },
  lunch: {
    title: "Logged lunch yet?",
    body: "You usually log lunch by now. Snap it in a few seconds.",
  },
  dinner: {
    title: "Logged dinner yet?",
    body: "You usually log dinner by now. Snap it in a few seconds.",
  },
}

export function planReminders({
  meals,
  streak,
  prefs,
  now,
}: {
  meals: MealLog[]
  streak: StreakState
  prefs: ReminderPrefs
  now: Date
}): Reminder[] {
  const reminders: Reminder[] = []
  const today = dayKey(now)

  if (prefs.meals) {
    const usual = usualMealTimes(meals, now)
    const loggedToday = new Set(
      meals.filter((meal) => meal.targetDate === today).map((m) => m.mealType),
    )
    for (let offset = 0; offset < PLAN_DAYS; offset += 1) {
      const day = new Date(now)
      day.setDate(day.getDate() + offset)
      const key = dayKey(day)
      for (const type of REMINDED_MEALS) {
        const minutes = usual[type]
        if (minutes === undefined) continue
        const remindAt = minutes + GRACE_MINUTES
        if (quiet(remindAt)) continue
        if (offset === 0 && loggedToday.has(type)) continue
        const at = atMinutes(day, remindAt)
        if (at <= now) continue
        reminders.push({
          id: `meal-${type}-${key}`,
          kind: "meal",
          at,
          url: "/capture",
          ...mealCopy[type],
        })
      }
    }
  }

  if (prefs.streak && streak.count > 0) {
    const title = `Keep your ${streak.count}-day streak`
    const body = (freezes: number) =>
      freezes > 0
        ? "Log a meal or a workout before midnight. A freeze will cover today otherwise."
        : "Log a meal or a workout before midnight, or your streak ends."
    const tonight = atMinutes(now, STREAK_REMINDER_MINUTES)
    if (!streak.todayDone && tonight > now)
      reminders.push({
        id: `streak-${today}`,
        kind: "streak",
        at: tonight,
        url: "/streak",
        title,
        body: body(streak.freezes),
      })
    // Tomorrow's is planned now too, so a day the app is not opened still gets its reminder.
    // It only makes sense while the streak survives today: logged, or covered by a freeze.
    const freezesTomorrow = streak.todayDone ? streak.freezes : streak.freezes - 1
    if (freezesTomorrow >= 0) {
      const tomorrow = new Date(now)
      tomorrow.setDate(tomorrow.getDate() + 1)
      reminders.push({
        id: `streak-${dayKey(tomorrow)}`,
        kind: "streak",
        at: atMinutes(tomorrow, STREAK_REMINDER_MINUTES),
        url: "/streak",
        title,
        body: body(freezesTomorrow),
      })
    }
  }

  if (prefs.streak) {
    // If the app is not opened again, the pet asks the user back two days later.
    const comeback = new Date(now)
    comeback.setDate(comeback.getDate() + 2)
    reminders.push({
      id: `comeback-${dayKey(comeback)}`,
      kind: "comeback",
      at: atMinutes(comeback, 19 * 60),
      url: "/streak",
      title: "Your voọc is waiting",
      body: "It hasn't seen you in a while. Log a meal to cheer it up.",
    })
  }

  return reminders.sort((a, b) => a.at.getTime() - b.at.getTime())
}
