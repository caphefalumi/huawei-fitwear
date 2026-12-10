import { act, fireEvent, render, waitFor } from "@testing-library/react-native"
import * as Haptics from "expo-haptics"
import { router } from "expo-router"
import { type ReactNode } from "react"

import { pickImage } from "@/features/camera"
import { useMeals } from "@/features/meals"
import { MealCaptureScreen } from "@/features/meals/screens/capture-screen"
import { scanMealPhoto } from "@/features/meals/screens/scan-meal-photo"
import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { apiRequest } from "@/lib/api/client"
import { useDeviceFlags } from "@/lib/storage/device-flags"

const mockScanMealPhoto = jest.mocked(scanMealPhoto!)

const mockTakePicture = jest.fn()
const mockRequestPermission = jest.fn()
let mockCameraGranted = true
jest.mock("../screens/meal-camera", () => ({
  useMealCamera: (options: {
    active: boolean
    scan: boolean
    onBarcode: (data: string, compressed: boolean) => void
  }) => {
    const { View } = require("react-native")
    return {
      cameraGranted: mockCameraGranted,
      cameraAvailable: true,
      requestPermission: mockRequestPermission,
      takePhoto: mockTakePicture,
      preview:
        options.active && mockCameraGranted ? (
          <View
            testID="meal-capture-camera"
            onBarcodeScanned={options.scan ? options.onBarcode : undefined}
          />
        ) : null,
    }
  },
}))
// The phone's country is left out unless a test sets one.
const mockRegion = jest.fn((): string | undefined => undefined)
jest.mock("@/lib/locale/region", () => ({ deviceRegion: () => mockRegion() }))
jest.mock("../screens/scan-meal-photo", () => ({ scanMealPhoto: jest.fn() }))
jest.mock("@expo/ui", () => ({
  BottomSheet: ({ isPresented, children }: { isPresented: boolean; children: ReactNode }) =>
    isPresented ? children : null,
  RNHostView: ({ children }: { children: ReactNode }) => children,
}))
jest.mock("expo-symbols", () => ({
  SymbolView: require("react-native").View,
}))
jest.mock("expo-router", () => ({ router: { push: jest.fn(), back: jest.fn() } }))
jest.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }))
jest.mock("@/features/camera", () => ({ pickImage: jest.fn() }))
const mockUpload = jest.fn()
jest.mock("@/features/meals/api/meals-api", () => ({
  ...jest.requireActual("@/features/meals/api/meals-api"),
  uploadMealPhoto: (uri: string) => mockUpload(uri),
}))
jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn(),
}))
jest.mock("@/features/meals/hooks/meals-hooks", () => ({ useMeals: jest.fn() }))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success", Error: "error" },
}))
import { createQueryWrapper } from "@/test-utils/query-wrapper"
jest.mock("react-native-keyboard-controller", () => {
  const { View } = require("react-native")
  return { KeyboardAvoidingView: View }
})

const tipsSeen = () => useDeviceFlags.getState().flags?.mealCaptureTipsSeen === true
function mockMeals(seen: boolean) {
  useDeviceFlags.setState({ flags: seen ? { mealCaptureTipsSeen: true } : {} })
  jest.mocked(useMeals).mockReturnValue({
    setAnalysis: jest.fn(),
    setDraftPhoto: jest.fn(),
    items: [],
  } as never)
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(apiRequest).mockReset()
  mockUpload.mockReset().mockResolvedValue("photo-1")
  mockScanMealPhoto.mockReset().mockResolvedValue(null)
  mockCameraGranted = true
})

test("camera detects a barcode once, previews it, and waits for confirmation", async () => {
  mockMeals(true)
  jest.mocked(apiRequest).mockResolvedValueOnce({
    food: {
      id: "off-042100005264",
      name: "Packaged oats",
      servingUnit: "g",
      glyph: "wheat",
      caloriesPer100: 370,
      proteinPer100G: 13,
      carbsPer100G: 60,
      fatPer100G: 7,
    },
  })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  const camera = screen.getByTestId("meal-capture-camera")
  await act(async () => {
    const emitBarcode = camera.props.onBarcodeScanned
    await Promise.all([emitBarcode("04252614", true), emitBarcode("04252614", true)])
  })
  expect(apiRequest).toHaveBeenCalledTimes(1)
  expect(apiRequest).toHaveBeenCalledWith("/foods/barcode/042100005264", expect.any(Object))
  expect(screen.getByText("Packaged oats")).toBeTruthy()
  expect(router.push).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByText("Review product"))
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/review-item",
    params: {
      barcode: "042100005264",
      name: "Packaged oats",
      unit: "g",
      kcal: "370",
      protein: "13",
      carbs: "60",
      fat: "7",
    },
  })
})

