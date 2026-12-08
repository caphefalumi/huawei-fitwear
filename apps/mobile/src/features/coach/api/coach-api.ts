import { apiRequest } from "@/lib/api/client"

import type { A2uiActionMessage, CreateSurfaceMessage } from "../a2ui/types"

export type CoachTurn = { role: "user" | "assistant"; text: string }
export type CoachReply = { reply: string; messages: CreateSurfaceMessage[] }

export type CoachRequest = {
  history: CoachTurn[]
  /** The phone's date, so "today" is the user's day. */
  date: string
} & ({ message: string; action?: never } | { action: A2uiActionMessage; message?: never })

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
