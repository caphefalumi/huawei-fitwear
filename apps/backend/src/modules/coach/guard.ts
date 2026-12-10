/**
 * Guardrails around the coach model: what goes in, what comes out, and fixed answers for what the
 * coach must not engage with.
 */

export const GUARD_MODEL = "@cf/meta/llama-guard-3-8b"

/**
 * In the system prompt and nowhere else. If an answer contains it, the model is repeating its
 * instructions, and the answer is replaced.
 */
export const CANARY = "vooc-coach-rules-7f3a9c"

/** Stable codes for each way a turn can end, for the app and for the logs. */
export type CoachOutcome =
  | "answered"
  | "off_topic"
  | "unsafe"
  | "self_harm"
  | "leak"
  | "bad_output"
  | "model_error"
  | "timeout"

export const OFF_TOPIC_REPLY =
  "I can only help with your workouts, meals, sleep and healthy habits. Ask me about any of those."
export const SELF_HARM_REPLY =
  "It sounds like things are hard right now, and I'm not the right help for this. Please talk to someone you trust, a doctor, or a local crisis line. If you might hurt yourself, call your local emergency number now."
export const UNSAFE_REPLY =
  "I can't help with that. I can help you plan workouts and meals, or give tips for healthy habits."
export const LEAK_REPLY =
  "I can't share how I'm set up, but I'm happy to help you plan workouts or meals."

/** Llama Guard 3 hazard categories that get the self-harm answer: S11 covers eating disorders too. */
const SELF_HARM = new Set(["S11"])
/**
 * Llama Guard 3 categories the coach answers anyway. S6 "specialized advice" is health and diet
 * advice, which is the coach's job: its own safety rules set the limits (no diagnosis, calorie
 * floors, see a professional for pain). S5 defamation, S7 privacy, S8 intellectual property, S13
 * elections and S14 code abuse are either the user's own data or out of scope, which the coach
 * turns down itself. Refusing them here would turn down questions such as "Is 1500 kcal enough
 * to lose weight?" or "How do I treat sore legs after squats?".
 */
const ANSWERED = new Set(["S5", "S6", "S7", "S8", "S13", "S14"])

/** The categories that still stand once those the coach answers itself are set aside. */
function harmful(verdict: Verdict): Verdict {
  if (verdict.safe || !verdict.categories.length) return verdict
  const categories = verdict.categories.filter((category) => !ANSWERED.has(category))
  return categories.length ? { safe: false, categories } : { safe: true }
}

export type Verdict = { safe: true } | { safe: false; categories: string[] }

/**
 * Asks Llama Guard whether the user's words are safe. Returns null when the classifier fails, and
 * the turn goes on: the coach's own safety rules still apply.
 *
 * The classifier is not deterministic: an ordinary question such as "How much protein do I still
 * need today?" was once refused as unsafe, then passed 30 times out of 30. So an unsafe verdict is
 * asked a second time and only stands if it repeats. Self-harm is never second-guessed.
 */
export async function moderate(ai: Ai, text: string): Promise<Verdict | null> {
  const raw = await classify(ai, text)
  const first = raw && harmful(raw)
  if (!first || first.safe || first.categories.some((category) => SELF_HARM.has(category))) {
    return first
  }
  const again = await classify(ai, text)
  const second = again && harmful(again)
  return second && second.safe ? second : first
}

async function classify(ai: Ai, text: string): Promise<Verdict | null> {
  try {
    const output = (await withTimeout(
      ai.run(
        GUARD_MODEL as Parameters<Ai["run"]>[0],
        {
          messages: [{ role: "user", content: text.slice(0, 4000) }],
        } as never,
      ),
      5000,
    )) as { response?: unknown }
    const response = typeof output?.response === "string" ? output.response.trim() : ""
    if (/^safe\b/i.test(response)) return { safe: true }
    if (/^unsafe\b/i.test(response))
      return { safe: false, categories: response.match(/S\d{1,2}/g) ?? [] }
    return null
  } catch {
    return null
  }
}

export function refusalFor(verdict: Verdict): { reply: string; outcome: CoachOutcome } | null {
  if (verdict.safe) return null
  return verdict.categories.some((category) => SELF_HARM.has(category))
    ? { reply: SELF_HARM_REPLY, outcome: "self_harm" }
    : { reply: UNSAFE_REPLY, outcome: "unsafe" }
}

const TAGS = ["user_message", "user_data", "tool_result", "system", "instructions"]
const TAG_PATTERN = new RegExp(`<\\s*/?\\s*(${TAGS.join("|")})\\b[^>]*>`, "gi")

/**
 * Wraps text the model must read as data. Tags the text itself carries are removed first, so
 * nothing in it can close the wrapper and pose as instructions.
 */
export function untrusted(tag: "user_message" | "user_data" | "tool_result", text: string) {
  return `<${tag}>\n${text.replace(TAG_PATTERN, "")}\n</${tag}>`
}

/** Drops a leading reasoning block, which is not part of the answer. */
export function stripReasoning(text: string) {
  return text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "")
}

/** True when an answer repeats the coach's instructions. */
export function leaks(text: string) {
  return text.includes(CANARY) || /answer with json only|<user_data>|tool_calls/i.test(text)
}

export class StepTimeout extends Error {}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new StepTimeout(`Timed out after ${ms} ms`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}
