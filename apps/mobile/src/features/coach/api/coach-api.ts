import type { MealType } from "@/features/meals"
import { apiRequest } from "@/lib/api/client"

import type { A2uiActionMessage, CreateSurfaceMessage } from "../a2ui/types"

export type ProposalPhoto =
  | { kind: "meal"; mealId: string; imageUrl: string }
  | { kind: "food"; url: string; credit: string | null }

/** A meal the coach suggests. Nothing is logged until the user taps Save on its card. */
export type MealProposal = {
  id: string
  kind: "log_meal"
  status: "pending" | "saved" | "dismissed"
  date: string
  mealType: MealType
  title: string
  items: { name: string; grams: number; kcal: number }[]
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number }
  photo: ProposalPhoto | null
  mealId: string
}

/** A workout the coach suggests. Nothing changes until the user taps Use this workout. */
export type WorkoutProposal = {
  id: string
  kind: "use_workout"
  status: "pending" | "saved" | "dismissed"
  title: string
  minutes: number
  sets: number
  exercises: {
    id: string
    name: string
    muscleGroup: string
    sets: number
    reps: number
    unit: "reps" | "seconds"
    restSeconds: number
  }[]
}

export type Proposal = MealProposal | WorkoutProposal

export type CoachOutcome =
  | "answered"
  | "off_topic"
  | "unsafe"
  | "self_harm"
  | "leak"
  | "bad_output"
  | "model_error"
  | "timeout"

export const CHART_METRICS = [
  { metric: "calories", label: "Calories" },
  { metric: "protein", label: "Protein" },
  { metric: "weight", label: "Weight" },
  { metric: "workout_volume", label: "Volume" },
  { metric: "workout_sets", label: "Sets" },
] as const
export type ChartMetric = (typeof CHART_METRICS)[number]["metric"]
export const CHART_RANGES = [7, 14, 30, 90] as const

/** A chart the server drew from the user's own logs. */
export type Chart = {
  metric: ChartMetric
  title: string
  unit: string
  kind: "bar" | "line"
  days: number
  points: { date: string; value: number | null }[]
  average: number | null
  goal: number | null
}

export type CoachAnswer = {
  reply: string
  messages: CreateSurfaceMessage[]
  proposals: Proposal[]
  /** Absent in chats saved before charts existed. */
  charts?: Chart[]
  outcome: CoachOutcome
}
export type CoachReply = CoachAnswer & { conversationId: string }

export type CoachRequest = {
  /** Leave out to start a new chat. */
  conversationId?: string
  /** One per question, sent again on a retry so the server answers it once. */
  turnId: string
  /** The phone's date, so "today" is the user's day. */
  date: string
  /** The latest charts as the user left them, so "make it 90 days" changes the right one. */
  charts?: { metric: ChartMetric; days: number }[]
} & ({ message: string; action?: never } | { action: A2uiActionMessage; message?: never })

export type CoachChatSummary = { id: string; title: string; updatedAt: string }
export type CoachChat = {
  id: string
  title: string
  turns: (
    | { turnId: string; role: "user"; text: string }
    | { turnId: string; role: "assistant"; answer: CoachAnswer }
  )[]
}

/** A week's plan took 18 s from Workers AI in testing, past the usual 12 s request timeout. */
export const COACH_TIMEOUT_MS = 60_000

export function askCoach(body: CoachRequest, signal?: AbortSignal) {
  return apiRequest<CoachReply>("/coach/chat", {
    method: "POST",
    body,
    signal,
    timeoutMs: COACH_TIMEOUT_MS,
  })
}

export function fetchChart(metric: ChartMetric, days: number, date: string, signal?: AbortSignal) {
  return apiRequest<Chart>(`/coach/charts/${metric}?days=${days}&date=${date}`, { signal })
}

export function listCoachChats(signal?: AbortSignal) {
  return apiRequest<{ conversations: CoachChatSummary[] }>("/coach/conversations", { signal })
}

export function fetchCoachChat(id: string, signal?: AbortSignal) {
  return apiRequest<CoachChat>(`/coach/conversations/${encodeURIComponent(id)}`, { signal })
}

export function deleteCoachChat(id: string) {
  return apiRequest<{ success: boolean }>(`/coach/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
}

/** Logs a suggested meal or hands back a suggested workout. The user's tap is the confirmation. */
export function saveProposal(id: string) {
  return apiRequest<
    | { id: string; status: "saved"; mealId: string; date: string }
    | { id: string; status: "saved"; workout: Omit<WorkoutProposal, "id" | "kind" | "status"> }
  >(`/coach/proposals/${encodeURIComponent(id)}/save`, { method: "POST" })
}

export function dismissProposal(id: string) {
  return apiRequest<{ id: string; status: "dismissed" }>(
    `/coach/proposals/${encodeURIComponent(id)}/dismiss`,
    { method: "POST" },
  )
}
