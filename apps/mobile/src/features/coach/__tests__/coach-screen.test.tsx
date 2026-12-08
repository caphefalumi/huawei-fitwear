import { act, fireEvent, render } from "@testing-library/react-native"

import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { ApiError } from "@/lib/api/client"

import { askCoach } from "../api/coach-api"
import { actionBubble, CoachScreen } from "../screens/coach-screen"

jest.mock("../api/coach-api", () => ({ askCoach: jest.fn() }))
jest.mock("@/features/meals", () => ({ localDate: () => "2026-12-08" }))
jest.mock("expo-router", () => ({ router: { back: jest.fn(), push: jest.fn() } }))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
jest.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: require("react-native").View,
}))

const ask = jest.mocked(askCoach)
const plan = {
  reply: "Here is your week.",
  messages: [
    {
      version: "1.0" as const,
      createSurface: {
        surfaceId: "coach-1",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [
          { id: "root", component: "Column" as const, children: ["day", "more"] },
          { id: "day", component: "Text" as const, text: "**Monday** · Upper body" },
          {
            id: "more",
            component: "Button" as const,
            child: "more_label",
            action: { event: { name: "show_day", context: { day: "Monday" } } },
          },
          { id: "more_label", component: "Text" as const, text: "Show exercises" },
        ],
        dataModel: {},
      },
    },
  ],
}

beforeEach(() => {
  ask.mockReset()
  useDeveloperMode.setState({ enabled: true, features: { testError: false, coach: true } })
})
afterAll(() =>
  useDeveloperMode.setState({ enabled: false, features: { testError: false, coach: false } }),
)

test("stays closed unless AI coach is on in developer options", async () => {
  useDeveloperMode.setState({ enabled: true, features: { testError: false, coach: false } })
  const screen = await render(<CoachScreen />)
  expect(
    screen.getByText("Turn on AI coach in Settings, Developer options to try it."),
  ).toBeTruthy()
  expect(screen.queryByLabelText("Ask the coach")).toBeNull()
})

test("a suggestion asks the coach, and its plan's buttons ask the next question", async () => {
  ask
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ reply: "Bench press, rows, shoulder press.", messages: [] })
  const screen = await render(<CoachScreen />)
  await fireEvent.press(screen.getByRole("button", { name: "Plan my workouts this week" }))
  await act(async () => {})
  expect(ask).toHaveBeenCalledWith(
    { history: [], date: "2026-12-08", message: "Plan my workouts this week" },
    expect.any(AbortSignal),
  )
  expect(screen.getByText("Here is your week.")).toBeTruthy()
  expect(screen.getByText("Monday")).toBeTruthy()

  await fireEvent.press(screen.getByRole("button", { name: "Show exercises" }))
  await act(async () => {})
  const second = ask.mock.calls[1]![0]
  expect(second.history).toEqual([
    { role: "user", text: "Plan my workouts this week" },
    { role: "assistant", text: "Here is your week.\n**Monday** · Upper body\nShow exercises" },
  ])
  expect(second.action).toMatchObject({
    version: "1.0",
    action: { name: "show_day", sourceComponentId: "more", context: { day: "Monday" } },
  })
  expect(screen.getByText("Show exercises · Monday")).toBeTruthy()
  expect(screen.getByText("Bench press, rows, shoulder press.")).toBeTruthy()
})

test("a failed question can be asked again", async () => {
  ask
    .mockRejectedValueOnce(new ApiError("down", 502))
    .mockResolvedValueOnce({ reply: "Drink water.", messages: [] })
  const screen = await render(<CoachScreen />)
  await fireEvent.changeText(screen.getByLabelText("Ask the coach"), "A tip?")
  await fireEvent.press(screen.getByLabelText("Send to the coach"))
  await act(async () => {})
  expect(screen.getByText("Something went wrong on our end. Try again.")).toBeTruthy()

  await fireEvent.press(screen.getByRole("button", { name: "Try again" }))
  await act(async () => {})
  expect(ask).toHaveBeenCalledTimes(2)
  expect(ask.mock.calls[1]![0]).toMatchObject({ history: [], message: "A tip?" })
  expect(screen.getByText("Drink water.")).toBeTruthy()
  expect(screen.getAllByText("A tip?")).toHaveLength(1)
})

test("a tapped button's bubble names what the label leaves out", () => {
  const tap = (userMessage: string, context: Record<string, string | number>) =>
    actionBubble({
      version: "1.0",
      action: {
        name: "show_day",
        surfaceId: "s",
        sourceComponentId: "b",
        timestamp: "t",
        userMessage,
        context,
      },
    })
  expect(tap("View exercises", { day: "Monday", count: 3 })).toBe("View exercises · Monday")
  expect(tap("Monday's exercises", { day: "Monday" })).toBe("Monday's exercises")
  expect(tap("", { day: "Friday", workout: "Full Body C", note: "x".repeat(60) })).toBe(
    "show_day · Friday · Full Body C",
  )
})
