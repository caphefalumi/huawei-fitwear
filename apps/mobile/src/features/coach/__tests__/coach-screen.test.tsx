import { act, fireEvent, render } from "@testing-library/react-native"
import { useLocalSearchParams } from "expo-router"

import { posthog } from "@/lib/analytics/posthog"
import { ApiError } from "@/lib/api/client"
import { createQueryWrapper } from "@/test-utils/query-wrapper"

import {
  askCoach,
  deleteCoachChat,
  dismissProposal,
  fetchChart,
  fetchCoachChat,
  listCoachChats,
  type Chart,
  saveProposal,
  type MealProposal,
} from "../api/coach-api"
import { actionBubble, answerScrollY, CoachScreen, followUps } from "../screens/coach-screen"

jest.mock("../api/coach-api", () => ({
  CHART_METRICS: jest.requireActual("../api/coach-api").CHART_METRICS,
  CHART_RANGES: jest.requireActual("../api/coach-api").CHART_RANGES,
  fetchChart: jest.fn(),
  askCoach: jest.fn(),
  listCoachChats: jest.fn(),
  fetchCoachChat: jest.fn(),
  deleteCoachChat: jest.fn(),
  saveProposal: jest.fn(),
  dismissProposal: jest.fn(),
}))
jest.mock("@/features/meals", () => ({
  localDate: () => "2026-12-08",
  mealTypeLabel: (type: string) => type.charAt(0).toUpperCase() + type.slice(1),
  mealsQueryKeys: { all: (userId: string) => ["meals", userId] },
  MealPhoto: () => null,
}))
jest.mock("@/features/auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }))
jest.mock("expo-router", () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
}))
jest.mock("@/lib/analytics/posthog", () => ({ posthog: { capture: jest.fn() } }))
jest.mock("expo-crypto", () => {
  let next = 0
  return { randomUUID: () => `turn-${++next}` }
})
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
jest.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: require("react-native").View,
  useKeyboardState: () => false,
}))

const ask = jest.mocked(askCoach)
const plan = {
  conversationId: "chat-1",
  outcome: "answered" as const,
  proposals: [],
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
const lunch: MealProposal = {
  id: "prop-1",
  kind: "log_meal",
  status: "pending",
  date: "2026-12-09",
  mealType: "lunch",
  title: "Bún chả",
  items: [{ name: "Bún chả", grams: 400, kcal: 520 }],
  totals: { kcal: 520, proteinG: 30, carbsG: 60, fatG: 15 },
  photo: { kind: "food", url: "https://example.com/bun-cha.jpg", credit: "Jane Doe" },
  mealId: "meal-1",
}
const reply = (text: string, extra = {}) => ({
  conversationId: "chat-1",
  outcome: "answered" as const,
  reply: text,
  messages: [],
  proposals: [],
  ...extra,
})

const show = () => render(<CoachScreen />, { wrapper: createQueryWrapper() })

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(listCoachChats).mockResolvedValue({ conversations: [] })
  jest.mocked(useLocalSearchParams).mockReturnValue({})
})

test("a suggestion starts a chat, and its plan's buttons ask the next question in it", async () => {
  ask.mockResolvedValueOnce(plan).mockResolvedValueOnce(reply("Bench press, rows."))
  const screen = await show()
  await fireEvent.press(screen.getByRole("button", { name: "What should I train today?" }))
  await act(async () => {})
  expect(ask).toHaveBeenCalledWith(
    {
      conversationId: undefined,
      turnId: "turn-1",
      date: "2026-12-08",
      message: "What should I train today?",
    },
    expect.any(AbortSignal),
  )
  expect(screen.getByText("Here is your week.")).toBeTruthy()

  await fireEvent.press(screen.getByRole("button", { name: "Show exercises" }))
  await act(async () => {})
  const second = ask.mock.calls[1]![0]
  // The server keeps the chat: the app sends which chat, never its history.
  expect(second).not.toHaveProperty("history")
  expect(second).toMatchObject({ conversationId: "chat-1", turnId: "turn-2" })
  expect(second.action).toMatchObject({
    version: "1.0",
    action: { name: "show_day", sourceComponentId: "more", context: { day: "Monday" } },
  })
  expect(screen.getByText("Show exercises, Monday")).toBeTruthy()
  expect(screen.getByText("Bench press, rows.")).toBeTruthy()

  await fireEvent.press(screen.getByRole("button", { name: "Start a new chat" }))
  expect(screen.queryByText("Here is your week.")).toBeNull()
  expect(screen.getByRole("button", { name: "What should I eat tonight?" })).toBeTruthy()
})

