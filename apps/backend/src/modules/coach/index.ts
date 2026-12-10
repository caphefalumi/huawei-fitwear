import { Elysia, status, t } from "elysia"

import { toDateKey } from "../../lib/date"
import { consumeTokenBucket, hasToken } from "../../lib/token-bucket"
import { getAi, getKv } from "../../worker/bindings"
import { authGuard } from "../auth/service"
import { A2UI_VERSION, type CreateSurfaceMessage } from "./a2ui"
import {
  buildChart,
  buildCharts,
  CHART_METRICS,
  nearestRange,
  pickChartRequests,
  type ChartView,
} from "./charts"
import { type CoachOutcome, moderate, refusalFor } from "./guard"
import {
  answerText,
  type CoachAnswer,
  plainAnswer,
  runCoachTurn,
  type TurnTelemetry,
} from "./harness"
import { CoachMemory, MAX_EXCHANGES } from "./memory"
import { coachContext, coachInstructions } from "./prompt"
import {
  dismissProposal,
  proposeMeals,
  proposeWorkouts,
  type ProposalView,
  saveProposal,
} from "./proposals"

export { COACH_MODEL } from "./harness"

const CONVERSATION_ID = "^chat-[A-Za-z0-9-]{8,64}$"

/** A2UI v1.0 renderer-to-agent action message, sent when the user taps a button in a surface. */
const actionMessage = t.Object({
  version: t.Literal(A2UI_VERSION),
  action: t.Object({
    name: t.String({ pattern: "^[A-Za-z0-9_.-]{1,64}$" }),
    surfaceId: t.String({ maxLength: 100 }),
    sourceComponentId: t.String({ maxLength: 100 }),
    timestamp: t.String({ maxLength: 40 }),
    userMessage: t.Optional(t.String({ maxLength: 500 })),
    context: t.Record(
      t.String({ maxLength: 64 }),
      t.Union([t.String({ maxLength: 200 }), t.Number(), t.Boolean(), t.Null()]),
      { maxProperties: 8 },
    ),
  }),
})
const chatBody = t.Object({
  /** Leave out to start a new chat. */
  conversationId: t.Optional(t.String({ pattern: CONVERSATION_ID })),
  /** Made by the app for each question and sent again on a retry, so it is answered once. */
  turnId: t.String({ pattern: "^[A-Za-z0-9-]{8,64}$" }),
  message: t.Optional(t.String({ minLength: 1, maxLength: 2000 })),
  action: t.Optional(actionMessage),
  /** The phone's own date, so "today" matches the user's day. */
  date: t.Optional(t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  /**
   * The charts on screen as the user left them. A chart's chips change it without a question, so
   * this is how "make it 90 days" reaches the coach knowing which chart the user means.
   */
  charts: t.Optional(
    t.Array(
      t.Object({
        metric: t.Union(CHART_METRICS.map((metric) => t.Literal(metric))),
        days: t.Number({ minimum: 1, maximum: 365 }),
      }),
      { maxItems: 4 },
    ),
  ),
})

/** Every question, answered or not. A chat runs well past a dozen questions an hour. */
const QUESTIONS = { capacity: 60, refillPerSecond: 60 / 3600 }
/**
 * Questions turned down as off topic or unsafe. Someone who keeps asking for what the coach
 * won't do is stopped sooner than the general limit, while a user who gets an odd refusal still
 * has plenty of room. A self-harm answer never counts.
 */
const REFUSALS = { capacity: 10, refillPerSecond: 10 / 3600 }
const REFUSED: CoachOutcome[] = ["off_topic", "unsafe", "leak"]
const conversationParams = t.Object({ id: t.String({ pattern: CONVERSATION_ID }) })
const proposalParams = t.Object({ id: t.String({ pattern: "^prop-[A-Za-z0-9-]{8,64}$" }) })

export type CoachReply = {
  conversationId: string
  reply: string
  messages: CreateSurfaceMessage[]
  /** Meals and workouts the coach suggests. Each takes effect only when the user taps its button. */
  proposals: ProposalView[]
  /** Charts drawn from the user's own logs. */
  charts: ChartView[]
  outcome: CoachOutcome
}

const FAILURES: Partial<Record<CoachOutcome, { status: 502 | 504; message: string }>> = {
  timeout: { status: 504, message: "The coach took too long to answer. Please try again." },
  bad_output: { status: 502, message: "The coach couldn't answer. Please try again." },
  model_error: { status: 502, message: "The coach couldn't answer. Please try again." },
}

/** One line per turn in Workers Logs: what happened and how long it took, never what was said. */
function logTurn(fields: Record<string, unknown>) {
  console.log(JSON.stringify({ event: "coach_turn", ...fields }))
}

export const coach = new Elysia({ prefix: "/coach", detail: { tags: ["Coach"] } })
  .use(authGuard)
  .post(
    "/chat",
    async ({ user, body, set }) => {
      if (Boolean(body.message) === Boolean(body.action))
        return status(400, {
          success: false,
          code: "bad_request",
          message: "Send a message or an action.",
        })
      const ai = getAi()
      if (!ai)
        return status(503, {
          success: false,
          code: "coach_off",
          message: "The coach is not configured here.",
        })

      const action = body.action?.action
      const question = action
        ? `I tapped "${action.userMessage ?? action.name}" (event ${action.name}, context ${JSON.stringify(action.context)}).`
        : body.message!
      const conversationId = await CoachMemory.open(
        user.id,
        body.conversationId,
        action?.userMessage ?? question,
      )

      const replay = await CoachMemory.answered(conversationId, body.turnId)
      if (replay) {
        logTurn({ conversationId, turnId: body.turnId, outcome: "replayed" })
        return { ...(replay as Omit<CoachReply, "conversationId">), conversationId }
      }

      const kv = getKv()
      if (kv) {
        if (!(await hasToken(kv, `rl:coach-refused:${user.id}`, REFUSALS))) {
          set.headers["Retry-After"] = "600"
          logTurn({ conversationId, turnId: body.turnId, outcome: "refusal_limited" })
          return status(429, {
            success: false,
            code: "refusal_limited",
            message:
              "Many of your recent questions were ones I can't help with. Please try again later, about your workouts, meals or habits.",
          })
        }
        const allowance = await consumeTokenBucket(kv, `rl:coach:${user.id}`, QUESTIONS)
        if (!allowance.allowed) {
          set.headers["Retry-After"] = String(allowance.retryAfterSec)
          logTurn({ conversationId, turnId: body.turnId, outcome: "rate_limited" })
          return status(429, {
            success: false,
            code: "rate_limited",
            message: "You've asked the coach a lot this hour. Please try again later.",
          })
        }
      }

      const { turns, exchanges } = await CoachMemory.history(conversationId)
      if (exchanges >= MAX_EXCHANGES)
        return status(409, {
          success: false,
          code: "chat_full",
          message: "This chat is full. Start a new chat to keep going.",
        })

      const started = Date.now()
      const today = body.date ?? toDateKey()
      const verdict = await moderate(ai, question)
      const refusal = verdict ? refusalFor(verdict) : null
      let answer: CoachAnswer | null
      let telemetry: TurnTelemetry | null = null
      let outcome: CoachOutcome
      let offered = 0
      if (refusal) {
        answer = plainAnswer(refusal.reply)
        outcome = refusal.outcome
      } else {
        const result = await runCoachTurn({
          ai,
          userId: user.id,
          today,
          context: {
            ...(await coachContext(user.id, today)),
            ...(body.charts?.length
              ? {
                  chartsOnScreen: body.charts.map((chart: { metric: string; days: number }) => ({
                    metric: chart.metric,
                    days: nearestRange(chart.days),
                  })),
                }
              : {}),
          },
          history: turns,
          question,
          systemPrompt: coachInstructions,
          surfaceId: `coach-${crypto.randomUUID()}`,
        })
        answer = result.answer
        telemetry = result.telemetry
        if (answer?.chartRequests.length)
          answer.charts = await buildCharts(
            user.id,
            pickChartRequests(answer.chartRequests),
            today,
          ).catch(() => [])
        if (answer && !answer.reply && !answer.charts.length && answer.chartRequests.length)
          answer.reply = "There is nothing logged in that period yet, so there is nothing to chart."
        outcome = result.telemetry.outcome
        if (answer?.suggestions.length || answer?.workoutSuggestions.length) {
          offered = answer.suggestions.length + answer.workoutSuggestions.length
          const workouts = answer.workoutSuggestions.length
            ? await proposeWorkouts(user.id, conversationId, answer.workoutSuggestions)
            : []
          const meals = answer.suggestions.length
            ? await proposeMeals(user.id, conversationId, answer.suggestions, today)
            : []
          answer.proposals = [...workouts, ...meals]
          // A reply that tells the user to tap a card that was dropped would send them looking for
          // nothing, so it is replaced the same way an empty reply is.
          const promisesCard = /tap (save|use this workout)/i.test(answer.reply)
          if (!answer.reply || (!answer.proposals.length && promisesCard))
            answer.reply = !answer.proposals.length
              ? "I couldn't put that together from your data. Could you tell me more?"
              : meals.length
                ? "Here are some meals you could have. Tap Save on the ones you want to log."
                : "Here is a workout you could do. Tap Use this workout to make it your next session."
        }
      }

      if (kv && REFUSED.includes(outcome))
        await consumeTokenBucket(kv, `rl:coach-refused:${user.id}`, REFUSALS)

      logTurn({
        conversationId,
        turnId: body.turnId,
        kind: action ? "action" : "message",
        outcome,
        guard: verdict
          ? verdict.safe
            ? "safe"
            : verdict.categories.join(",") || "unsafe"
          : "unavailable",
        ms: Date.now() - started,
        steps: telemetry?.steps,
        tools: telemetry?.tools,
        components: telemetry?.components ?? 0,
        proposals: answer?.proposals.length ?? 0,
        proposalsDropped: offered - (answer?.proposals.length ?? 0),
      })

      const failure = FAILURES[outcome]
      if (!answer || failure)
        return status(failure?.status ?? 502, {
          success: false,
          code: `coach_${outcome}`,
          message: failure?.message ?? "The coach couldn't answer. Please try again.",
        })
      const reply = {
        reply: answer.reply,
        messages: answer.messages,
        proposals: answer.proposals,
        charts: answer.charts,
        outcome,
      }
      await CoachMemory.save(conversationId, body.turnId, question, {
        text: answerText(answer),
        payload: reply,
      })
      return { ...reply, conversationId }
    },
    {
      auth: true,
      body: chatBody,
      detail: {
        summary: "Ask the coach to plan workouts or meals, answered with an A2UI v1.0 surface",
      },
    },
  )
  .get(
    "/charts/:metric",
    async ({ user, params, query, status }) => {
      const days = nearestRange(query.days)
      const chart = await buildChart(user.id, params.metric as never, days, query.date)
      return chart ?? status(404, { success: false, message: "Nothing is logged in that period." })
    },
    {
      auth: true,
      params: t.Object({ metric: t.Union(CHART_METRICS.map((metric) => t.Literal(metric))) }),
      query: t.Object({
        days: t.Optional(t.Numeric()),
        date: chatBody.properties.date,
      }),
      detail: { summary: "A chart of the user's own logs over the last 7, 14, 30 or 90 days" },
    },
  )
  .get("/conversations", ({ user }) => CoachMemory.list(user.id), {
    auth: true,
    detail: { summary: "The user's coach chats, newest first" },
  })
  .get("/conversations/:id", ({ user, params }) => CoachMemory.messages(user.id, params.id), {
    auth: true,
    params: conversationParams,
    detail: { summary: "One coach chat with every turn, for reopening it" },
  })
  .delete("/conversations/:id", ({ user, params }) => CoachMemory.remove(user.id, params.id), {
    auth: true,
    params: conversationParams,
    detail: { summary: "Delete a coach chat" },
  })
  .post(
    "/proposals/:id/save",
    async ({ user, params }) => {
      const result = await saveProposal(user.id, params.id)
      console.log(JSON.stringify({ event: "coach_proposal", id: params.id, decision: "saved" }))
      return result
    },
    {
      auth: true,
      params: proposalParams,
      detail: {
        summary: "Save a meal or workout the coach suggested, after the user confirms it",
        description:
          "For a meal, writes the meal checked when it was suggested; saving twice returns the same meal. For a workout, returns the checked workout for the app to keep on the phone.",
      },
    },
  )
  .post(
    "/proposals/:id/dismiss",
    async ({ user, params }) => {
      const result = await dismissProposal(user.id, params.id)
      console.log(JSON.stringify({ event: "coach_proposal", id: params.id, decision: "dismissed" }))
      return result
    },
    {
      auth: true,
      params: proposalParams,
      detail: { summary: "Dismiss a meal or workout the coach suggested" },
    },
  )
