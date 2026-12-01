import { act, fireEvent, render } from "@testing-library/react-native"
import * as SplashScreen from "expo-splash-screen"

import { AnimatedSplashOverlay } from "@/components/animated-icon"

const mockCallbacks: ((finished: boolean) => void)[] = []

jest.mock("expo-image", () => {
  const { View: RNView } = jest.requireActual("react-native")
  return {
    Image: (props: Record<string, unknown>) => <RNView testID="splash-logo" {...props} />,
  }
})
jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn() }))
jest.mock("react-native-worklets", () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}))
jest.mock("react-native-reanimated", () => {
  const { View: RNView } = jest.requireActual("react-native")
  class Keyframe {
    duration() {
      return this
    }
    withCallback(callback: (finished: boolean) => void) {
      mockCallbacks.push(callback)
      return this
    }
  }
  return {
    __esModule: true,
    default: { View: RNView },
    Keyframe,
    Easing: { elastic: () => 0 },
  }
})

afterEach(() => {
  mockCallbacks.length = 0
  jest.clearAllMocks()
})

test("the splash holds the logo, hides the native splash, then starts the animation", async () => {
  jest.mocked(SplashScreen.hideAsync).mockResolvedValue(undefined)
  const screen = await render(<AnimatedSplashOverlay />)

  expect(screen.getByTestId("splash-logo")).toBeTruthy()
  expect(mockCallbacks).toHaveLength(0)

  await act(async () => {
    await fireEvent(screen.getByTestId("splash-logo").parent!, "layout")
  })

  expect(SplashScreen.hideAsync).toHaveBeenCalled()
  expect(mockCallbacks).toHaveLength(1)
})

test("when the entrance animation finishes the overlay is removed", async () => {
  jest.mocked(SplashScreen.hideAsync).mockResolvedValue(undefined)
  const screen = await render(<AnimatedSplashOverlay />)
  await act(async () => {
    await fireEvent(screen.getByTestId("splash-logo").parent!, "layout")
  })

  await act(async () => {
    mockCallbacks[0](true)
  })

  expect(screen.toJSON()).toBeNull()
})

test("an unfinished animation keeps the overlay visible", async () => {
  jest.mocked(SplashScreen.hideAsync).mockResolvedValue(undefined)
  const screen = await render(<AnimatedSplashOverlay />)
  await act(async () => {
    await fireEvent(screen.getByTestId("splash-logo").parent!, "layout")
  })

  await act(async () => {
    mockCallbacks[0](false)
  })

  expect(screen.getByTestId("splash-logo")).toBeTruthy()
})