test("a dismissed result does not reopen for the same barcode, and another code can use manual entry", async () => {
  mockMeals(true)
  jest.mocked(apiRequest).mockResolvedValue({ food: null })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  const scan = (data: string) =>
    fireEvent(screen.getByTestId("meal-capture-camera"), "barcodeScanned", data, false)
  await act(async () => {
    await scan("3017620422003")
  })
  await fireEvent.press(screen.getByLabelText("Dismiss barcode result"))
  await act(async () => {
    await scan("3017620422003")
  })
  expect(apiRequest).toHaveBeenCalledTimes(1)
  await act(async () => {
    await scan("3017620422004")
  })
  expect(screen.getByText("Product not found")).toBeTruthy()
  expect(screen.getByText("Scan nutrition label")).toBeTruthy()
  await fireEvent.press(screen.getByText("Enter nutrition manually"))
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/review-item",
    params: { barcode: "3017620422004" },
  })
})

test("a known gallery barcode with no nutrition shows the product and opens label recovery", async () => {
  mockMeals(true)
  jest.mocked(pickImage).mockResolvedValueOnce({
    uri: "file://label.jpg",
  })
  mockScanMealPhoto.mockResolvedValueOnce({
    value: "8934609206834",
    compressedUpc: false,
  })
  jest.mocked(apiRequest).mockResolvedValueOnce({
    food: null,
    product: { name: "Bánh Quy Quasure Light Hộp 140g", servingUnit: "g", per100: {} },
  })

  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  await screen.findByText("Barcode 8934609206834")
  expect(screen.getByText("Bánh Quy Quasure Light Hộp 140g")).toBeTruthy()
  expect(screen.queryByText(/0 kcal/)).toBeNull()
  expect(scanMealPhoto).toHaveBeenCalledWith("file://label.jpg", expect.anything())
  expect(apiRequest).toHaveBeenCalledTimes(1)
  expect(apiRequest).toHaveBeenCalledWith("/foods/barcode/8934609206834", expect.any(Object))
  await fireEvent.press(screen.getByText("Scan nutrition label"))
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/review-item",
    params: {
      barcode: "8934609206834",
      name: "Bánh Quy Quasure Light Hộp 140g",
      unit: "g",
      labelPhoto: "1",
    },
  })
})

test("scanning a barcode preserves numeric zero in product review", async () => {
  mockMeals(true)
  jest.mocked(apiRequest).mockResolvedValueOnce({
    food: null,
    product: {
      name: "Packaged snack",
      brand: "Example Brand",
      servingUnit: "g",
      per100: { kcal: 145, fat: 0 },
    },
  })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent(
    screen.getByTestId("meal-capture-camera"),
    "barcodeScanned",
    "1000000000001",
    false,
  )
  expect(await screen.findByText("Example Brand")).toBeTruthy()
  expect(apiRequest).toHaveBeenCalledWith("/foods/barcode/1000000000001", expect.any(Object))
  await fireEvent.press(screen.getByText("Enter nutrition manually"))
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/review-item",
    params: {
      barcode: "1000000000001",
      name: "Packaged snack",
      brand: "Example Brand",
      unit: "g",
      kcal: "145",
      fat: "0",
    },
  })
})

test("without camera permission, Capture offers photo-library scanning and manual meal entry, not typed barcodes", async () => {
  mockMeals(true)
  mockCameraGranted = false
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })

  expect(screen.getByLabelText("Choose from library")).toBeTruthy()
  expect(screen.queryByRole("button", { name: /type barcode|enter barcode/i })).toBeNull()
  await fireEvent.press(screen.getByRole("button", { name: "Enter meal manually" }))
  expect(router.push).toHaveBeenCalledWith("/meal")
})

