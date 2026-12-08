import { apiRequest } from "@/lib/api/client"

import { askCoach, COACH_TIMEOUT_MS } from "../coach-api"

jest.mock("@/lib/api/client", () => ({ apiRequest: jest.fn() }))

test("asks the coach with room for a slow plan", async () => {
  jest.mocked(apiRequest).mockResolvedValueOnce({ reply: "Hi", messages: [] })
  await askCoach({ history: [], date: "2026-12-08", message: "Plan my week" })
  expect(apiRequest).toHaveBeenCalledWith("/coach/chat", {
    method: "POST",
    body: { history: [], date: "2026-12-08", message: "Plan my week" },
    signal: undefined,
    timeoutMs: COACH_TIMEOUT_MS,
  })
  expect(COACH_TIMEOUT_MS).toBeGreaterThanOrEqual(45_000)
})
