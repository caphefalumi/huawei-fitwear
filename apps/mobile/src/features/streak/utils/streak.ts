/**
 * A daily streak, worked out from the days the user was active: a meal logged, a workout done, or
 * the step goal reached. Everything is derived from history, so every device shows the same
 * streak and nothing has to be saved.
 *
 * Freezes follow Duolingo: one is earned for every 7 days in a row, at most 2 are held, and one
 * is used up by itself on a missed day so the streak survives it.
 */

export const FREEZE_EVERY = 7
export const MAX_FREEZES = 2
export const MILESTONES = [7, 30, 100] as const

export type PetMood =
  | "ready"
  | "happy"
  | "veryHappy"
  | "waiting"
  | "annoyed"
  | "fuming"
  | "lonely"
  | "crying"

export type PetStage = "baby" | "young" | "grown" | "legend"

export type Streak = {
  /** Days in the current streak, frozen days not counted. 0 when it is broken. */
  count: number
  best: number
  freezes: number
  /** Days a freeze kept the streak, newest last. */
  frozenDays: string[]
  todayDone: boolean
  /** Whole days missed since the last active day, not counting today. */
  daysOff: number
  /** The streak ends at midnight unless today is done or a freeze covers it. */
  atRisk: boolean
  mood: PetMood
  stage: PetStage
  nextMilestone: number | null
}

const parse = (key: string) => {
  const [year, month, day] = key.split("-").map(Number)
  return new Date(year, month - 1, day, 12)
}
const toKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
export const addDays = (key: string, days: number) => {
  const date = parse(key)
  date.setDate(date.getDate() + days)
  return toKey(date)
}

export function petStage(best: number): PetStage {
  if (best >= 100) return "legend"
  if (best >= 30) return "grown"
  if (best >= 7) return "young"
  return "baby"
}

export function petMood(count: number, daysOff: number): PetMood {
  if (daysOff >= 8) return "crying"
  if (daysOff >= 6) return "lonely"
  if (daysOff >= 4) return "fuming"
  if (daysOff >= 2) return "annoyed"
  if (daysOff === 1) return "waiting"
  if (count >= 7) return "veryHappy"
  if (count >= 3) return "happy"
  return "ready"
}

export function computeStreak(activeDays: Iterable<string>, today: string): Streak {
  const active = new Set([...activeDays].filter((day) => day <= today))
  const first = [...active].sort()[0]
  let count = 0
  let best = 0
  let freezes = 0
  let frozenDays: string[] = []
  let lastActive: string | null = null

  // Today is still open, so only the days before it can break the streak.
  if (first)
    for (let day = first; day < today; day = addDays(day, 1)) {
      if (active.has(day)) {
        count += 1
        lastActive = day
        best = Math.max(best, count)
        if (count % FREEZE_EVERY === 0) freezes = Math.min(MAX_FREEZES, freezes + 1)
      } else if (count > 0 && freezes > 0) {
        freezes -= 1
        frozenDays.push(day)
      } else {
        count = 0
        frozenDays = []
      }
    }

  const todayDone = active.has(today)
  if (todayDone) {
    count += 1
    lastActive = today
    best = Math.max(best, count)
    if (count % FREEZE_EVERY === 0) freezes = Math.min(MAX_FREEZES, freezes + 1)
  }

  const yesterday = addDays(today, -1)
  const daysOff = todayDone || !lastActive ? 0 : daysBetween(lastActive, yesterday)
  const stage = petStage(best)
  return {
    count,
    best,
    freezes,
    frozenDays,
    todayDone,
    daysOff,
    atRisk: count > 0 && !todayDone && freezes === 0,
    // A freeze kept the streak, but the pet still noticed the day off.
    mood: petMood(count, daysOff),
    stage,
    nextMilestone: MILESTONES.find((milestone) => milestone > count) ?? null,
  }
}

function daysBetween(from: string, to: string) {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000)
}

export const MOOD_TEXT: Record<PetMood, { title: string; line: string }> = {
  ready: { title: "Ready", line: "Log a meal or a workout to keep your streak going." },
  happy: { title: "Happy", line: "A few days in a row. Keep it up!" },
  veryHappy: { title: "Very happy", line: "A week or more in a row. Your voọc is thrilled." },
  waiting: { title: "Waiting for you", line: "You took a day off. Come back today." },
  annoyed: { title: "Annoyed", line: "A few days without you. Log something to cheer it up." },
  fuming: { title: "Fuming", line: "Days without a meal or workout logged. It's not happy." },
  lonely: { title: "Don't leave me alone", line: "It's been a week. Your voọc misses you." },
  crying: { title: "Crying", line: "It has waited a long time. Start a new streak today." },
}

export const STAGE_TEXT: Record<PetStage, string> = {
  baby: "Baby voọc",
  young: "Young voọc",
  grown: "Grown voọc",
  legend: "Legend voọc",
}
