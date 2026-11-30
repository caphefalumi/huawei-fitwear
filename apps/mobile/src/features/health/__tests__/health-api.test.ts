import { fetchWeights, putWeight } from "@/features/health/api/health-api"
import { apiRequest } from "@/lib/api/client"

jest.mock("@/lib/api/client", () => ({ apiRequest: jest.fn() }))

test("fetchWeights unwraps the weights list and forwards the abort signal", async () => {
  const weights = [{ id: "w1", loggedDate: "2026-11-01", weightKg: 72.5 }]
  jest.mocked(apiRequest).mockResolvedValueOnce({ weights })
  const controller = new AbortController()

  await expect(fetchWeights(controller.signal)).resolves.toEqual(weights)
  expect(apiRequest).toHaveBeenCalledWith("/health/weights", { signal: controller.signal })
})

test("putWeight sends the weight and date and unwraps the saved entry", async () => {
  const saved = { id: "w2", loggedDate: "2026-11-02", weightKg: 71.8 }
  jest.mocked(apiRequest).mockResolvedValueOnce({ weight: saved })

  await expect(putWeight(71.8, "2026-11-02")).resolves.toEqual(saved)
  expect(apiRequest).toHaveBeenCalledWith("/health/weight", {
    method: "PUT",
    body: { weightKg: 71.8, date: "2026-11-02" },
  })
})