test("a failed question is asked again with the same turn, so it's answered once", async () => {
  ask.mockRejectedValueOnce(new ApiError("down", 502)).mockResolvedValueOnce(reply("Drink water."))
  const screen = await show()
  await fireEvent.changeText(screen.getByLabelText("Ask the coach"), "A tip?")
  await fireEvent.press(screen.getByLabelText("Send to the coach"))
  await act(async () => {})
  expect(screen.getByText("Something went wrong on our end. Try again.")).toBeTruthy()
  // The failed question stays on screen, so the user can see what Try again asks.
  expect(screen.getByText("A tip?")).toBeTruthy()

  await fireEvent.press(screen.getByRole("button", { name: "Try again" }))
  await act(async () => {})
  expect(ask).toHaveBeenCalledTimes(2)
  expect(ask.mock.calls[1]![0].turnId).toBe(ask.mock.calls[0]![0].turnId)
  expect(screen.getByText("Drink water.")).toBeTruthy()
  expect(screen.getAllByText("A tip?")).toHaveLength(1)
})

test("a suggested meal is logged only when the user taps Save", async () => {
  ask.mockResolvedValueOnce(reply("Try this for lunch.", { proposals: [lunch] }))
  jest.mocked(saveProposal).mockResolvedValueOnce({
    id: "prop-1",
    status: "saved",
    mealId: "meal-1",
    date: "2026-12-09",
  })
  const screen = await show()
  await fireEvent.press(screen.getByRole("button", { name: "What should I eat tonight?" }))
  await act(async () => {})
  expect(screen.getByText("Bún chả")).toBeTruthy()
  expect(screen.getByText("Lunch, tomorrow")).toBeTruthy()
  expect(screen.getByText("Photo: Jane Doe")).toBeTruthy()
  expect(saveProposal).not.toHaveBeenCalled()

  await fireEvent.press(screen.getByRole("button", { name: "Save Bún chả as tomorrow's lunch" }))
  await act(async () => {})
  expect(saveProposal).toHaveBeenCalledWith("prop-1")
  expect(screen.getByText("✓ Saved to tomorrow's lunch")).toBeTruthy()
  expect(dismissProposal).not.toHaveBeenCalled()
})

test("a suggestion can be turned down, and nothing is saved", async () => {
  ask.mockResolvedValueOnce(reply("Try this.", { proposals: [lunch] }))
  jest.mocked(dismissProposal).mockResolvedValueOnce({ id: "prop-1", status: "dismissed" })
  const screen = await show()
  await fireEvent.press(screen.getByRole("button", { name: "What should I eat tonight?" }))
  await act(async () => {})
  await fireEvent.press(screen.getByRole("button", { name: "Don't save Bún chả" }))
  await act(async () => {})
  expect(saveProposal).not.toHaveBeenCalled()
  expect(screen.getByText("Not saved: Bún chả")).toBeTruthy()
})

test("an old chat opens with its suggestions as the user left them, and deleting asks first", async () => {
  jest.mocked(listCoachChats).mockResolvedValue({
    conversations: [{ id: "chat-9", title: "Dinner ideas", updatedAt: "2026-12-07T10:00:00Z" }],
  })
  jest.mocked(fetchCoachChat).mockResolvedValueOnce({
    id: "chat-9",
    title: "Dinner ideas",
    turns: [
      { turnId: "t1", role: "user", text: "Dinner ideas?" },
      {
        turnId: "t1",
        role: "assistant",
        answer: reply("Here you go.", { proposals: [{ ...lunch, status: "saved" }] }),
      },
    ],
  })
  const screen = await show()
  // The list loads after the first render; wait for it rather than for one tick.
  const row = await screen.findByRole("button", { name: /^Open chat: Dinner ideas, / })

  await fireEvent(row, "longPress")
  expect(screen.getByText("Delete this chat?")).toBeTruthy()
  await fireEvent.press(screen.getByText("Cancel"))
  expect(deleteCoachChat).not.toHaveBeenCalled()

  await fireEvent.press(screen.getByRole("button", { name: /^Open chat: Dinner ideas, / }))
  await act(async () => {})
  expect(screen.getByText("Here you go.")).toBeTruthy()
  expect(screen.getByText("✓ Saved to tomorrow's lunch")).toBeTruthy()
  ask.mockResolvedValueOnce(reply("Sure."))
  await fireEvent.changeText(screen.getByLabelText("Ask the coach"), "Another?")
  await fireEvent.press(screen.getByLabelText("Send to the coach"))
  await act(async () => {})
  expect(ask.mock.calls[0]![0]).toMatchObject({ conversationId: "chat-9" })
})

