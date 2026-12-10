import { shiftDateKey, toDateKey } from "../../lib/date"
import { Health } from "../health/service"
import { Meals } from "../meals/service"
import { Targets } from "../targets/service"
import { Workouts } from "../workouts/service"

/**
 * Charts the coach can draw. The model only picks a metric and a range; every number comes from
 * the user's own logs here, so a chart can't show invented data.
 */
export const CHART_METRICS = [
  "calories",
  "protein",
  "weight",
  "workout_volume",
  "workout_sets",
] as const
export type ChartMetric = (typeof CHART_METRICS)[number]
export const CHART_RANGES = [7, 14, 30, 90] as const
export const MAX_CHARTS = 2

const SPEC: Record<ChartMetric, { title: string; unit: string; kind: "bar" | "line" }> = {
  calories: { title: "Calories per day", unit: "kcal", kind: "bar" },
  protein: { title: "Protein per day", unit: "g", kind: "bar" },
  weight: { title: "Body weight", unit: "kg", kind: "line" },
  workout_volume: { title: "Training volume per day", unit: "kg", kind: "bar" },
  workout_sets: { title: "Sets per day", unit: "sets", kind: "bar" },
}

export type ChartPoint = { date: string; value: number | null }
export type ChartView = {
  metric: ChartMetric
  title: string
  unit: string
  kind: "bar" | "line"
  days: number
  points: ChartPoint[]
  /** Mean of the days that have data, null when there are none. */
  average: number | null
  /** A daily target to draw as a guide line, when the user has one. */
  goal: number | null
}

export type ChartRequest = { metric: ChartMetric; days: number }

/** Reads a model's chart request, dropping anything that isn't a known metric. */
export function pickChartRequests(raw: unknown[]): ChartRequest[] {
  const picked: ChartRequest[] = []
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue
    const { metric, days } = item as { metric?: unknown; days?: unknown }
    if (!CHART_METRICS.includes(metric as ChartMetric)) continue
    const range = nearestRange(days)
    if (picked.some((entry) => entry.metric === metric && entry.days === range)) continue
    picked.push({ metric: metric as ChartMetric, days: range })
    if (picked.length >= MAX_CHARTS) break
  }
  return picked
}

/**
 * The offered range closest to what was asked, the longer one on a tie, so "the last two months"
 * (60) shows 90 days and not the default. Anything that isn't a number gets the default of 14.
 */
export function nearestRange(days: unknown): (typeof CHART_RANGES)[number] {
  if (typeof days !== "number" || !Number.isFinite(days)) return 14
  return CHART_RANGES.reduce((best, value) =>
    Math.abs(value - days) <= Math.abs(best - days) ? value : best,
  )
}

const round1 = (value: number) => Math.round(value * 10) / 10

/** The last `days` dates up to and including today, oldest first. */
export function dateRange(today: string, days: number) {
  return Array.from({ length: days }, (_, index) => shiftDateKey(today, index - days + 1))
}

/** Sums rows into a per-date map, so days with nothing logged stay empty rather than zero. */
function byDate<T>(rows: T[], date: (row: T) => string, value: (row: T) => number) {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(date(row), (totals.get(date(row)) ?? 0) + value(row))
  return totals
}

/**
 * The chart for a metric over the last `days`. A range with nothing logged still gets its chart,
 * empty, the way Apple Health shows "No data": the card says so and keeps its range and measure
 * buttons, so a longer range is one tap away instead of the chart going missing.
 */
export async function buildChart(
  userId: string,
  metric: ChartMetric,
  days: number,
  today: string = toDateKey(),
  d1?: D1Database,
): Promise<ChartView> {
  const dates = dateRange(today, days)
  const from = dates[0]!
  let values = new Map<string, number>()
  let goal: number | null = null

  if (metric === "calories" || metric === "protein") {
    const { meals } = await Meals.list(userId, { limit: 300 }, d1)
    values = byDate(
      meals.filter((meal) => meal.targetDate >= from && meal.targetDate <= today),
      (meal) => meal.targetDate,
      (meal) => (metric === "calories" ? meal.totals.caloriesKcal : meal.totals.proteinG),
    )
    const resolved = await Targets.resolve(userId, today, d1)
    goal = resolved.targets
      ? metric === "calories"
        ? resolved.targets.calorieTargetKcal
        : resolved.targets.proteinTargetG
      : null
  } else if (metric === "weight") {
    const { weights } = await Health.weights(userId, { from, to: today }, d1)
    // Weighed twice in a day: the later entry wins.
    for (const row of weights) values.set(row.loggedDate, row.weightKg)
  } else {
    const { sessions } = await Workouts.list(userId, { limit: 100 }, d1)
    values = byDate(
      sessions.filter((session) => {
        const date = toDateKey(session.startedAt)
        return date >= from && date <= today
      }),
      (session) => toDateKey(session.startedAt),
      (session) => (metric === "workout_volume" ? session.totalVolumeKg : session.totalSets),
    )
  }

  const points = dates.map((date) => {
    const value = values.get(date)
    return { date, value: value === undefined ? null : round1(value) }
  })
  const logged = points.flatMap((point) => (point.value === null ? [] : [point.value]))
  const spec = SPEC[metric]
  return {
    metric,
    ...spec,
    days,
    points,
    average: logged.length
      ? round1(logged.reduce((sum, value) => sum + value, 0) / logged.length)
      : null,
    goal: goal === null ? null : Math.round(goal),
  }
}

export async function buildCharts(
  userId: string,
  requests: ChartRequest[],
  today: string,
  d1?: D1Database,
) {
  const charts = await Promise.all(
    requests.map((request) => buildChart(userId, request.metric, request.days, today, d1)),
  )
  return charts
}
