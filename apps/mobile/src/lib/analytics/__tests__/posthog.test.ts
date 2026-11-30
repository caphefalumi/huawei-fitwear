// Platform is read through a getter so each test can choose the OS without reloading react-native.
let mockOS: "ios" | "web" = "ios"
const mockPostHogInstances: unknown[] = []
const mockPostHogOptions: unknown[] = []
const mockCaptureException = jest.fn()
const mockLoggerInfo = jest.fn()
const mockLoggerWarn = jest.fn()

jest.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockOS
    },
  },
}))
jest.mock("posthog-react-native", () => ({
  __esModule: true,
  default: class {
    captureException = mockCaptureException
    logger = { info: mockLoggerInfo, warn: mockLoggerWarn }
    constructor(token: string, options: unknown) {
      mockPostHogInstances.push(token)
      mockPostHogOptions.push(options)
    }
  },
}))

function loadPostHog(env: { token?: string; host?: string }, os: "ios" | "web") {
  mockOS = os
  if (env.token === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN
  else process.env.EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN = env.token
  if (env.host === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_HOST
  else process.env.EXPO_PUBLIC_POSTHOG_HOST = env.host
  let module!: typeof import("@/lib/analytics/posthog")
  jest.isolateModules(() => {
    module = require("@/lib/analytics/posthog")
  })
  return module
}

const originalEnv = { ...process.env }

beforeEach(() => {
  mockPostHogInstances.length = 0
  mockPostHogOptions.length = 0
})

afterEach(() => {
  process.env = { ...originalEnv }
  jest.clearAllMocks()
  jest.restoreAllMocks()
})

test("a native build with a token and host creates the client with the app's options", () => {
  const module = loadPostHog({ token: "phc_test", host: "https://eu.example.test" }, "ios")

  expect(module.isPostHogConfigured).toBe(true)
  expect(module.posthog).toBeDefined()
  expect(mockPostHogInstances).toEqual(["phc_test"])
  expect(mockPostHogOptions[0]).toMatchObject({
    host: "https://eu.example.test",
    captureAppLifecycleEvents: true,
    logs: { serviceName: "huawei-fitwear-mobile" },
  })
})

test("exceptions and log lines are forwarded to the configured client", () => {
  const module = loadPostHog({ token: "phc_test", host: "https://eu.example.test" }, "ios")
  const cause = new Error("boom")

  module.captureException(cause)
  module.posthogLog.info("saved", { count: 2 })
  module.posthogLog.warn("slow", { ms: 900, cached: false })

  expect(mockCaptureException).toHaveBeenCalledWith(cause)
  expect(mockLoggerInfo).toHaveBeenCalledWith("saved", { count: 2 })
  expect(mockLoggerWarn).toHaveBeenCalledWith("slow", { ms: 900, cached: false })
})

test("without a token or host nothing is created and calls are silently dropped", () => {
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {})
  const module = loadPostHog({}, "ios")

  expect(module.isPostHogConfigured).toBe(false)
  expect(module.posthog).toBeUndefined()
  expect(mockPostHogInstances).toHaveLength(0)
  expect(() => module.captureException(new Error("ignored"))).not.toThrow()
  expect(() => module.posthogLog.info("ignored")).not.toThrow()
  expect(consoleError).not.toHaveBeenCalled()
})

test("a half-configured native build reports the missing variable in development", () => {
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {})
  const module = loadPostHog({ token: "phc_test" }, "ios")

  expect(module.isPostHogConfigured).toBe(false)
  expect(consoleError).toHaveBeenCalledWith(
    expect.objectContaining({
      message: expect.stringContaining("EXPO_PUBLIC_POSTHOG_HOST"),
    }),
  )
})

test("web never configures PostHog, even with credentials present", () => {
  const module = loadPostHog({ token: "phc_test", host: "https://eu.example.test" }, "web")
  expect(module.isPostHogConfigured).toBe(false)
  expect(module.posthog).toBeUndefined()
})
