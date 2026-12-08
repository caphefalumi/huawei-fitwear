import { fireEvent, render } from "@testing-library/react-native"
import * as Haptics from "expo-haptics"
import { useReducedMotion } from "react-native-reanimated"

import { Pet } from "../components/pet"

jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light" },
}))
jest.mock("react-native-reanimated", () => {
  const actual = jest.requireActual("react-native-reanimated")
  return { __esModule: true, ...actual, useReducedMotion: jest.fn(() => false) }
})

beforeEach(() => jest.clearAllMocks())

test("a pet that is not alive is a still picture with its stage and mood", async () => {
  const screen = await render(<Pet mood="waiting" stage="grown" size={26} />)
  const pet = screen.getByRole("image")
  expect(pet.props.accessibilityLabel).toBe("Grown voọc, waiting for you")
  expect(screen.queryByRole("button")).toBeNull()
})

test("a living pet hops when tapped, with a light haptic", async () => {
  const screen = await render(<Pet mood="happy" stage="legend" size={168} alive />)
  const pet = screen.getByRole("button", { name: "Legend voọc, happy" })
  expect(pet.props.accessibilityHint).toBe("Makes your voọc hop")
  fireEvent.press(pet)
  expect(Haptics.impactAsync).toHaveBeenCalledWith("light")
})

test("under Reduce Motion the pet stays still and is not a button", async () => {
  jest.mocked(useReducedMotion).mockReturnValue(true)
  const screen = await render(<Pet mood="happy" stage="baby" size={168} alive />)
  expect(screen.queryByRole("button")).toBeNull()
  expect(screen.getByRole("image").props.accessibilityLabel).toBe("Baby voọc, happy")
})
