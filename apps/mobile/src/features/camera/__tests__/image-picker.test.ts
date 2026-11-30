import { ImageManipulator, SaveFormat } from "expo-image-manipulator"
import * as ImagePicker from "expo-image-picker"
import { Platform } from "react-native"

import { pickImage, prepareMealImage } from "@/features/camera/api/image-picker"

jest.mock("expo-image-manipulator", () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { WEBP: "webp", JPEG: "jpeg" },
}))
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}))

const saveAsync = jest.fn()

beforeEach(() => {
  saveAsync.mockResolvedValue({ uri: "file://resized.webp", width: 1280, height: 960 })
  jest.mocked(ImageManipulator.manipulate).mockReturnValue({
    renderAsync: jest.fn().mockResolvedValue({ saveAsync }),
  } as unknown as ReturnType<typeof ImageManipulator.manipulate>)
})

afterEach(() => jest.clearAllMocks())

test("prepareMealImage resizes to 1280 px and saves as WebP", async () => {
  await expect(prepareMealImage("file://photo.heic")).resolves.toEqual({
    uri: "file://resized.webp",
    mimeType: "image/webp",
  })
  expect(ImageManipulator.manipulate).toHaveBeenCalledWith("file://photo.heic", { maxWidth: 1280 })
  expect(saveAsync).toHaveBeenCalledWith({ compress: 0.8, format: SaveFormat.WEBP })
})

test("a camera pick asks for permission on native and returns the converted image", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest
    .mocked(ImagePicker.requestCameraPermissionsAsync)
    .mockResolvedValue({ granted: true } as never)
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://camera.jpg" }],
  } as never)

  await expect(pickImage(true)).resolves.toEqual({
    uri: "file://resized.webp",
    mimeType: "image/webp",
    sourceUri: "file://camera.jpg",
  })
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith({
    mediaTypes: ["images"],
    quality: 1,
    allowsEditing: true,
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

  const picked = await pickImage(true, { allowsEditing: false })
  expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled()
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(
    expect.objectContaining({ allowsEditing: false }),
  )
  expect(picked?.sourceUri).toBe("blob:camera")
})

test("a cancelled library pick returns null without converting anything", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({ canceled: true } as never)

  await expect(pickImage(false)).resolves.toBeNull()
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled()
})
