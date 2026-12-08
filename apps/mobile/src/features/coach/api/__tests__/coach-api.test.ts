import { apiRequest } from "@/lib/api/client"

import { askCoach, COACH_TIMEOUT_MS, dismissProposal, saveProposal } from "../coach-api"

jest.mock("@/lib/api/client", () => ({ apiRequest: jest.fn() }))

test("asks the coach with room for a slow plan", async () => {
  jest.mocked(apiRequest).mockResolvedValueOnce({ reply: "Hi", messages: [] })
  const body = {
    conversationId: "chat-1234abcd",
    turnId: "turn-1234abcd",
    date: "2026-12-08",
    message: "Plan my week",
  }
  await askCoach(body)
  expect(apiRequest).toHaveBeenCalledWith("/coach/chat", {
    method: "POST",
    body,
    signal: undefined,
    timeoutMs: COACH_TIMEOUT_MS,
  })
  expect(COACH_TIMEOUT_MS).toBeGreaterThanOrEqual(45_000)
})

test("saves or dismisses a suggestion by its id only", async () => {
  jest.mocked(apiRequest).mockResolvedValue({})
  await saveProposal("prop-1234abcd")
  await dismissProposal("prop-1234abcd")
  expect(apiRequest).toHaveBeenCalledWith("/coach/proposals/prop-1234abcd/save", {
    method: "POST",
  })
  expect(apiRequest).toHaveBeenCalledWith("/coach/proposals/prop-1234abcd/dismiss", {
    method: "POST",
  })
})
