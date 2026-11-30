import { ApiError } from "@/lib/api/client"
import { queryClient } from "@/lib/query/client"

const queries = queryClient.getDefaultOptions().queries!
const retry = queries.retry as (failureCount: number, error: unknown) => boolean
const retryDelay = queries.retryDelay as (attempt: number) => number

afterEach(() => jest.restoreAllMocks())

test("network-class and server errors are retried up to three times", () => {
  const network = new ApiError("offline", 0, "NETWORK_ERROR")
  const server = new ApiError("broken", 503)

  expect(retry(0, network)).toBe(true)
  expect(retry(2, server)).toBe(true)
  expect(retry(3, server)).toBe(false)
})

test("client errors and unknown errors that are not API errors decide by retryability", () => {
  expect(retry(0, new ApiError("missing", 404))).toBe(false)
  expect(retry(0, new Error("plain failure"))).toBe(true)
})

test("retry delay grows with each attempt, jitters by up to 250 ms, and is capped at 8 seconds", () => {
  jest.spyOn(Math, "random").mockReturnValue(0)
  expect(retryDelay(0)).toBe(750)
  expect(retryDelay(1)).toBe(1500)
  expect(retryDelay(10)).toBe(8000)

  jest.mocked(Math.random).mockReturnValue(0.99)
  expect(retryDelay(0)).toBe(997.5)
})

test("mutations never retry and queries keep data for the configured stale time", () => {
  expect(queryClient.getDefaultOptions().mutations?.retry).toBe(false)
  expect(queries.staleTime).toBe(30_000)
  expect(queries.gcTime).toBe(5 * 60_000)
  expect(queries.refetchOnReconnect).toBe(true)
})
