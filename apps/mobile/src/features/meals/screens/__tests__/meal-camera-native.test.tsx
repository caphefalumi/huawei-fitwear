import { renderHook } from "@testing-library/react-native"

import { useMealCamera } from "@/features/meals/screens/meal-camera.native"

const mockPermission = { current: { granted: false } as { granted: boolean } | null }
const mockRequestPermission = jest.fn()

jest.mock("expo-camera", () => {
  const { View } = jest.requireActual("react-native")
  return {
    CameraView: View,
    useCameraPermissions: () => [mockPermission.current, mockRequestPermission],
  }
})

const options = {
  active: true,
  scan: false,
  onBarcode: jest.fn(),
  onError: jest.fn(),
  style: {},
}

beforeEach(() => {
  mockPermission.current = { granted: false }
})

afterEach(() => jest.clearAllMocks())

test("without permission the camera is not shown and reports not granted", async () => {
  const { result } = await renderHook(() => useMealCamera(options))
  expect(result.current.cameraGranted).toBe(false)
  expect(result.current.preview).toBeNull()
  expect(result.current.requestPermission).toBe(mockRequestPermission)
})

test("with permission and an active screen the camera preview is rendered", async () => {
  mockPermission.current = { granted: true }
  const { result } = await renderHook(() => useMealCamera(options))
  expect(result.current.cameraGranted).toBe(true)
  expect(result.current.preview).not.toBeNull()
})

test("taking a photo before the camera is ready fails with a retry message", async () => {
  mockPermission.current = { granted: true }
  const { result } = await renderHook(() => useMealCamera(options))
  await expect(result.current.takePhoto()).rejects.toThrow("Camera is starting. Try again.")
})
