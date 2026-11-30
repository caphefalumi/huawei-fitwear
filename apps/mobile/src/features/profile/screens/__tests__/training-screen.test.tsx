import { fireEvent, render } from "@testing-library/react-native"
import { router } from "expo-router"

import { useHealth } from "@/features/health"
import { TrainingScreen } from "@/features/profile/screens/training-screen"
import { useActiveInjuries, useInjuries } from "@/features/recovery"
import { useLoads, usePlanPreferences } from "@/features/workout"

import { useProfileEditor } from "../../components/use-profile-editor"

jest.mock("expo-router", () => ({ router: { back: jest.fn(), push: jest.fn() } }))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock("@/features/health", () => ({ useHealth: jest.fn() }))
jest.mock("@/features/recovery", () => {
  const { Text } = jest.requireActual("react-native")
  return {
    PERIOD_AREA: "period",
    PeriodSheet: ({ onAdd }: { onAdd: (feeling: string) => void }) => (
      <Text onPress={() => onAdd("Cramps")}>Period sheet</Text>
    ),
    useActiveInjuries: jest.fn(),
    useInjuries: jest.fn(),
  }
})
jest.mock("@/features/workout", () => ({
  emphasisFor: jest.fn(() => "Balanced"),
  useLoads: jest.fn(),
  usePlanPreferences: jest.fn(),
}))
jest.mock("../../components/use-profile-editor", () => ({ useProfileEditor: jest.fn() }))
jest.mock("../../components/sheets", () => ({
  EmphasisSheet: () => null,
  ExperienceSheet: () => null,
  FrequencySheet: () => null,
  SessionLengthSheet: () => null,
}))

const addInjury = jest.fn()
const removeInjury = jest.fn()
const setOpenSheet = jest.fn()

function setup({ sex = "Male", injuries = [] as { area: string }[] } = {}) {
  jest.mocked(useHealth).mockReturnValue({
    sex,
    plan: { sessions: 3, targetWeightKg: null },
  } as never)
  jest.mocked(useActiveInjuries).mockReturnValue(injuries as never)
  jest
    .mocked(useInjuries)
    .mockImplementation((selector: unknown) =>
      (selector as (state: unknown) => unknown)({ add: addInjury, remove: removeInjury }),
    )
  jest.mocked(usePlanPreferences).mockReturnValue({
    minutes: 45,
    likes: ["Squat"],
    dislikes: [],
    emphasis: "chest",
    experience: "Intermediate",
  } as never)
  jest.mocked(useLoads).mockReturnValue({ level: "Intermediate" } as never)
  jest.mocked(useProfileEditor).mockReturnValue({
    openSheet: null,
    setOpenSheet,
    savedMessage: null,
    editorProps: {},
  } as never)
}

afterEach(() => jest.clearAllMocks())

test("shows the plan summary and preference counts", async () => {
  setup()
  const screen = await render(<TrainingScreen />)
  expect(screen.getByText("3 sessions/week")).toBeTruthy()
  expect(screen.getByText("45 min")).toBeTruthy()
  expect(screen.getByText("Balanced")).toBeTruthy()
  expect(screen.getByText("1 liked, 0 disliked")).toBeTruthy()
  expect(screen.getByText("None")).toBeTruthy()
})

test("the period recovery button does not appear for male profiles", async () => {
  setup({ sex: "Male" })
  const screen = await render(<TrainingScreen />)
  expect(screen.queryByText("I am in my period")).toBeNull()
})

test("the period recovery button appears for female profiles", async () => {
  setup({ sex: "Female" })
  const screen = await render(<TrainingScreen />)
  expect(screen.getByText("I am in my period")).toBeTruthy()
})

test("starting a period recovery period adds the injury entry from the sheet", async () => {
  setup({ sex: "Female" })
  const screen = await render(<TrainingScreen />)
  await fireEvent.press(screen.getByText("I am in my period"))
  await fireEvent.press(screen.getByText("Period sheet"))
  expect(addInjury).toHaveBeenCalledWith("period", "Cramps")
})

test("ending a period removes it instead of opening the sheet", async () => {
  setup({ sex: "Female", injuries: [{ area: "period" }] })
  const screen = await render(<TrainingScreen />)
  await fireEvent.press(screen.getByText("My period has ended"))
  expect(removeInjury).toHaveBeenCalledWith("period")
  expect(screen.queryByText("Period sheet")).toBeNull()
})

test("several injuries are counted and rows navigate to their screens", async () => {
  setup({ injuries: [{ area: "knee" }, { area: "wrist" }] })
  const screen = await render(<TrainingScreen />)
  expect(screen.getByText("2 active")).toBeTruthy()

  await fireEvent.press(screen.getByText("Injuries"))
  expect(router.push).toHaveBeenCalledWith("/injuries")
  await fireEvent.press(screen.getByText("Workout frequency"))
  expect(setOpenSheet).toHaveBeenCalledWith("frequency")
})
