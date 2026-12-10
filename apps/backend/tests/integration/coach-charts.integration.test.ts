import { beforeEach, describe, expect, it } from "bun:test"

import { shiftDateKey, toDateKey } from "../../src/lib/date"
import { app, setTestDatabaseBinding } from "../helpers/test-app"
import { createTestDatabase } from "../helpers/test-db"
import { createTestKv } from "../helpers/test-kv"

let d1: D1Database
const today = toDateKey()
const request = (path: string, token?: string, method = "GET", body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  )

async function accountWithMeals() {
  const response = await request("/auth/sign-up", undefined, "POST", {
    email: `charts-${Math.random().toString(36).slice(2, 8)}@example.com`,
    password: "Password123!",
    name: "Chart Reader",
  })
  const token = ((await response.json()) as { session: { token: string } }).session.token
  for (const [daysAgo, kcal] of [
    [2, 500],
    [2, 300],
    [1, 700],
  ] as const) {
    const logged = await request("/meals", token, "POST", {
      targetDate: shiftDateKey(today, -daysAgo),
      mealType: "lunch",
      items: [
        {
          foodName: "Rice",
          estimatedWeightG: 300,
          caloriesKcal: kcal,
          proteinG: 20,
          carbsG: 60,
          fatG: 5,
        },
      ],
    })
    expect(logged.status).toBe(200)
  }
  return token
}

function coachAnswers(answer: unknown) {
  const ai = {
    run: async (model: string) =>
      model.includes("llama-guard")
        ? { response: "safe" }
        : { choices: [{ message: { content: JSON.stringify(answer) } }] },
  } as unknown as Ai
  setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv(), AI: ai })
}

type Chart = {
  metric: string
  days: number
  kind: string
  average: number | null
  points: { date: string; value: number | null }[]
}

describe("Coach charts", () => {
  beforeEach(() => {
    ;({ d1 } = createTestDatabase())
    setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv() })
  })

  it("draws a chart from the user's logs, never from numbers the model wrote", async () => {
    const token = await accountWithMeals()
    coachAnswers({
      reply: "Here are your calories.",
      surface: null,
      charts: [{ metric: "calories", days: 7, values: [9999] }],
    })
    const response = await request("/coach/chat", token, "POST", {
      turnId: "turn-chart-1",
      message: "Show my calories for the week",
      date: today,
    })
    expect(response.status).toBe(200)
    const { charts } = (await response.json()) as { charts: Chart[] }
    expect(charts).toHaveLength(1)
    expect(charts[0]).toMatchObject({ metric: "calories", days: 7, kind: "bar" })
    expect(charts[0]!.points).toHaveLength(7)
    const byDay = Object.fromEntries(charts[0]!.points.map((point) => [point.date, point.value]))
    expect(byDay[shiftDateKey(today, -2)]).toBe(800)
    expect(byDay[shiftDateKey(today, -1)]).toBe(700)
    expect(byDay[today]).toBeNull()
    expect(charts[0]!.average).toBe(750)
  })

  it("drops unknown metrics, and draws an empty range as an empty chart", async () => {
    const token = await accountWithMeals()
    coachAnswers({
      reply: "Here you go.",
      surface: null,
      charts: [
        { metric: "sleep_score", days: 7 },
        { metric: "weight", days: 30 },
      ],
    })
    const response = await request("/coach/chat", token, "POST", {
      turnId: "turn-chart-2",
      message: "Graph my weight",
      date: today,
    })
    expect(response.status).toBe(200)
    const [weight, ...rest] = ((await response.json()) as { charts: Chart[] }).charts
    expect(rest).toEqual([])
    expect(weight).toMatchObject({ metric: "weight", days: 30, average: null })
    expect(weight!.points.every((point) => point.value === null)).toBe(true)
  })

  it("builds a new chart on request, in a range the app offers", async () => {
    const token = await accountWithMeals()
    const response = await request(`/coach/charts/protein?days=14&date=${today}`, token)
    if (response.status !== 200) console.log(await response.clone().text())
    expect(response.status).toBe(200)
    const chart = (await response.json()) as Chart
    expect(chart).toMatchObject({ metric: "protein", days: 14 })
    expect(chart.points).toHaveLength(14)

    const empty = await request(`/coach/charts/weight?days=7&date=${today}`, token)
    expect(empty.status).toBe(200)
    expect(((await empty.json()) as Chart).average).toBeNull()
    const unknown = await request("/coach/charts/sleep", token)
    expect(unknown.status).toBe(422)
    expect((await request("/coach/charts/calories")).status).toBe(401)
  })
})
