import * as ImagePicker from "expo-image-picker"
import { Platform } from "react-native"

import { pickImage } from "@/features/camera/api/image-picker"

jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}))

afterEach(() => jest.clearAllMocks())

test("a camera pick asks for permission on native and returns the original photo", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest
    .mocked(ImagePicker.requestCameraPermissionsAsync)
    .mockResolvedValue({ granted: true } as never)
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://camera.jpg" }],
  } as never)

  await expect(pickImage(true)).resolves.toEqual({ uri: "file://camera.jpg" })
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith({
    mediaTypes: ["images"],
    quality: 1,
  })
})

test("a denied camera permission stops the pick with a settings hint", async () => {
  jest.replaceProperty(Platform, "OS", "android")
  jest
    .mocked(ImagePicker.requestCameraPermissionsAsync)
    .mockResolvedValue({ granted: false } as never)

  await expect(pickImage(true)).rejects.toThrow("Camera permission was denied")
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled()
})

test("on web the camera permission is not requested, but the camera still opens", async () => {
  jest.replaceProperty(Platform, "OS", "web")
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({
    canceled: false,
    assets: [{ uri: "blob:camera" }],
  } as never)

  const picked = await pickImage(true)
  expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled()
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(
    expect.objectContaining({ quality: 1 }),
  )
  expect(picked?.uri).toBe("blob:camera")
})

test("a cancelled library pick returns null without a photo", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({ canceled: true } as never)

  await expect(pickImage(false)).resolves.toBeNull()
})