test("retaking a photo ignores a barcode that finishes decoding late", async () => {
  mockMeals(true)
  jest.mocked(pickImage).mockResolvedValueOnce({
    uri: "file://meal.webp",
  })
  const { promise, resolve } = Promise.withResolvers<{ value: string; compressedUpc: boolean }>()
  mockScanMealPhoto.mockReturnValueOnce(promise)

  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  await screen.findByLabelText("Selected meal photo")
  await fireEvent.press(screen.getByLabelText("Retake photo"))
  await act(async () => resolve({ value: "8934609206834", compressedUpc: false }))
  expect(screen.getByTestId("meal-capture-camera")).toBeTruthy()
  expect(screen.queryByText("Barcode 8934609206834")).toBeNull()
  expect(apiRequest).not.toHaveBeenCalled()
})

test("a lookup error can retry the same barcode without scanning again", async () => {
  mockMeals(true)
  mockCameraGranted = false
  jest.mocked(pickImage).mockResolvedValueOnce({
    uri: "file://meal.webp",
  })
  mockScanMealPhoto.mockResolvedValueOnce({
    value: "8934609206834",
    compressedUpc: false,
  })
  jest
    .mocked(apiRequest)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ food: null })

  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  expect(await screen.findByText("Scan nutrition label")).toBeTruthy()
  expect(screen.getByText("Enter nutrition manually")).toBeTruthy()
  await fireEvent.press(await screen.findByText("Try again"))
  expect(await screen.findByText("Product not found")).toBeTruthy()
  expect(scanMealPhoto).toHaveBeenCalledTimes(1)
  expect(apiRequest).toHaveBeenCalledTimes(2)
})

test("first capture shows two tips and no longer shows the old intro or guideline label", async () => {
  mockMeals(false)
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })

  expect(screen.getByText("Capture your meal")).toBeTruthy()
  expect(screen.getByText("Add a ruler")).toBeTruthy()
  expect(screen.getByText("Shoot from above")).toBeTruthy()
  expect(screen.queryByText("Review & edit")).toBeNull()
  expect(screen.queryByText(/three quick tips/i)).toBeNull()
  expect(screen.queryByText(/guidelines/i)).toBeNull()
  expect(screen.getByText("1")).toBeTruthy()
  expect(screen.getByText("2")).toBeTruthy()
  expect(screen.queryByText("3")).toBeNull()
})

test.each(["Got it", "Close Capture your meal"])(
  "%s dismisses the tutorial for good",
  async (control) => {
    mockMeals(false)
    const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
    await fireEvent.press(
      control === "Got it" ? screen.getByText(control) : screen.getByLabelText(control),
    )
    expect(tipsSeen()).toBe(true)
    await screen.unmount()
    const again = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
    expect(again.queryByText("Add a ruler")).toBeNull()
  },
)

test("the tutorial stays hidden once it has been seen", async () => {
  mockMeals(true)
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  expect(screen.queryByText("Add a ruler")).toBeNull()
})

test("shutter captures photo -> preview shows and Analyze enables", async () => {
  mockMeals(true)
  mockTakePicture.mockResolvedValueOnce("file://meal.jpg")
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  expect(screen.queryByLabelText("Analyze photo")).toBeNull()
  await fireEvent.press(screen.getByLabelText("Take meal photo"))
  await screen.findByLabelText("Selected meal photo")
  expect(mockTakePicture).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText("Analyze photo").props.accessibilityState.disabled).toBe(false)
})

test("retake returns to live camera", async () => {
  mockMeals(true)
  mockTakePicture.mockResolvedValueOnce("file://meal.jpg")
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Take meal photo"))
  await screen.findByLabelText("Selected meal photo")
  await fireEvent.press(screen.getByLabelText("Retake photo"))
  expect(screen.queryByLabelText("Selected meal photo")).toBeNull()
  expect(screen.getByLabelText("Take meal photo")).toBeTruthy()
})

test("capture failure shows error and library path still works", async () => {
  mockMeals(true)
  mockTakePicture.mockRejectedValueOnce(new Error("Could not capture photo. Try again."))
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Take meal photo"))
  await screen.findByRole("alert")
  expect(scanMealPhoto).not.toHaveBeenCalled()
  jest.mocked(pickImage).mockResolvedValueOnce({
    uri: "file://meal.jpg",
  })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  expect(jest.mocked(pickImage)).toHaveBeenLastCalledWith(false)
  await screen.findByLabelText("Selected meal photo")
  expect(screen.queryByText(/Barcode \d/)).toBeNull()
  expect(apiRequest).not.toHaveBeenCalled()
})

