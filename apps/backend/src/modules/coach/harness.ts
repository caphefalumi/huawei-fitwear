import { createSurface, sanitizeSurface, type CreateSurfaceMessage } from "./a2ui"
import { MAX_CHARTS, type ChartView } from "./charts"
import {
  type CoachOutcome,
  LEAK_REPLY,
  leaks,
  OFF_TOPIC_REPLY,
  StepTimeout,
  stripReasoning,
  untrusted,
  withTimeout,
} from "./guard"
import type { StoredTurn } from "./memory"
import { MAX_PROPOSALS, MAX_WORKOUT_PROPOSALS, type ProposalView } from "./proposals"
import { MAX_TOOL_CALLS, runTools, type ToolCall, type ToolRecord } from "./tools"

export const COACH_MODEL = "@cf/google/gemma-4-26b-a4b-it"
/** Model calls one answer may take: up to two rounds of lookups, then the answer. */
export const MAX_STEPS = 3
/**
 * A whole turn ends by then, inside the app's 60 s wait. Workers AI writes about 30 tokens a
 * second, so a week's plan alone can take 40 s; each step gets whatever time is left.
 */
const TURN_DEADLINE_MS = 55_000
/** Past this, the coach answers with what it has instead of looking anything else up. */
const LOOKUP_DEADLINE_MS = 25_000
/** A step with less time than this left isn't started. */
const MIN_STEP_MS = 5_000

export type CoachAnswer = {
  reply: string
  messages: CreateSurfaceMessage[]
  /** Meals the model suggests saving, unchecked: the route turns them into proposals. */
  suggestions: unknown[]
  /** Workouts the model suggests using, unchecked too. */
  workoutSuggestions: unknown[]
  /** Charts the model asks for ({metric, days}), unchecked: the route builds them from the logs. */
  chartRequests: unknown[]
  charts: ChartView[]
  proposals: ProposalView[]
}

export const plainAnswer = (reply: string): CoachAnswer => ({
  reply,
  messages: [],
  suggestions: [],
  workoutSuggestions: [],
  chartRequests: [],
  charts: [],
  proposals: [],
})

export type TurnTelemetry = {
  outcome: CoachOutcome
  steps: { ms: number; promptTokens?: number; completionTokens?: number }[]
  tools: ToolRecord[]
  /** Answers sent back to the model once, for made-up ids or a promise to look something up. */
  corrections: number
  components: number
  ms: number
}

type Message = { role: "system" | "user" | "assistant"; content: string }

class BadOutput extends Error {}

function parseJson(text: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(
      stripReasoning(text)
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    )
  } catch {
    throw new BadOutput("not JSON")
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new BadOutput("not an object")
  return parsed as Record<string, unknown>
}

/** Turns the model's final JSON into an answer, or null for an off-topic request. */
export function finalAnswer(
  parsed: Record<string, unknown>,
  surfaceId: string,
): { answer: CoachAnswer; outcome: CoachOutcome } {
  // A model that flags a question off topic but still answers it with cards or a chart was unsure;
  // the answer it built is the better outcome than a refusal.
  const built = ["meals", "workouts", "charts"].some(
    (key) => Array.isArray(parsed[key]) && (parsed[key] as unknown[]).length > 0,
  )
  if (parsed.offTopic === true && !built)
    return { answer: plainAnswer(OFF_TOPIC_REPLY), outcome: "off_topic" }
  const reply = typeof parsed.reply === "string" ? parsed.reply.trim().slice(0, 2000) : ""
  const surface = sanitizeSurface(parsed.surface)
  const suggestions = Array.isArray(parsed.meals) ? parsed.meals.slice(0, MAX_PROPOSALS) : []
  const workoutSuggestions = Array.isArray(parsed.workouts)
    ? parsed.workouts.slice(0, MAX_WORKOUT_PROPOSALS)
    : []
  const chartRequests = Array.isArray(parsed.charts) ? parsed.charts.slice(0, MAX_CHARTS) : []
  if (
    !reply &&
    !surface &&
    !suggestions.length &&
    !workoutSuggestions.length &&
    !chartRequests.length
  )
    throw new BadOutput("empty answer")
  const words = [
    reply,
    ...(surface?.components ?? []).map((item) => ("text" in item ? String(item.text) : "")),
  ]
  if (leaks(words.join("\n"))) return { answer: plainAnswer(LEAK_REPLY), outcome: "leak" }
  return {
    answer: {
      reply,
      messages: surface ? [createSurface(surfaceId, surface)] : [],
      suggestions,
      workoutSuggestions,
      chartRequests,
      charts: [],
      proposals: [],
    },
    outcome: "answered",
  }
}

/**
 * What the model reads back of an answer: the reply, the words in its surface, and the meals it
 * suggested, so a later turn knows what is on the user's screen.
 */
