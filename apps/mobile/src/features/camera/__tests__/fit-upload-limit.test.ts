import { ImageManipulator } from "expo-image-manipulator"

import { fitUploadLimit, MAX_UPLOAD_BYTES } from "@/features/camera/api/fit-upload-limit"

let mockSize = 0
jest.mock("expo-file-system", () => ({
  File: class {
    get size() {
      return mockSize
    }
  },
}))
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: { manipulate: jest.fn() },
}))

const saveAsync = jest.fn(async () => ({ uri: "file://small.jpg" }))

beforeEach(() => {
  jest.mocked(ImageManipulator.manipulate).mockReturnValue({
    renderAsync: async () => ({ saveAsync }),
  } as never)
})
afterEach(() => jest.clearAllMocks())

test("a photo within the limit is uploaded untouched", async () => {
  mockSize = MAX_UPLOAD_BYTES
  await expect(fitUploadLimit("file://photo.heic")).resolves.toBe("file://photo.heic")
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled()
})

test("a photo over the limit is shrunk before upload", async () => {
  mockSize = MAX_UPLOAD_BYTES + 1
  await expect(fitUploadLimit("file://huge.heic")).resolves.toBe("file://small.jpg")
  expect(ImageManipulator.manipulate).toHaveBeenCalledWith("file://huge.heic", { maxWidth: 1280 })
  expect(saveAsync).toHaveBeenCalledWith({ compress: 0.9, format: "jpeg" })
})
