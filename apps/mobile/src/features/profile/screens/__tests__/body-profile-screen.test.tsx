import { fireEvent, render } from "@testing-library/react-native"
import { router } from "expo-router"

import { useAuth } from "@/features/auth"
import { useHealth } from "@/features/health"
import { BodyProfileScreen } from "@/features/profile/screens/body-profile-screen"

import { useProfileEditor } from "../../components/use-profile-editor"

jest.mock("expo-router", () => ({ router: { back: jest.fn() } }))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock("@/features/auth", () => ({ useAuth: jest.fn() }))
jest.mock("@/features/health", () => ({ useHealth: jest.fn() }))
jest.mock("../../components/use-profile-editor", () => ({ useProfileEditor: jest.fn() }))
jest.mock("../../components/sheets", () => {
  const { Text } = jest.requireActual("react-native")
  const stub = (name: string) => () => <Text>{`${name} sheet`}</Text>
  return {
    BirthdateSheet: stub("Birthdate"),
    HeightSheet: stub("Height"),
    WeightSheet: stub("Weight"),
    SexSheet: stub("Sex"),
    GoalSheet: stub("Goal"),
    ActivitySheet: stub("Activity"),
    TargetWeightSheet: stub("Target"),
  }
})

const setOpenSheet = jest.fn()

function healthState(overrides: Record<string, unknown> = {}) {
  return {
    weightKg: 72.44,
    heightCm: 180,
    sex: "Male",
    plan: { goal: "Build muscle", activity: "Moderate", sessions: 4, targetWeightKg: null },
    loading: false,
    error: null,
    refresh: jest.fn(),
    refreshing: false,
    ...overrides,
  }
}

beforeEach(() => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ user: { birthDate: "1995-03-02" }, offline: false } as never)
  jest.mocked(useHealth).mockReturnValue(healthState() as never)
  jest.mocked(useProfileEditor).mockReturnValue({
    openSheet: null,
    setOpenSheet,
    savedMessage: null,
    editorProps: {},
  } as never)
})

afterEach(() => jest.clearAllMocks())

test("shows the current body measurements and goal", async () => {
  const screen = await render(<BodyProfileScreen />)
  expect(screen.getByText("72.4 kg")).toBeTruthy()
  expect(screen.getByText("180 cm")).toBeTruthy()
  expect(screen.getByText("Build muscle")).toBeTruthy()
  expect(screen.getByText("Male")).toBeTruthy()
  expect(screen.getByText("Not set")).toBeTruthy()
})

test("weight shows a loading state while health data loads", async () => {
  jest.mocked(useHealth).mockReturnValue(healthState({ weightKg: null, loading: true }) as never)
  const screen = await render(<BodyProfileScreen />)
  expect(screen.getByText("Loading")).toBeTruthy()
})

test("weight shows unavailable when offline without a saved value", async () => {
  jest.mocked(useAuth).mockReturnValue({ user: null, offline: true } as never)
  jest.mocked(useHealth).mockReturnValue(healthState({ weightKg: null, loading: false }) as never)
  const screen = await render(<BodyProfileScreen />)
  expect(screen.getByText("Unavailable offline")).toBeTruthy()
})

test("tapping a row opens its editor sheet", async () => {
  const screen = await render(<BodyProfileScreen />)
  await fireEvent.press(screen.getByText("Weight"))
  await fireEvent.press(screen.getByText("Target weight"))
  expect(setOpenSheet).toHaveBeenCalledWith("weight")
  expect(setOpenSheet).toHaveBeenCalledWith("target")
})

test("the open editor sheet is the only one rendered", async () => {
  jest.mocked(useProfileEditor).mockReturnValue({
    openSheet: "height",
    setOpenSheet,
    savedMessage: "Saved",
    editorProps: {},
  } as never)
  const screen = await render(<BodyProfileScreen />)
  expect(screen.getByText("Height sheet")).toBeTruthy()
  expect(screen.queryByText("Weight sheet")).toBeNull()
  expect(screen.getByText("Saved")).toBeTruthy()
})

test("the back header returns to the profile", async () => {
  const screen = await render(<BodyProfileScreen />)
  await fireEvent.press(screen.getByText("Profile"))
  expect(router.back).toHaveBeenCalled()
})
