import type { MealLog, MealType } from "@/features/meals"

import { planReminders, usualMealTimes } from "../utils/reminder-plan"

const key = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

let id = 0
function meal(daysAgo: number, hour: number, minute: number, mealType: MealType, now: Date) {
  const at = new Date(now)
  at.setDate(at.getDate() - daysAgo)
  at.setHours(hour, minute, 0, 0)
  return {
    id: `meal-${id++}`,
    mealType,
    targetDate: key(at),
    loggedAt: at.toISOString(),
    items: [],
  } as unknown as MealLog
}

// A Tuesday at 6:00 local time.
const NOW = new Date(2026, 11, 8, 6, 0)
const breakfasts = [1, 2, 3, 4].map((days) => meal(days, 7, days * 10, "breakfast", NOW))
const off = { meals: false, streak: false }
const noStreak = { count: 0, todayDone: false, freezes: 0 }

describe("usualMealTimes", () => {
  it("uses the median time of a meal logged at least three times", () => {
    // 7:10, 7:20, 7:30, 7:40 → 7:25.
    expect(usualMealTimes(breakfasts, NOW)).toEqual({ breakfast: 7 * 60 + 25 })
  })

  it("needs three logs, ignores old meals and meals logged on another day", () => {
    const lunches = [1, 2].map((days) => meal(days, 12, 0, "lunch", NOW))
    const old = [30, 31, 32].map((days) => meal(days, 19, 0, "dinner", NOW))
    const backfilled = [1, 2, 3].map((days) => ({
      ...meal(days, 21, 0, "dinner", NOW),
      targetDate: "2026-11-01",
    }))
    expect(usualMealTimes([...lunches, ...old, ...backfilled], NOW)).toEqual({})
  })

  it("never learns snacks", () => {
    const snacks = [1, 2, 3].map((days) => meal(days, 15, 0, "snack", NOW))
    expect(usualMealTimes(snacks, NOW)).toEqual({})
  })
})

describe("planReminders", () => {
  it("plans nothing when everything is off", () => {
    expect(planReminders({ meals: breakfasts, streak: noStreak, prefs: off, now: NOW })).toEqual([])
  })

  it("reminds 45 minutes after the usual time, every day for a week", () => {
    const plan = planReminders({
      meals: breakfasts,
      streak: noStreak,
      prefs: { meals: true, streak: false },
      now: NOW,
    })
    expect(plan).toHaveLength(7)
    expect(plan[0]).toMatchObject({
      id: "meal-breakfast-2026-12-08",
      kind: "meal",
      url: "/capture",
    })
    expect([plan[0].at.getHours(), plan[0].at.getMinutes()]).toEqual([8, 10])
  })

  it("skips a meal already logged today and times already past", () => {
    const loggedToday = meal(0, 5, 30, "breakfast", NOW)
    const plan = planReminders({
      meals: [...breakfasts, loggedToday],
      streak: noStreak,
      prefs: { meals: true, streak: false },
      now: NOW,
    })
    expect(plan.map((reminder) => reminder.id)).not.toContain("meal-breakfast-2026-12-08")

    const late = new Date(2026, 11, 8, 9, 0)
    const later = planReminders({
      meals: breakfasts,
      streak: noStreak,
      prefs: { meals: true, streak: false },
      now: late,
    })
    expect(later.every((reminder) => reminder.at > late)).toBe(true)
  })

  it("stays quiet at night", () => {
    const dinners = [1, 2, 3].map((days) => meal(days, 21, 30, "dinner", NOW))
    expect(
      planReminders({
        meals: dinners,
        streak: noStreak,
        prefs: { meals: true, streak: false },
        now: NOW,
      }),
    ).toEqual([])
  })

  it("warns about the streak at 20:00 today while today is not done", () => {
    const prefs = { meals: false, streak: true }
    const atRisk = planReminders({
      meals: [],
      streak: { count: 5, todayDone: false, freezes: 0 },
      prefs,
      now: NOW,
    })
    const streak = atRisk.filter((reminder) => reminder.kind === "streak")
    // Without a freeze the streak ends tonight, so there is no reminder for tomorrow.
    expect(streak.map((reminder) => reminder.id)).toEqual(["streak-2026-12-08"])
    expect(streak[0]).toMatchObject({ title: "Keep your 5-day streak", url: "/streak" })
    expect(streak[0].at.getHours()).toBe(20)
  })

  it("plans tomorrow's streak reminder, so a day the app stays closed still gets one", () => {
    const prefs = { meals: false, streak: true }
    const done = planReminders({
      meals: [],
      streak: { count: 5, todayDone: true, freezes: 0 },
      prefs,
      now: NOW,
    })
    expect(done.map((reminder) => reminder.id)).toEqual([
      "streak-2026-12-09",
      "comeback-2026-12-10",
    ])
    expect(done[0].at).toEqual(new Date(2026, 11, 9, 20, 0))

    // Not done today, but a freeze will cover it: tomorrow's reminder counts one freeze fewer.
    const frozen = planReminders({
      meals: [],
      streak: { count: 5, todayDone: false, freezes: 1 },
      prefs,
      now: NOW,
    }).filter((reminder) => reminder.kind === "streak")
    expect(frozen.map((reminder) => reminder.id)).toEqual([
      "streak-2026-12-08",
      "streak-2026-12-09",
    ])
    expect(frozen[1].body).toBe("Log a meal or a workout before midnight, or your streak ends.")
  })

  it("asks the user back two days later", () => {
    const [comeback] = planReminders({
      meals: [],
      streak: noStreak,
      prefs: { meals: false, streak: true },
      now: NOW,
    })
    expect(comeback).toMatchObject({ id: "comeback-2026-12-10", kind: "comeback" })
    expect(comeback.at.getHours()).toBe(19)
  })
})