test("denied permission shows request button and library fallback", async () => {
  mockMeals(true)
  mockCameraGranted = false
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  expect(screen.getByLabelText("Allow camera access")).toBeTruthy()
  await fireEvent.press(screen.getByLabelText("Allow camera access"))
  expect(mockRequestPermission).toHaveBeenCalled()
  jest.mocked(pickImage).mockResolvedValueOnce({
    uri: "file://meal.jpg",
  })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  await screen.findByLabelText("Selected meal photo")
})
test("description and Analyze appear only once there is a photo", async () => {
  mockMeals(true)
  mockTakePicture.mockResolvedValueOnce("file://meal.jpg")
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  expect(screen.queryByLabelText("Optional meal description")).toBeNull()
  await fireEvent.press(screen.getByLabelText("Take meal photo"))
  expect(await screen.findByLabelText("Optional meal description")).toBeTruthy()
  expect(screen.queryByLabelText("Take meal photo")).toBeNull()
})

test("Photo tips reopens the tutorial after it has been seen", async () => {
  mockMeals(true)
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Photo tips"))
  expect(screen.getByText("Add a ruler")).toBeTruthy()
  await fireEvent.press(screen.getByText("Got it"))
  await waitFor(() => expect(screen.queryByText("Add a ruler")).toBeNull())
})

test.each([
  [false, { photoId: "photo-1" }],
  [true, { photoId: "photo-1", developerMode: true }],
])("developer mode %s decides whether analysis may fall back", async (enabled, body) => {
  mockMeals(true)
  useDeveloperMode.setState({ enabled })
  jest.mocked(pickImage).mockResolvedValue({
    uri: "file://meal.webp",
  })
  jest
    .mocked(apiRequest)
    .mockResolvedValueOnce({ items: [{ foodName: "Rice" }], source: "detector" })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  await fireEvent.press(await screen.findByText("Analyze photo"))
  await act(async () => {})
  expect(apiRequest).toHaveBeenLastCalledWith("/meals/analyze", {
    method: "POST",
    body,
    timeoutMs: 60_000,
  })
  expect(router.push).toHaveBeenCalledWith("/meal")
  await act(async () => useDeveloperMode.setState({ enabled: false }))
})

test("an unfinished meal is shown with a way in, and does not block a new analysis", async () => {
  mockMeals(true)
  jest.mocked(useMeals).mockReturnValue({ ...jest.mocked(useMeals)(), items: [{}] } as never)
  jest.mocked(pickImage).mockResolvedValue({
    uri: "file://meal.webp",
  })
  jest.mocked(apiRequest).mockResolvedValueOnce({ items: [{ foodName: "Rice" }], source: "gemma" })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  expect(screen.getByText("Unfinished meal · 1 item")).toBeTruthy()
  await fireEvent.press(screen.getByLabelText("Review unfinished meal"))
  expect(router.push).toHaveBeenLastCalledWith("/meal")
  jest.mocked(router.push).mockClear()

  await fireEvent.press(screen.getByLabelText("Choose from library"))
  await fireEvent.press(await screen.findByText("Analyze photo"))
  expect(screen.getByText("Replace unfinished meal?")).toBeTruthy()
  await fireEvent.press(screen.getByText("Keep it"))
  expect(apiRequest).not.toHaveBeenCalled()

  await fireEvent.press(screen.getByText("Analyze photo"))
  await fireEvent.press(screen.getByText("Replace"))
  await act(async () => {})
  expect(router.push).toHaveBeenCalledWith("/meal")
})

test("the shutter shows progress and locks until the photo is ready", async () => {
  mockMeals(true)
  const { promise, resolve } = Promise.withResolvers<string>()
  mockTakePicture.mockReturnValueOnce(promise)
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  const press = fireEvent.press(screen.getByLabelText("Take meal photo"))
  expect(await screen.findByText("Hold still…")).toBeTruthy()
  expect(Haptics.impactAsync).toHaveBeenCalledWith("light")
  expect(screen.getByLabelText("Take meal photo").props.accessibilityState.disabled).toBe(true)
  resolve("file://meal.jpg")
  await press
  expect(await screen.findByLabelText("Selected meal photo")).toBeTruthy()
  expect(screen.queryByText("Hold still…")).toBeNull()
})