test("a full chat swaps the composer for a notice that asks the question in a new chat", async () => {
  ask.mockRejectedValueOnce(new ApiError("This chat is full. Start a new chat to keep going.", 409))
  const screen = await show()
  await fireEvent.press(screen.getByRole("button", { name: "Am I on track this week?" }))
  await act(async () => {})

  // No error and no Try again: the notice explains, and there is no box left that could only fail.
  expect(screen.getByText("This chat is full")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  expect(screen.queryByLabelText("Ask the coach")).toBeNull()
  // The question was never asked, so it waits in the notice rather than in the chat.
  expect(screen.getAllByText("Am I on track this week?")).toHaveLength(1)

  ask.mockResolvedValueOnce(reply("Yes, mostly.", { conversationId: "chat-2" }))
  await fireEvent.press(
    screen.getByRole("button", { name: 'Ask "Am I on track this week?" in a new chat' }),
  )
  await act(async () => {})
  // The same question goes to a new chat, under a new turn.
  expect(ask.mock.calls[1]![0]).toMatchObject({
    conversationId: undefined,
    message: "Am I on track this week?",
  })
  expect(ask.mock.calls[1]![0].turnId).not.toBe(ask.mock.calls[0]![0].turnId)
  expect(screen.getAllByText("Am I on track this week?")).toHaveLength(1)
  expect(screen.getByText("Yes, mostly.")).toBeTruthy()
  expect(screen.queryByText("This chat is full")).toBeNull()
  expect(screen.getByLabelText("Ask the coach")).toBeTruthy()
})

test("a chat reopened at its limit shows the notice at once", async () => {
  jest.mocked(listCoachChats).mockResolvedValue({
    conversations: [{ id: "chat-9", title: "Long chat", updatedAt: "2026-12-07T10:00:00Z" }],
  })
  jest.mocked(fetchCoachChat).mockResolvedValueOnce({
    id: "chat-9",
    title: "Long chat",
    turns: Array.from({ length: 40 }, (_, index) => [
      { turnId: `t${index}`, role: "user" as const, text: `Question ${index}` },
      { turnId: `t${index}`, role: "assistant" as const, answer: reply(`Answer ${index}`) },
    ]).flat(),
  })
  const screen = await show()
  await fireEvent.press(await screen.findByRole("button", { name: /^Open chat: Long chat, / }))
  await act(async () => {})
  expect(screen.getByText("This chat is full")).toBeTruthy()
  expect(screen.queryByLabelText("Ask the coach")).toBeNull()

  await fireEvent.press(screen.getAllByRole("button", { name: "Start a new chat" }).at(-1)!)
  expect(screen.queryByText("This chat is full")).toBeNull()
  expect(screen.getByText("What can I help with?")).toBeTruthy()
  expect(ask).not.toHaveBeenCalled()
})

test("an hour's limit says why in the server's words, with no Try again", async () => {
  const why =
    "Many of your recent questions were ones I can't help with. Please try again later, about your workouts, meals or habits."
  ask.mockRejectedValueOnce(new ApiError(why, 429, "refusal_limited"))
  const screen = await show()
  await fireEvent.press(screen.getByRole("button", { name: "Am I on track this week?" }))
  await act(async () => {})
  expect(screen.getByText(why)).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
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
  expect(tap("View exercises", { day: "Monday", count: 3 })).toBe("View exercises, Monday")
  expect(tap("Monday's exercises", { day: "Monday" })).toBe("Monday's exercises")
  expect(tap("", { day: "Friday", workout: "Full Body C", note: "x".repeat(60) })).toBe(
    "show_day, Friday, Full Body C",
  )
})

test("a chart changed with its chips is the one the next question talks about", async () => {
  const weight: Chart = {
    metric: "weight",
    title: "Body weight",
    unit: "kg",
    kind: "line",
    days: 14,
    points: [{ date: "2026-12-08", value: 72.4 }],
    average: 72.4,
    goal: null,
  }
  ask
    .mockResolvedValueOnce(reply("Here is your weight.", { charts: [weight] }))
    .mockResolvedValueOnce(reply("Here it is over 90 days."))
  jest.mocked(fetchChart).mockResolvedValueOnce({ ...weight, days: 30 })
  const screen = await show()
  await fireEvent.changeText(screen.getByLabelText("Ask the coach"), "Show my weight")
  await fireEvent.press(screen.getByLabelText("Send to the coach"))
  await act(async () => {})
  // The first question has no chart to point at.
  expect(ask.mock.calls[0]![0]).not.toHaveProperty("charts")

  await fireEvent.press(screen.getByText("30 days"))
  await act(async () => {})
  await fireEvent.changeText(screen.getByLabelText("Ask the coach"), "Make it longer")
  await fireEvent.press(screen.getByLabelText("Send to the coach"))
  await act(async () => {})
  expect(ask.mock.calls[1]![0]).toMatchObject({ charts: [{ metric: "weight", days: 30 }] })
})

test("deleting a chat from its row removes it once confirmed", async () => {
  jest.mocked(listCoachChats).mockResolvedValueOnce({
    conversations: [{ id: "chat-9", title: "Dinner ideas", updatedAt: "2026-12-07T10:00:00Z" }],
  })
  jest.mocked(deleteCoachChat).mockResolvedValueOnce({ success: true })
  const screen = await show()
  const row = await screen.findByRole("button", { name: /^Open chat: Dinner ideas, / })
  await fireEvent(row, "accessibilityAction", { nativeEvent: { actionName: "delete" } })
  await fireEvent.press(screen.getByText("Delete"))
  await act(async () => {})
  expect(deleteCoachChat).toHaveBeenCalledWith("chat-9")
  expect(screen.queryByRole("button", { name: /^Open chat: Dinner ideas, / })).toBeNull()
})

test("a question tapped on Home is asked once on arrival", async () => {
  jest.mocked(useLocalSearchParams).mockReturnValue({ ask: "What should I train today?" })
  ask.mockResolvedValueOnce(reply("Upper body."))
  const screen = await show()
  await act(async () => {})
  expect(ask).toHaveBeenCalledTimes(1)
  expect(ask.mock.calls[0]![0]).toMatchObject({ message: "What should I train today?" })
  expect(screen.getByText("Upper body.")).toBeTruthy()
})

test("Stop gives the question back to the composer and keeps the chat usable", async () => {
  ask.mockImplementationOnce(
    (_body, signal) =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      ),
  )
  const screen = await show()
  await fireEvent.changeText(screen.getByLabelText("Ask the coach"), "Dinner ideas?")
  await fireEvent.press(screen.getByLabelText("Send to the coach"))
  expect(screen.getByText("Dinner ideas?")).toBeTruthy()

  await fireEvent.press(screen.getByLabelText("Stop the answer"))
  await act(async () => {})
  expect(screen.getByLabelText("Ask the coach").props.value).toBe("Dinner ideas?")
  expect(screen.queryByText("Try again")).toBeNull()
  expect(screen.getByLabelText("Send to the coach")).toBeTruthy()
})

