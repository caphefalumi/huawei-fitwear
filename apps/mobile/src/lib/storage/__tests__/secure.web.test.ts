import { secureStorage, sessionStorage } from "@/lib/storage/secure.web"

const KEY = "fitwear.session-token"

// A plain in-memory stand-in so the test does not depend on the Jest environment providing a DOM.
const originalWindow = globalThis.window
const memory = new Map<string, string>()
const fakeLocalStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
}

beforeEach(() => {
  memory.clear()
  Object.defineProperty(globalThis, "window", {
    value: { localStorage: fakeLocalStorage },
    configurable: true,
    writable: true,
  })
})

afterAll(() => {
  Object.defineProperty(globalThis, "window", {
    value: originalWindow,
    configurable: true,
    writable: true,
  })
})

test("the web token lives in localStorage", async () => {
  expect(await secureStorage.getToken()).toBeNull()

  await secureStorage.setToken("web-token")
  expect(memory.get(KEY)).toBe("web-token")
  expect(await secureStorage.getToken()).toBe("web-token")

  await secureStorage.clearToken()
  expect(memory.has(KEY)).toBe(false)
  expect(await secureStorage.getToken()).toBeNull()
})

test("sessionStorage is the same store as secureStorage", () => {
  expect(sessionStorage).toBe(secureStorage)
})

test("without a window the token reads as null and clearing does nothing", async () => {
  Object.defineProperty(globalThis, "window", {
    value: undefined,
    configurable: true,
    writable: true,
  })
  expect(await secureStorage.getToken()).toBeNull()
  await expect(secureStorage.clearToken()).resolves.toBeUndefined()
})