test("the photo starts uploading when chosen, and Analyze reuses that upload", async () => {
  mockMeals(true)
  jest.mocked(pickImage).mockResolvedValueOnce({ uri: "file://meal.jpg" })
  jest.mocked(apiRequest).mockResolvedValueOnce({ items: [{ foodName: "Rice" }] })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  expect(mockUpload).toHaveBeenCalledWith("file://meal.jpg")
  expect(apiRequest).not.toHaveBeenCalled()

  await fireEvent.press(await screen.findByText("Analyze photo"))
  await act(async () => {})
  expect(mockUpload).toHaveBeenCalledTimes(1)
  expect(router.push).toHaveBeenCalledWith("/meal")
})

test("a background upload that fails is retried by Analyze", async () => {
  mockMeals(true)
  mockUpload.mockRejectedValueOnce(new Error("offline"))
  jest.mocked(pickImage).mockResolvedValueOnce({ uri: "file://meal.jpg" })
  jest.mocked(apiRequest).mockResolvedValueOnce({ items: [{ foodName: "Rice" }] })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await fireEvent.press(screen.getByLabelText("Choose from library"))
  await act(async () => {})
  expect(screen.queryByRole("alert")).toBeNull()

  await fireEvent.press(screen.getByText("Analyze photo"))
  await act(async () => {})
  expect(mockUpload).toHaveBeenCalledTimes(2)
  expect(router.push).toHaveBeenCalledWith("/meal")
})

test("more angles of the meal are added, removed, capped at three and sent together", async () => {
  mockMeals(true)
  mockUpload.mockImplementation(async (uri: string) => `id-${uri.split("/").pop()}`)
  mockTakePicture
    .mockResolvedValueOnce("file://top.jpg")
    .mockResolvedValueOnce("file://side.jpg")
    .mockResolvedValueOnce("file://front.jpg")
    .mockResolvedValueOnce("file://back.jpg")
  jest.mocked(apiRequest).mockResolvedValueOnce({ items: [{ foodName: "Phở" }] })
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await act(async () => fireEvent.press(screen.getByLabelText("Take meal photo")))

  // Adding an angle opens the camera again and keeps the first photo.
  await fireEvent.press(screen.getByLabelText("Add a photo from another angle"))
  expect(screen.getByTestId("meal-capture-camera")).toBeTruthy()
  expect(screen.getByText("Frame the same meal from another side")).toBeTruthy()
  await fireEvent.press(screen.getByLabelText("Stop adding a photo"))
  expect(screen.getByLabelText("Selected meal photo")).toBeTruthy()
  expect(screen.queryByLabelText("Remove photo 2")).toBeNull()

  for (let added = 0; added < 2; added++) {
    await fireEvent.press(screen.getByLabelText("Add a photo from another angle"))
    await act(async () => fireEvent.press(screen.getByLabelText("Take meal photo")))
  }
  expect(screen.getByLabelText("Remove photo 3")).toBeTruthy()
  // Three photos is the most: the link goes away.
  expect(screen.queryByLabelText("Add a photo from another angle")).toBeNull()

  await fireEvent.press(screen.getByLabelText("Remove photo 2"))
  expect(screen.queryByLabelText("Remove photo 3")).toBeNull()
  await fireEvent.press(screen.getByLabelText("Add a photo from another angle"))
  await act(async () => fireEvent.press(screen.getByLabelText("Take meal photo")))

  await fireEvent.press(screen.getByText("Analyze photo"))
  await act(async () => {})
  expect(apiRequest).toHaveBeenCalledWith("/meals/analyze", {
    method: "POST",
    body: expect.objectContaining({
      photoId: "id-top.jpg",
      morePhotoIds: ["id-front.jpg", "id-back.jpg"],
    }),
    timeoutMs: 60_000,
  })
  expect(router.push).toHaveBeenCalledWith("/meal")
})

test("retake clears the extra angles too", async () => {
  mockMeals(true)
  mockTakePicture.mockResolvedValueOnce("file://top.jpg").mockResolvedValueOnce("file://side.jpg")
  const screen = await render(<MealCaptureScreen />, { wrapper: createQueryWrapper() })
  await act(async () => fireEvent.press(screen.getByLabelText("Take meal photo")))
  await fireEvent.press(screen.getByLabelText("Add a photo from another angle"))
  await act(async () => fireEvent.press(screen.getByLabelText("Take meal photo")))
  expect(screen.getByLabelText("Remove photo 2")).toBeTruthy()
  await fireEvent.press(screen.getByLabelText("Retake photo"))
  expect(screen.queryByLabelText("Remove photo 2")).toBeNull()
  expect(screen.getByTestId("meal-capture-camera")).toBeTruthy()
})
