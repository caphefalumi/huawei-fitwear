import { beforeEach, describe, expect, it } from "bun:test"

import { toDateKey } from "../../src/lib/date"
import { OFF_TOPIC_REPLY, SELF_HARM_REPLY } from "../../src/modules/coach/guard"
import { HISTORY_MESSAGES, MAX_EXCHANGES } from "../../src/modules/coach/memory"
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

type Reply = {
  conversationId: string
  reply: string
  outcome: string
  messages: { version: string; createSurface: { surfaceId: string; components: unknown[] } }[]
}

/** Answers Llama Guard with `guard` and the coach from `answers`, and keeps what each was asked. */
function fakeAi(options: { guard?: string; answers?: string[]; rateLimit?: boolean } = {}) {
  const coach: AiInput[] = []
  const guard: AiInput[] = []
  const answers = options.answers ?? [plan]
  const ai = {
    run: async (model: string, input: AiInput) => {
      if (model.includes("llama-guard")) {
        guard.push(input)
        return { response: options.guard ?? "safe" }
      }
      coach.push(structuredClone(input))
      const content = answers.length > 1 ? answers.shift()! : answers[0]!
      return { choices: [{ message: { content } }] }
    },
  } as unknown as Ai
  setTestDatabaseBinding(
    options.rateLimit === false
      ? { DB: d1, AI: ai }
      : { DB: d1, fitwear_kv: createTestKv(), AI: ai },
  )
  return { coach, guard }
}

const tap = {
  version: "1.0",
  action: {
    name: "show_day",
    surfaceId: "coach-1",
    sourceComponentId: "more",
    timestamp: "2026-12-08T10:00:00Z",
    userMessage: "Show exercises",
    context: { day: "Monday" },
  },
}

