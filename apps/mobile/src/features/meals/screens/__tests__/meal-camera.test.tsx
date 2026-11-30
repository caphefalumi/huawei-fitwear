import { renderHook } from "@testing-library/react-native"
import * as ImagePicker from "expo-image-picker"

// Jest resolves platform files first, so load the fallback file by its explicit name.
const { useMealCamera } =
  require("@/features/meals/screens/meal-camera.tsx") as typeof import("@/features/meals/screens/meal-camera")

jest.mock("expo-image-picker", () => ({ launchCameraAsync: jest.fn() }))

const options = {
  active: true,
  scan: false,
  onBarcode: jest.fn(),
  onError: jest.fn(),
  style: {},
}

afterEach(() => jest.clearAllMocks())

test("the fallback camera reports itself available and returns the photo uri", async () => {
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://plate.jpg" }],
  } as never)

  const { result } = await renderHook(() => useMealCamera(options))
  expect(result.current.cameraGranted).toBe(true)
  expect(result.current.cameraAvailable).toBe(true)
  expect(result.current.preview).toBeNull()

  await expect(result.current.takePhoto()).resolves.toBe("file://plate.jpg")
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith({ mediaTypes: ["images"] })
})

test("a cancelled capture resolves to null", async () => {
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: true } as never)
  const { result } = await renderHook(() => useMealCamera(options))
  await expect(result.current.takePhoto()).resolves.toBeNull()
})
