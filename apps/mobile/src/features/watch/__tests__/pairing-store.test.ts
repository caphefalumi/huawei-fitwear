import * as Crypto from "expo-crypto"
import * as SecureStore from "expo-secure-store"
import { Platform } from "react-native"

import { phoneId, usePairing } from "@/features/watch/pairing.store"
import { captureException } from "@/lib/analytics/posthog"

jest.mock("expo-crypto", () => ({ randomUUID: jest.fn() }))
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}))
jest.mock("@/lib/analytics/posthog", () => ({ captureException: jest.fn() }))

const flush = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  usePairing.setState({ enabled: false, name: "", watchId: "" })
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null)
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined)
  jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined)
  jest.mocked(Crypto.randomUUID).mockReturnValue("phone-uuid")
  jest.replaceProperty(Platform, "OS", "ios")
})

afterEach(() => jest.clearAllMocks())

test("the watch name is kept in state and in secure storage on native", async () => {
  usePairing.getState().setName("Huawei Watch 5")
  expect(usePairing.getState().name).toBe("Huawei Watch 5")
  await flush()
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.name", "Huawei Watch 5")
})

test("setting the name on web does not touch secure storage", () => {
  jest.replaceProperty(Platform, "OS", "web")
  usePairing.getState().setName("Browser watch")
  expect(usePairing.getState().name).toBe("Browser watch")
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled()
})

test("a failed name save is reported without failing the app", async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("locked"))
  usePairing.getState().setName("Watch")
  await flush()
  expect(captureException).toHaveBeenCalledWith(expect.any(Error))
})

test("load restores the enabled flag, name and watch id saved earlier", async () => {
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key: string) => {
    const saved: Record<string, string> = {
      "watch.enabled": "1",
      "watch.name": "Huawei Watch 5",
      "watch.id": "watch-42",
    }
    return saved[key] ?? null
  })

  await usePairing.getState().load()

  expect(usePairing.getState()).toMatchObject({
    enabled: true,
    name: "Huawei Watch 5",
    watchId: "watch-42",
  })
})

test("load treats a missing or other enabled value as off", async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockImplementation(async (key: string) => (key === "watch.enabled" ? "0" : null))
  await usePairing.getState().load()
  expect(usePairing.getState().enabled).toBe(false)
  expect(usePairing.getState().name).toBe("")
})

test("a failed load is reported and leaves the state as it was", async () => {
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("keychain"))
  await usePairing.getState().load()
  expect(captureException).toHaveBeenCalledWith(expect.any(Error))
  expect(usePairing.getState().enabled).toBe(false)
})

test("load does nothing on web", async () => {
  jest.replaceProperty(Platform, "OS", "web")
  await usePairing.getState().load()
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled()
})

test("turning the watch on keeps the saved watch in place", () => {
  usePairing.setState({ watchId: "watch-42", name: "Watch" })
  usePairing.getState().setEnabled(true)
  expect(usePairing.getState()).toMatchObject({ enabled: true, watchId: "watch-42", name: "Watch" })
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled()
})

test("turning the watch off forgets it everywhere", async () => {
  usePairing.setState({ enabled: true, watchId: "watch-42", name: "Watch" })
  usePairing.getState().setEnabled(false)

  expect(usePairing.getState()).toMatchObject({ enabled: false, watchId: "", name: "" })
  await flush()
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.enabled")
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.name")
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("watch.id")
})

test("a failed forget is reported", async () => {
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error("locked"))
  usePairing.setState({ enabled: true })
  usePairing.getState().setEnabled(false)
  await flush()
  expect(captureException).toHaveBeenCalledWith(expect.any(Error))
})

test("remembering a watch stores the enabled flag and its id", async () => {
  usePairing.getState().remember("watch-7")
  expect(usePairing.getState().watchId).toBe("watch-7")
  await flush()
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.enabled", "1")
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.id", "watch-7")
})

test("remembering a watch on web only updates state", () => {
  jest.replaceProperty(Platform, "OS", "web")
  usePairing.getState().remember("watch-7")
  expect(usePairing.getState().watchId).toBe("watch-7")
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled()
})

test("the phone id is created once and then reused", async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(null)
  await expect(phoneId()).resolves.toBe("phone-uuid")
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("watch.phone-id", "phone-uuid")

  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce("stored-id")
  await expect(phoneId()).resolves.toBe("stored-id")
  expect(Crypto.randomUUID).toHaveBeenCalledTimes(1)
})