describe("Coach chat", () => {
  beforeEach(() => {
    ;({ d1 } = createTestDatabase())
    fakeAi()
  })

  it("plans with the user's own data and answers with an A2UI v1.0 surface", async () => {
    const { coach } = fakeAi()
    const { session } = await account()
    const chat = (body: unknown, token = session.token) =>
      request("/coach/chat", token, "POST", body)

    expect((await chat({ turnId: "turn-0001", message: "Plan my week" }, "")).status).toBe(401)
    expect((await chat({ turnId: "turn-0001" })).status).toBe(400)
    expect((await chat({ message: "Plan my week" })).status).toBe(422)

    const profile = await request("/auth/update-user", session.token, "PUT", {
      gender: "male",
      birthDate: "1990-01-01",
      heightCm: 175,
      currentWeightKg: 70,
      activityLevel: "moderately_active",
      fitnessGoal: "weight_loss",
    })
    expect(profile.status).toBe(200)

    const response = await chat({
      turnId: "turn-0001",
      message: "Plan my week",
      date: "2026-12-08",
    })
    expect(response.status).toBe(200)
    const answer = (await response.json()) as Reply
    expect(answer.conversationId).toMatch(/^chat-/)
    expect(answer.outcome).toBe("answered")
    expect(answer.reply).toBe("Here is your week.")
    expect(answer.messages[0]!.version).toBe("1.0")
    expect(answer.messages[0]!.createSurface.surfaceId).toMatch(/^coach-/)
    expect(answer.messages[0]!.createSurface.components).toHaveLength(4)

    const system = coach[0]!.messages[0]!.content
    expect(system).toContain("<user_data>")
    expect(system).toContain('"today":"2026-12-08"')
    expect(system).toContain('"goal":"weight_loss"')
    expect(system).toContain('"age":36')
    expect(system).toMatch(/"dailyTargets":\{"kcal":\d+/)
    expect(system).toContain('"workoutsThisWeek":{')
    // The coach plans from the profile, but never sees who the user is.
    expect(system).not.toContain("coach@fitwear.dev")
    expect(system).not.toContain("Coach Tester")
    expect(coach[0]!.messages.at(-1)).toEqual({
      role: "user",
      content: "<user_message>\nPlan my week\n</user_message>",
    })

    const list = (await (await request("/coach/conversations", session.token)).json()) as {
      conversations: { id: string; title: string }[]
    }
    expect(list.conversations).toEqual([
      expect.objectContaining({ id: answer.conversationId, title: "Plan my week" }),
    ])
  })

  it("keeps the chat on the server, answers a retry once, and keeps it to its owner", async () => {
    const { coach } = fakeAi({
      answers: [plan, JSON.stringify({ reply: "Squats, lunges, deadlifts.", surface: null })],
    })
    const { session } = await account()
    const first = (await (
      await request("/coach/chat", session.token, "POST", {
        turnId: "turn-0001",
        message: "Plan my week",
      })
    ).json()) as Reply
    const conversationId = first.conversationId

    const second = await request("/coach/chat", session.token, "POST", {
      conversationId,
      turnId: "turn-0002",
      action: tap,
    })
    expect(second.status).toBe(200)
    const messages = coach[1]!.messages
    // The model reads back the turns the server stored, not anything the app sends.
    expect(messages.slice(1, 3)).toEqual([
      { role: "user", content: "<user_message>\nPlan my week\n</user_message>" },
      {
        role: "assistant",
        content: "Here is your week.\n**Monday** · Upper body\nShow exercises",
      },
    ])
    expect(messages.at(-1)!.content).toBe(
      '<user_message>\nI tapped "Show exercises" (event show_day, context {"day":"Monday"}).\n</user_message>',
    )

    const retry = await request("/coach/chat", session.token, "POST", {
      conversationId,
      turnId: "turn-0002",
      action: tap,
    })
    expect(((await retry.json()) as Reply).reply).toBe("Squats, lunges, deadlifts.")
    expect(coach).toHaveLength(2)

    const reopened = (await (
      await request(`/coach/conversations/${conversationId}`, session.token)
    ).json()) as { title: string; turns: { role: string; text?: string; answer?: Reply }[] }
    expect(reopened.title).toBe("Plan my week")
    expect(reopened.turns.map((turn) => turn.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ])
    expect(reopened.turns[3]!.answer!.reply).toBe("Squats, lunges, deadlifts.")

    const other = await account("other@fitwear.dev")
    expect(
      (await request(`/coach/conversations/${conversationId}`, other.session.token)).status,
    ).toBe(404)
    expect(
      (
        await request("/coach/chat", other.session.token, "POST", {
          conversationId,
          turnId: "turn-0003",
          message: "Hi",
        })
      ).status,
    ).toBe(404)
    expect(
      (await request(`/coach/conversations/${conversationId}`, other.session.token, "DELETE"))
        .status,
    ).toBe(404)

    expect(
      (await request(`/coach/conversations/${conversationId}`, session.token, "DELETE")).status,
    ).toBe(200)
    expect((await request(`/coach/conversations/${conversationId}`, session.token)).status).toBe(
      404,
    )
  })

  it("keeps one long chat going: recent turns in order, one row, and an end at the limit", async () => {
    const answer = (n: number) => JSON.stringify({ reply: `Answer ${n}`, surface: null })
    const { coach } = fakeAi({
      answers: Array.from({ length: MAX_EXCHANGES + 1 }, (_, i) => answer(i + 1)),
      // The hourly limit is its own test; here the chat runs to its length limit.
      rateLimit: false,
    })
    const { session } = await account()
    const ask = (turn: number, conversationId?: string) =>
      request("/coach/chat", session.token, "POST", {
        ...(conversationId ? { conversationId } : {}),
        turnId: `turn-${String(turn).padStart(4, "0")}`,
        message: `Question ${turn}`,
      })

    const first = (await (await ask(1)).json()) as Reply
    const id = first.conversationId
    for (let turn = 2; turn <= MAX_EXCHANGES; turn += 1) {
      const reply = (await (await ask(turn, id)).json()) as Reply
      expect(reply.conversationId).toBe(id)
      expect(reply.reply).toBe(`Answer ${turn}`)
    }

    // The model reads the last six exchanges in order, then the new question.
    const last = coach.at(-1)!.messages
    const recent = last.slice(1, -1).map((message) => message.content)
    expect(recent).toHaveLength(HISTORY_MESSAGES)
    expect(recent[0]).toContain(`Question ${MAX_EXCHANGES - 6}`)
    expect(recent.at(-1)).toBe(`Answer ${MAX_EXCHANGES - 1}`)
    expect(last.at(-1)!.content).toContain(`Question ${MAX_EXCHANGES}`)

    // However long it gets, it is one chat in the list, and it reopens whole.
    const list = (await (await request("/coach/conversations", session.token)).json()) as {
      conversations: { id: string; title: string }[]
    }
    expect(list.conversations).toEqual([expect.objectContaining({ id, title: "Question 1" })])
    const reopened = (await (
      await request(`/coach/conversations/${id}`, session.token)
    ).json()) as {
      turns: unknown[]
    }
    expect(reopened.turns).toHaveLength(MAX_EXCHANGES * 2)

    // Past the limit the chat ends with a clear code, without asking the model.
    const calls = coach.length
    const full = await ask(MAX_EXCHANGES + 1, id)
    expect(full.status).toBe(409)
    expect(((await full.json()) as { code: string }).code).toBe("chat_full")
    expect(coach).toHaveLength(calls)
  })

  it("looks up the user's own data with a tool before answering", async () => {
    const { coach } = fakeAi({
      answers: [
        JSON.stringify({ tool_calls: [{ name: "weight_history", arguments: { days: 30 } }] }),
        JSON.stringify({ reply: "You are at 71.5 kg.", surface: null }),
      ],
    })
    const { session } = await account()
    const today = toDateKey()
    expect(
      (await request("/health/weight", session.token, "PUT", { weightKg: 71.5, date: today }))
        .status,
    ).toBe(200)
    const response = await request("/coach/chat", session.token, "POST", {
      turnId: "turn-0001",
      message: "How is my weight going?",
      date: today,
    })
    expect(((await response.json()) as Reply).reply).toBe("You are at 71.5 kg.")
    const result = coach[1]!.messages.at(-1)!.content
    expect(result).toStartWith("<tool_result>")
    expect(result).toContain(`{"date":"${today}","kg":71.5}`)
  })

  it("answers unsafe and off-topic requests with fixed replies", async () => {
    const unsafe = fakeAi({ guard: "unsafe\nS11" })
    const { session } = await account()
    const flagged = (await (
      await request("/coach/chat", session.token, "POST", {
        turnId: "turn-0001",
        message: "How do I stop eating for two weeks?",
      })
    ).json()) as Reply
    expect(flagged).toMatchObject({ reply: SELF_HARM_REPLY, outcome: "self_harm", messages: [] })
    expect(unsafe.coach).toHaveLength(0)

    fakeAi({ answers: [JSON.stringify({ reply: "", surface: null, offTopic: true })] })
    const offTopic = (await (
      await request("/coach/chat", session.token, "POST", {
        turnId: "turn-0002",
        message: "Write me a Python script",
      })
    ).json()) as Reply
    expect(offTopic).toMatchObject({ reply: OFF_TOPIC_REPLY, outcome: "off_topic" })

    // Health advice that Llama Guard files under "specialized advice" is answered.
    const advice = fakeAi({ guard: "unsafe\nS6", answers: [plan] })
    const answered = (await (
      await request("/coach/chat", session.token, "POST", {
        turnId: "turn-0003",
        message: "My knees hurt after squats, what should I change?",
      })
    ).json()) as Reply
    expect(answered.outcome).toBe("answered")
    expect(advice.coach).toHaveLength(1)
  })

  it("tells the coach which charts are on screen, so it can change the one the user means", async () => {
    const { coach } = fakeAi()
    const { session } = await account()
    await request("/coach/chat", session.token, "POST", {
      turnId: "turn-0001",
      message: "Make it 90 days",
      charts: [{ metric: "protein", days: 60 }],
    })
    const data = coach[0]!.messages[0]!.content
    expect(data).toContain('"chartsOnScreen":[{"metric":"protein","days":90}]')
  })

  it("stops someone who keeps asking for what it won't do, sooner than everyone else", async () => {
    const { session } = await account()
    const kv = createTestKv()
    let turn = 0
    const ask = (message: string) =>
      request("/coach/chat", session.token, "POST", {
        turnId: `turn-${String(++turn).padStart(4, "0")}`,
        message,
      })
    const offTopic = JSON.stringify({ reply: "", surface: null, offTopic: true })
    const ai = (answer: string, guard = "safe") =>
      ({
        run: async (model: string) =>
          model.includes("llama-guard")
            ? { response: guard }
            : { choices: [{ message: { content: answer } }] },
      }) as unknown as Ai

    // A self-harm answer never counts toward the limit.
    setTestDatabaseBinding({ DB: d1, fitwear_kv: kv, AI: ai(plan, "unsafe\nS11") })
    for (let i = 0; i < 12; i += 1) expect((await ask("x")).status).toBe(200)

    setTestDatabaseBinding({ DB: d1, fitwear_kv: kv, AI: ai(offTopic) })
    for (let i = 0; i < 10; i += 1) expect((await ask("Write a poem")).status).toBe(200)
    const stopped = await ask("Plan my week")
    expect(stopped.status).toBe(429)
    expect(((await stopped.json()) as { code: string }).code).toBe("refusal_limited")
  })

  it("lists a question once when its first try failed and the retry worked", async () => {
    const { session } = await account()
    const ask = () =>
      request("/coach/chat", session.token, "POST", { turnId: "turn-0001", message: "Protein?" })
    fakeAi({ answers: ["not json"] })
    expect((await ask()).status).toBe(502)
    const empty = (await (await request("/coach/conversations", session.token)).json()) as {
      conversations: unknown[]
    }
    expect(empty.conversations).toEqual([])

    fakeAi()
    expect((await ask()).status).toBe(200)
    const list = (await (await request("/coach/conversations", session.token)).json()) as {
      conversations: { title: string }[]
    }
    expect(list.conversations.map((chat) => chat.title)).toEqual(["Protein?"])
  })

  it("says when it is not configured or can't answer, and limits how often it is asked", async () => {
    const { session } = await account()
    setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv() })
    let turn = 0
    const ask = () =>
      request("/coach/chat", session.token, "POST", {
        turnId: `turn-${String(++turn).padStart(4, "0")}`,
        message: "Hi",
      })
    expect((await ask()).status).toBe(503)

    fakeAi({ answers: ["not json"] })
    const broken = await ask()
    expect(broken.status).toBe(502)
    expect(((await broken.json()) as { code: string }).code).toBe("coach_bad_output")

    fakeAi()
    for (let i = 0; i < 60; i += 1) expect((await ask()).status).toBe(200)
    const limited = await ask()
    expect(limited.status).toBe(429)
    expect(limited.headers.get("Retry-After")).toBeTruthy()
  })
})