test("an answer can be rated, and follow-ups ask the next question", async () => {
  ask.mockResolvedValueOnce(reply("Eat more protein.")).mockResolvedValueOnce(reply("Sure."))
  const screen = await show()
  await fireEvent.press(screen.getByRole("button", { name: "Am I on track this week?" }))
  await act(async () => {})

  await fireEvent.press(screen.getByRole("button", { name: "Good answer" }))
  expect(posthog?.capture).toHaveBeenCalledWith("coach_feedback", {
    rating: "up",
    conversationId: "chat-1",
    // The question's own ID, as the server logs it.
    turnId: ask.mock.calls[0]![0].turnId,
  })
  expect(screen.getByText("Thanks for the feedback")).toBeTruthy()

  // The question already asked is not offered again.
  expect(screen.queryByRole("button", { name: "Am I on track this week?" })).toBeNull()
  await fireEvent.press(screen.getByRole("button", { name: "What should I eat tonight?" }))
  await act(async () => {})
  expect(ask.mock.calls[1]![0]).toMatchObject({
    conversationId: "chat-1",
    message: "What should I eat tonight?",
  })
})

test("follow-ups tweak a pending suggestion, and refusals get none", () => {
  const meal = { id: "a", role: "assistant" as const, text: "", proposals: [lunch] }
  expect(followUps(meal, [])).toEqual(["Make it higher in protein", "Something quicker to make"])
  expect(followUps({ ...meal, outcome: "off_topic" }, [])).toEqual([])
  expect(followUps({ ...meal, proposals: [] }, ["What should I eat tonight?"])).toEqual([
    "Plan tomorrow's meals from what I usually eat",
    "How much protein do I still need today?",
  ])
})

test("a new answer scrolls its question to the top, not past it", () => {
  expect(answerScrollY(300, 356)).toBe(288)
  // A question not laid out yet falls back to the answer's first line.
  expect(answerScrollY(undefined, 356)).toBe(344)
  expect(answerScrollY(4, 60)).toBe(0)
})
