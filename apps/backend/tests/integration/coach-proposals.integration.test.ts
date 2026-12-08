import { beforeEach, describe, expect, it } from "bun:test"

import { coachProposals, getDb } from "../../src/db"
import { shiftDateKey, toDateKey } from "../../src/lib/date"
import { app, setTestDatabaseBinding } from "../helpers/test-app"
import { createTestDatabase } from "../helpers/test-db"
import { createTestKv } from "../helpers/test-kv"

let d1: D1Database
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
async function account(email: string) {
  const response = await request("/auth/sign-up", undefined, "POST", {
    email,
    password: "Password123!",
    name: "Meal Planner",
  })
  expect(response.status).toBe(200)
  return ((await response.json()) as { session: { token: string } }).session.token
}

type Proposal = {
  id: string
  status: string
  date: string
  mealType: string
  title: string
  items: { name: string; grams: number; kcal: number }[]
  totals: { kcal: number; proteinG: number }
  photo: { kind: string; url?: string; credit?: string | null } | null
  mealId: string
}
type Reply = { conversationId: string; reply: string; proposals: Proposal[] }

/** A coach that answers with `answer` once the guard has passed the question. */
function coachAnswers(answer: unknown) {
  const ai = {
    run: async (model: string) =>
      model.includes("llama-guard")
        ? { response: "safe" }
        : { choices: [{ message: { content: JSON.stringify(answer) } }] },
  } as unknown as Ai
  setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv(), AI: ai })
}

const today = toDateKey()
const tomorrow = shiftDateKey(today, 1)

async function logMeal(token: string, foodName: string) {
  const response = await request("/meals", token, "POST", {
    targetDate: shiftDateKey(today, -2),
    mealType: "lunch",
    items: [
      {
        foodName,
        estimatedWeightG: 400,
        caloriesKcal: 520,
        proteinG: 30,
        carbsG: 60,
        fatG: 15,
      },
    ],
  })
  expect(response.status).toBe(200)
  return ((await response.json()) as { id: string }).id
}

async function mealsOn(token: string, date: string) {
  const response = await request(`/meals?date=${date}`, token)
  return ((await response.json()) as { meals: { id: string; items: { foodName: string }[] }[] })
    .meals
}

describe("Coach meal suggestions", () => {
  beforeEach(async () => {
    ;({ d1 } = createTestDatabase())
    setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv() })
    await d1.exec(
      "INSERT INTO foods (id, name, caloriesPer100, proteinPer100G, carbsPer100G, fatPer100G, servingSize, imageUrl, imageCredit) VALUES ('kb-oats', 'Oatmeal', 70, 2.5, 12, 1.5, 250, 'https://upload.wikimedia.org/oats.jpg', 'Jane Doe, CC BY-SA 4.0')",
    )
  })

  it("suggests the user's own meals and catalogue foods, and saves only what is confirmed", async () => {
    const token = await account("planner@fitwear.dev")
    const pastMeal = await logMeal(token, "Bún chả")
    const stranger = await account("stranger@fitwear.dev")
    const strangersMeal = await logMeal(stranger, "Secret stew")

    coachAnswers({
      reply: "Two meals for tomorrow.",
      surface: null,
      meals: [
        { date: tomorrow, mealType: "lunch", fromMeal: pastMeal },
        { date: tomorrow, mealType: "breakfast", foods: [{ foodId: "kb-oats", grams: 250 }] },
        // Each of these is dropped: another user's meal, an unknown food, a date out of range,
        // and a meal that is both kinds at once.
        { date: tomorrow, mealType: "dinner", fromMeal: strangersMeal },
        { date: tomorrow, mealType: "dinner", foods: [{ foodId: "made-up", grams: 100 }] },
      ],
    })
    const response = await request("/coach/chat", token, "POST", {
      turnId: "turn-0001",
      message: "Plan my meals for tomorrow from what I usually eat",
      date: today,
    })
    expect(response.status).toBe(200)
    const reply = (await response.json()) as Reply
    expect(reply.proposals).toHaveLength(2)
    const [lunch, breakfast] = reply.proposals as [Proposal, Proposal]
    expect(lunch).toMatchObject({
      status: "pending",
      date: tomorrow,
      mealType: "lunch",
      title: "Bún chả",
      items: [{ name: "Bún chả", grams: 400, kcal: 520 }],
    })
    // Nutrition is worked out from the catalogue, never taken from the model.
    expect(breakfast).toMatchObject({
      title: "Oatmeal",
      items: [{ name: "Oatmeal", grams: 250, kcal: 175 }],
      photo: { kind: "food", url: "https://upload.wikimedia.org/oats.jpg" },
    })
    expect(await mealsOn(token, tomorrow)).toHaveLength(0)

    // Another user can't act on these suggestions.
    expect((await request(`/coach/proposals/${lunch.id}/save`, stranger, "POST")).status).toBe(404)

    const saved = await request(`/coach/proposals/${lunch.id}/save`, token, "POST")
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual({
      id: lunch.id,
      status: "saved",
      mealId: lunch.mealId,
      date: tomorrow,
    })
    // A second tap, after a lost reply, writes nothing new.
    expect((await request(`/coach/proposals/${lunch.id}/save`, token, "POST")).status).toBe(200)
    const logged = await mealsOn(token, tomorrow)
    expect(logged.map((meal) => meal.items[0]!.foodName)).toEqual(["Bún chả"])
    expect((await request(`/coach/proposals/${lunch.id}/dismiss`, token, "POST")).status).toBe(409)

    expect((await request(`/coach/proposals/${breakfast.id}/dismiss`, token, "POST")).status).toBe(
      200,
    )
    expect((await request(`/coach/proposals/${breakfast.id}/save`, token, "POST")).status).toBe(409)
    expect(await mealsOn(token, tomorrow)).toHaveLength(1)

    // Reopening the chat shows what the user decided.
    const chat = (await (
      await request(`/coach/conversations/${reply.conversationId}`, token)
    ).json()) as { turns: { answer?: { proposals: Proposal[] } }[] }
    expect(chat.turns[1]!.answer!.proposals.map((item) => item.status)).toEqual([
      "saved",
      "dismissed",
    ])
  })

  it("refuses an expired suggestion and tells the model what is on screen", async () => {
    const token = await account("planner@fitwear.dev")
    const pastMeal = await logMeal(token, "Phở bò")
    coachAnswers({ reply: "", meals: [{ date: today, mealType: "dinner", fromMeal: pastMeal }] })
    const reply = (await (
      await request("/coach/chat", token, "POST", {
        turnId: "turn-0001",
        message: "What should I eat tonight?",
        date: today,
      })
    ).json()) as Reply
    expect(reply.reply).toContain("Tap Save")
    const proposal = reply.proposals[0]!

    await getDb(d1)
      .update(coachProposals)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .run()
    expect((await request(`/coach/proposals/${proposal.id}/save`, token, "POST")).status).toBe(410)
    expect(await mealsOn(token, today)).toHaveLength(0)
  })
})