export function answerText(
  answer: Pick<CoachAnswer, "reply" | "messages" | "proposals"> & { charts?: ChartView[] },
): string {
  const words = (answer.messages[0]?.createSurface.components ?? []).flatMap((item) =>
    item.component === "Text" && typeof item.text === "string" ? [item.text] : [],
  )
  const suggested = answer.proposals.map((proposal) =>
    proposal.kind === "use_workout"
      ? `Suggested workout: ${proposal.title} (${proposal.exercises.length} exercises, about ${proposal.minutes} min), used only if the user taps Use this workout.`
      : `Suggested ${proposal.mealType} on ${proposal.date}: ${proposal.title} (${proposal.totals.kcal} kcal), saved only if the user taps Save.`,
  )
  // Read back on later turns, so it names the chart the way the user will ask to change it.
  const drawn = (answer.charts ?? []).map(
    (chart) =>
      `Showed a chart: metric ${chart.metric}, last ${chart.days} days, ${
        chart.average === null
          ? "nothing logged in that range"
          : `average ${chart.average} ${chart.unit}`
      }. The user can change its range or metric, or ask you to.`,
  )
  return (
    [answer.reply, ...words, ...suggested, ...drawn].filter(Boolean).join("\n").slice(0, 4000) ||
    "(no reply)"
  )
}

function completion(output: unknown) {
  const body = output as {
    choices?: { message?: { content?: unknown } }[]
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  } | null
  const content = body?.choices?.[0]?.message?.content
  if (typeof content !== "string") throw new BadOutput("no content")
  return { content, usage: body?.usage }
}

type Suggestion = { fromMeal?: unknown; foods?: { foodId?: unknown }[] }
type WorkoutSuggestion = { exercises?: { exerciseId?: unknown }[] }

/**
 * What is wrong with an answer that the model can fix with one more step: meal ids it was never
 * shown, or a promise to look something up instead of the lookup.
 */
export function groundingProblem(answer: CoachAnswer, seen: string): string | null {
  const ids = (answer.suggestions as Suggestion[]).flatMap((meal) => [
    ...(typeof meal?.fromMeal === "string" ? [meal.fromMeal] : []),
    ...(Array.isArray(meal?.foods)
      ? meal.foods.flatMap((food) => (typeof food?.foodId === "string" ? [food.foodId] : []))
      : []),
  ])
  if (
    (answer.workoutSuggestions as WorkoutSuggestion[]).some(
      (workout) => !Array.isArray(workout?.exercises),
    )
  )
    return 'Each item in "workouts" is one whole workout: {"title": string, "exercises": [{"exerciseId", "sets", "reps", "restSeconds"}]}. Put all the exercises of a workout inside one item, then answer again.'
  const exerciseIds = (answer.workoutSuggestions as WorkoutSuggestion[]).flatMap((workout) =>
    Array.isArray(workout?.exercises)
      ? workout.exercises.flatMap((entry) =>
          typeof entry?.exerciseId === "string" ? [entry.exerciseId] : [],
        )
      : [],
  )
  const unknown = [...ids, ...exerciseIds].filter((id) => !seen.includes(`"${id}"`))
  if (unknown.length)
    return `These ids are not in <user_data> or a tool result: ${unknown.slice(0, 4).join(", ")}. Take mealIds from usualMeals, or call past_meals or search_foods first; take exerciseIds from search_exercises. Then answer again.`
  const stalls =
    !answer.messages.length &&
    !answer.suggestions.length &&
    !answer.workoutSuggestions.length &&
    /\b(let me|i'?ll|i will|i'm going to|i need to|i have to)\s+(check|look|find|pull|see|review)\b|\bone moment\b|\bjust a (moment|sec)/i.test(
      answer.reply,
    )
  if (stalls)
    return "Don't say you will check: call the tool you need now, or answer from <user_data>."
  if (CLAIMS_A_WRITE.test(answer.reply))
    return 'You cannot save or log anything; only the user can, by tapping Save. Answer again without saying you saved, added, logged or scheduled something, for example "Here is phở bò for lunch. Tap Save to log it."'
  if (!answer.suggestions.length && /\btap save\b|nhấn (lưu|save)/i.test(answer.reply))
    return 'You told the user to tap Save, but "meals" is empty, so there is nothing to save. Put the meals in "meals", with ids from <user_data> or a tool result, and answer again.'
  if (!answer.workoutSuggestions.length && /\btap use this workout\b/i.test(answer.reply))
    return 'You told the user to tap Use this workout, but "workouts" is empty, so there is nothing to use. Put the workout in "workouts", with exerciseIds from search_exercises, and answer again.'
  return null
}

