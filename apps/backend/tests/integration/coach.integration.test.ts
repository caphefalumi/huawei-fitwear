import { beforeEach, describe, expect, it } from "bun:test"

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
async function account(email = "coach@fitwear.dev") {
  const response = await request("/auth/sign-up", undefined, "POST", {
    email,
    password: "Password123!",
    name: "Coach Tester",
  })
  expect(response.status).toBe(200)
  return response.json() as Promise<{ user: { id: string }; session: { token: string } }>
}

type AiInput = { messages: { role: string; content: string }[] }
const plan = JSON.stringify({
  reply: "Here is your week.",
  surface: {
    components: [
      { id: "root", component: "Column", children: ["day", "more"] },
      { id: "day", component: "Text", text: "**Monday** · Upper body" },
      {
        id: "more",
        component: "Button",
        child: "more_label",
        action: { event: { name: "show_day", context: { day: "Monday" } } },
      },
      { id: "more_label", component: "Text", text: "Show exercises" },
    ],
    dataModel: {},
  },
})

describe("Coach chat", () => {
  let inputs: AiInput[]
  beforeEach(() => {
    ;({ d1 } = createTestDatabase())
    inputs = []
    const ai = {
      run: async (_model: string, input: AiInput) => {
        inputs.push(input)
        return { choices: [{ message: { content: plan } }] }
      },
    } as unknown as Ai
    setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv(), AI: ai })
  })

  it("plans with the user's own data and answers with an A2UI v1.0 surface", async () => {
    const { session } = await account()
    const chat = (body: unknown, token = session.token) =>
      request("/coach/chat", token, "POST", body)

    expect((await chat({ history: [], message: "Plan my week" }, "")).status).toBe(401)
    expect((await chat({ history: [] })).status).toBe(400)

    const profile = await request("/auth/update-user", session.token, "PUT", {
      gender: "male",
      birthDate: "1990-01-01",
      heightCm: 175,
      currentWeightKg: 70,
      activityLevel: "moderately_active",
      fitnessGoal: "weight_loss",
    })
    expect(profile.status).toBe(200)

    const response = await chat({ history: [], message: "Plan my week", date: "2026-12-08" })
    expect(response.status).toBe(200)
    const answer = (await response.json()) as {
      reply: string
      messages: { version: string; createSurface: { surfaceId: string; components: unknown[] } }[]
    }
    expect(answer.reply).toBe("Here is your week.")
    expect(answer.messages).toHaveLength(1)
    expect(answer.messages[0]!.version).toBe("1.0")
    expect(answer.messages[0]!.createSurface.surfaceId).toMatch(/^coach-/)
    expect(answer.messages[0]!.createSurface.components).toHaveLength(4)

    const system = inputs[0]!.messages[0]!.content
    expect(system).toContain('"today":"2026-12-08"')
    expect(system).toContain('"goal":"weight_loss"')
    expect(system).toContain('"age":36')
    expect(system).toMatch(/"dailyTargets":\{"kcal":\d+/)
    // The coach plans from the profile, but never sees who the user is.
    expect(system).not.toContain("coach@fitwear.dev")
    expect(system).not.toContain("Coach Tester")
    expect(inputs[0]!.messages.at(-1)).toEqual({ role: "user", content: "Plan my week" })
  })

  it("turns a tapped button into the next turn, after the history", async () => {
    const { session } = await account()
    const response = await request("/coach/chat", session.token, "POST", {
      history: [
        { role: "user", text: "Plan my week" },
        { role: "assistant", text: "Here is your week." },
      ],
      action: {
        version: "1.0",
        action: {
          name: "show_day",
          surfaceId: "coach-1",
          sourceComponentId: "more",
          timestamp: "2026-12-08T10:00:00Z",
          userMessage: "Show exercises",
          context: { day: "Monday" },
        },
      },
    })
    expect(response.status).toBe(200)
    const messages = inputs[0]!.messages
    expect(messages.slice(1, 3)).toEqual([
      { role: "user", content: "Plan my week" },
      { role: "assistant", content: "Here is your week." },
    ])
    expect(messages.at(-1)!.content).toBe(
      'I tapped "Show exercises" (event show_day, context {"day":"Monday"}).',
    )
  })

  it("says when it is not configured, and limits how often it is asked", async () => {
    const { session } = await account()
    setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv() })
    const ask = () => request("/coach/chat", session.token, "POST", { history: [], message: "Hi" })
    expect((await ask()).status).toBe(503)

    setTestDatabaseBinding({
      DB: d1,
      fitwear_kv: createTestKv(),
      AI: { run: async () => ({ choices: [{ message: { content: plan } }] }) } as unknown as Ai,
    })
    for (let i = 0; i < 30; i += 1) expect((await ask()).status).toBe(200)
    const limited = await ask()
    expect(limited.status).toBe(429)
    expect(limited.headers.get("Retry-After")).toBeTruthy()
  })
})
