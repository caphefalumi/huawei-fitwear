import { ApiError, apiRequest } from "@/lib/api/client"
import { flushOutbox, sendOrQueue, type PendingWrite } from "@/lib/offline/outbox"
import { clearOutboxRows, readOutboxRows } from "@/lib/storage/database"

jest.mock("@/lib/analytics/posthog", () => ({ captureException: jest.fn() }))
jest.mock("@/components/feedback/toast", () => ({ showToast: jest.fn() }))
jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn(),
}))

const request = jest.mocked(apiRequest)
const offline = () => new ApiError("No connection", 0, "NETWORK_ERROR")
const write = (id: string, extra?: Partial<PendingWrite>): PendingWrite => ({
  id,
  path: `/${id}`,
  method: "POST",
  label: "meal",
  ...extra,
})
const queue = (user: string, entry: PendingWrite) =>
  sendOrQueue(user, entry, () => Promise.reject(offline()))
const waiting = async (user = "a") => (await readOutboxRows(user)).map((row) => row.id)
const sentPaths = () => request.mock.calls.map(([path]) => path)

beforeEach(async () => {
  request.mockReset()
  await clearOutboxRows("a")
  await clearOutboxRows("b")
})

test("a write that reaches the server is not queued", async () => {
  await expect(sendOrQueue("a", write("one"), async () => 1)).resolves.toEqual({
    queued: false,
    result: 1,
  })
  expect(await waiting()).toEqual([])
})

test("a refused write fails now rather than waiting", async () => {
  const refused = () => Promise.reject(new ApiError("Bad", 400))
  await expect(sendOrQueue("a", write("one"), refused)).rejects.toThrow("Bad")
  expect(await waiting()).toEqual([])
})

test("writes made offline upload in order once the server answers", async () => {
  request.mockRejectedValue(offline())
  await queue("a", write("one"))
  await queue("a", write("two"))
  await flushOutbox("a")
  expect(await waiting()).toEqual(["one", "two"])

  request.mockReset()
  request.mockResolvedValue({})
  await flushOutbox("a")
  expect(sentPaths()).toEqual(["/one", "/two"])
  expect(await waiting()).toEqual([])
})

test("a new write waits behind one that has not uploaded", async () => {
  request.mockRejectedValue(offline())
  await queue("a", write("one"))
  const send = jest.fn(async () => 1)
  await expect(sendOrQueue("a", write("two"), send)).resolves.toEqual({ queued: true })
  expect(send).not.toHaveBeenCalled()
  expect(await waiting()).toEqual(["one", "two"])
})

test("the same change keeps only its newest value, for each account separately", async () => {
  request.mockRejectedValue(offline())
  await queue("a", write("weight", { body: 70 }))
  await queue("a", write("weight", { body: 71 }))
  await queue("b", write("weight", { body: 90 }))
  const rows = await readOutboxRows("a")
  expect(rows.map((row) => JSON.parse(row.payload).body)).toEqual([71])
  expect(await waiting("b")).toEqual(["weight"])
})

test("a refused upload is dropped; a server fault is kept; a repeated delete is done", async () => {
  request.mockRejectedValue(offline())
  await queue("a", write("gone", { method: "DELETE" }))
  await queue("a", write("bad"))
  await queue("a", write("later"))
  request.mockReset()
  request
    .mockRejectedValueOnce(new ApiError("Not found", 404))
    .mockRejectedValueOnce(new ApiError("Invalid", 400))
    .mockRejectedValueOnce(new ApiError("Server fault", 503))
  await flushOutbox("a")
  expect(await waiting()).toEqual(["later"])
})