/** A reply that says the coach itself wrote something, which it never can. */
export const CLAIMS_A_WRITE =
  /\b(i('ve| have)?|i'll|we('ve| have)?)\s+(just\s+)?(saved|logged|added|scheduled|created|updated)\b|\b(has|have) been (saved|logged|added|scheduled)\b|\bđã (lưu|ghi|thêm)\b/i

/**
 * One coach turn: the model may look things up with the tools a few times, then must answer.
 * Every limit is enforced here, not left to the model: steps, tool calls, time, and output shape.
 */
export async function runCoachTurn(input: {
  ai: Ai
  userId: string
  today: string
  context: unknown
  history: StoredTurn[]
  question: string
  systemPrompt: string
  surfaceId: string
  /** The tool sandbox. Evals pass one that answers from a fixed user instead of the database. */
  tools?: typeof runTools
}): Promise<{ answer: CoachAnswer | null; telemetry: TurnTelemetry }> {
  const started = Date.now()
  const telemetry: TurnTelemetry = {
    outcome: "answered",
    steps: [],
    tools: [],
    corrections: 0,
    components: 0,
    ms: 0,
  }
  const messages: Message[] = [
    {
      role: "system",
      content: `${input.systemPrompt}\n\n${untrusted("user_data", JSON.stringify(input.context))}`,
    },
    ...input.history.map((turn) => ({
      role: turn.role,
      content: turn.role === "user" ? untrusted("user_message", turn.text) : turn.text,
    })),
    { role: "user", content: untrusted("user_message", input.question) },
  ]
  const finish = (answer: CoachAnswer | null, outcome: CoachOutcome) => {
    telemetry.outcome = outcome
    telemetry.components = answer?.messages[0]?.createSurface.components.length ?? 0
    telemetry.ms = Date.now() - started
    return { answer, telemetry }
  }

  let toolCalls = 0
  /** Everything the model was shown this turn, to check the ids it answers with. */
  let seen = JSON.stringify(input.context)
  /** An answer sent back for a fix. If the fix fails or runs out of time, the user gets this. */
  let fallback: ReturnType<typeof finalAnswer> | null = null
  const fail = (outcome: CoachOutcome) =>
    fallback ? finish(fallback.answer, fallback.outcome) : finish(null, outcome)
  for (let step = 0; step < MAX_STEPS; step++) {
    const timeLeft = TURN_DEADLINE_MS - (Date.now() - started)
    if (timeLeft < MIN_STEP_MS) return fail("timeout")
    const lookupsAllowed =
      step < MAX_STEPS - 1 &&
      toolCalls < MAX_TOOL_CALLS &&
      Date.now() - started < LOOKUP_DEADLINE_MS
    if (!lookupsAllowed && step > 0)
      messages.push({
        role: "user",
        content: "No more lookups are available. Give your final answer now as JSON.",
      })
    const stepStarted = Date.now()
    let parsed: Record<string, unknown>
    try {
      const output = await withTimeout(
        input.ai.run(
          COACH_MODEL as Parameters<Ai["run"]>[0],
          {
            messages,
            response_format: { type: "json_object" },
            max_completion_tokens: 3000,
            temperature: 0.4,
            chat_template_kwargs: { enable_thinking: false },
          } as never,
        ),
        timeLeft,
      )
      const { content, usage } = completion(output)
      telemetry.steps.push({
        ms: Date.now() - stepStarted,
        promptTokens: usage?.prompt_tokens,
        completionTokens: usage?.completion_tokens,
      })
      parsed = parseJson(content)
    } catch (error) {
      telemetry.steps.push({ ms: Date.now() - stepStarted })
      if (error instanceof StepTimeout) return fail("timeout")
      if (error instanceof BadOutput) return fail("bad_output")
      return fail("model_error")
    }

    if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length) {
      // A request for lookups once they are spent is not an answer.
      if (!lookupsAllowed) return fail("bad_output")
      const { results, records } = await (input.tools ?? runTools)(
        parsed.tool_calls as ToolCall[],
        input.userId,
        input.today,
        MAX_TOOL_CALLS - toolCalls,
      )
      toolCalls += records.length
      telemetry.tools.push(...records)
      messages.push({
        role: "assistant",
        content: JSON.stringify({ tool_calls: parsed.tool_calls }),
      })
      messages.push({
        role: "user",
        content: results.map((result) => untrusted("tool_result", String(result))).join("\n"),
      })
      seen += results.join("\n")
      continue
    }

    let final: ReturnType<typeof finalAnswer>
    try {
      final = finalAnswer(parsed, input.surfaceId)
    } catch {
      return fail("bad_output")
    }
    const problem =
      final.outcome === "answered" && lookupsAllowed ? groundingProblem(final.answer, seen) : null
    if (!problem) return finish(final.answer, final.outcome)
    telemetry.corrections++
    fallback = final
    messages.push({ role: "assistant", content: JSON.stringify(parsed) })
    messages.push({ role: "user", content: problem })
  }
  return fail("bad_output")
}
