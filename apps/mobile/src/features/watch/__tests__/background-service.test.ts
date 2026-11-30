import type { watchService as WatchService } from "@/features/watch/background-service"

// Shared through `mock`-prefixed variables so the mocks survive jest.isolateModules.
let mockOS: "android" | "ios" = "ios"
const mockRequireOptionalNativeModule = jest.fn()
const start = jest.fn()
const stop = jest.fn()
const addListener = jest.fn()

jest.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockOS
    },
  },
}))
jest.mock("expo", () => ({
  requireOptionalNativeModule: (name: string) => mockRequireOptionalNativeModule(name),
}))

function loadService(os: "android" | "ios"): typeof WatchService {
  mockOS = os
  mockRequireOptionalNativeModule.mockReturnValue(
    os === "android" ? { start, stop, addListener } : null,
  )
  let service!: typeof WatchService
  jest.isolateModules(() => {
    service = require("@/features/watch/background-service").watchService
  })
  return service
}

afterEach(() => {
  jest.clearAllMocks()
})

test("on Android the watch link service starts, stops and reports ticks", () => {
  const service = loadService("android")
  expect(mockRequireOptionalNativeModule).toHaveBeenCalledWith("WatchLinkService")
  start.mockReturnValue(true)
  addListener.mockReturnValue({ remove: jest.fn() })

  expect(service.start()).toBe(true)
  expect(start).toHaveBeenCalledWith("Huawei Watch", "Keeping your watch in sync")

  const listener = jest.fn()
  service.onTick(listener)
  expect(addListener).toHaveBeenCalledWith("onTick", listener)

  service.stop()
  expect(stop).toHaveBeenCalled()
})

test("off Android there is no native service, so start reports false and calls do nothing", () => {
  const service = loadService("ios")
  expect(service.start()).toBe(false)
  expect(service.stop()).toBeUndefined()
  expect(service.onTick(jest.fn())).toBeUndefined()
  expect(start).not.toHaveBeenCalled()
})
