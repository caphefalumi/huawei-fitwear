import * as SecureStore from "expo-secure-store"

import { secureStorage, sessionStorage } from "@/lib/storage/secure"

jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "whenUnlockedThisDeviceOnly",
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}))

test("the session token is read, written and removed from the keychain", async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue("token-1")
  await expect(secureStorage.getToken()).resolves.toBe("token-1")
  expect(SecureStore.getItemAsync).toHaveBeenCalledWith("fitwear.session-token")

  await secureStorage.setToken("token-2")
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("fitwear.session-token", "token-2", {
    keychainAccessible: "whenUnlockedThisDeviceOnly",
  })

  await secureStorage.clearToken()
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("fitwear.session-token")
})

test("sessionStorage is the same store as secureStorage", () => {
  expect(sessionStorage).toBe(secureStorage)
})
