import { fireEvent, render } from "@testing-library/react-native"
import { router } from "expo-router"

import { CoachEntryCard, entryPrompts } from "../components/coach-entry-card"

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))

beforeEach(() => jest.clearAllMocks())

test("the questions follow the user's day, most pressing first", () => {
  expect(entryPrompts({ kcalLeft: 1250, trainToday: true, injured: true })).toEqual([
    "How should I train around my injury?",
    "What should I train today?",
  ])
  expect(entryPrompts({ kcalLeft: 1250, trainToday: false, injured: false })).toEqual([
    "What should I eat with 1,250 kcal left?",
    "Am I on track this week?",
  ])
  expect(entryPrompts({ kcalLeft: -300, trainToday: false, injured: false })).toEqual([
    "How do I get back on track tomorrow?",
    "Am I on track this week?",
  ])
  expect(entryPrompts({ kcalLeft: null, trainToday: false, injured: false })).toEqual([
    "Am I on track this week?",
  ])
})

test("the box opens the chat, and a question opens it already asked", async () => {
  const screen = await render(<CoachEntryCard kcalLeft={500} trainToday={false} injured={false} />)
  await fireEvent.press(screen.getByRole("button", { name: "Ask the coach" }))
  expect(router.push).toHaveBeenLastCalledWith("/coach")
  await fireEvent.press(
    screen.getByRole("button", { name: "What should I eat with 500 kcal left?" }),
  )
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: "/coach",
    params: { ask: "What should I eat with 500 kcal left?" },
  })
})
