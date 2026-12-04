require("react-native-reanimated").setUpTests()

// The native keyboard module is not linked under Jest; sheets only need a plain View.
jest.mock("react-native-keyboard-controller", () => {
  const { View } = require("react-native")
  return { KeyboardAvoidingView: View }
})

// Gesture worklets require a native UI runtime; photo tests exercise viewer state, not touch input.
jest.mock("react-native-gesture-handler", () => {
  const { View } = require("react-native")
  return {
    GestureHandlerRootView: View,
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    usePanGesture: jest.fn(),
    usePinchGesture: jest.fn(),
    useSimultaneousGestures: jest.fn(),
  }
})

// Swipe rows need the native gesture runtime; Jest renders only the row, never the actions.
// The stand-in still applies the props check the real component runs in development
// (ReanimatedSwipeable.tsx, "dragOffsetFromRight should be non-positive"), so a value that
// crashes the app on a phone fails the tests too.
jest.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  __esModule: true,
  default: ({
    children,
    dragOffsetFromRight,
  }: {
    children: React.ReactNode
    dragOffsetFromRight?: number
  }) => {
    if ((dragOffsetFromRight ?? 0) > 0) {
      throw new Error("[react-native-gesture-handler] dragOffsetFromRight should be non-positive.")
    }
    return children
  },
  SwipeDirection: { LEFT: "left", RIGHT: "right" },
}))

// SQLite has no native module under Jest; Node's stands in.
jest.mock("expo-sqlite", () => require("./src/test-utils/sqlite").mockExpoSqlite())
