import { fireEvent, render } from "@testing-library/react-native"
import { Animated } from "react-native"

import { TrainingActivityCard } from "@/features/home/components/training-activity-card"
import { formatTraining } from "@/features/home/utils/training-activity"

jest.mock("react-native-reanimated", () => ({ useReducedMotion: () => true }))

const bar = (key: string, label: string, seconds: number, extra = {}) => ({
  key,
  label,
  period: `Period ${label}`,
  seconds,
  sessions: seconds ? 1 : 0,
  current: false,
  ...extra,
})

function activity(overrides: Record<string, unknown> = {}) {
  return {
    bars: [
      bar("mon", "Mon", 3600),
      bar("tue", "Tue", 0),
      bar("wed", "Wed", 1800, { current: true }),
    ],
    totalSeconds: 5400,
    previousSeconds: 3600,
    sessions: 2,
    planSeconds: null,
    weeksOnPlan: { met: 1, total: 4 },
    ...overrides,
  } as never
}

// The bar grow-in animation runs on timers that would outlive each test; the bars are still rendered.
beforeEach(() => {
  jest.spyOn(Animated, "timing").mockReturnValue({ start: jest.fn(), stop: jest.fn() } as never)
})

afterEach(() => jest.clearAllMocks())

test("shows a loading note while activity loads", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity()} range="Week" status="loading" />,
  )
  expect(screen.getByText("Loading training activity…")).toBeTruthy()
  expect(screen.queryByText(formatTraining(5400))).toBeNull()
})

test("shows an unavailable note when the activity failed to load", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity()} range="Week" status="error" />,
  )
  expect(screen.getByText("Training data unavailable")).toBeTruthy()
})

test("the hero shows the total and the change against the previous period", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity()} range="Week" status="ready" />,
  )
  expect(screen.getByText(formatTraining(5400))).toBeTruthy()
  expect(screen.getByText(`+${formatTraining(1800)} vs previous week`)).toBeTruthy()
})

test("an unchanged total reads as the same as the previous period", async () => {
  const screen = await render(
    <TrainingActivityCard
      activity={activity({ previousSeconds: 5400 })}
      range="Month"
      status="ready"
    />,
  )
  expect(screen.getByText("Same as previous 30 days")).toBeTruthy()
})

test("a drop in training time is shown with a minus sign", async () => {
  const screen = await render(
    <TrainingActivityCard
      activity={activity({ previousSeconds: 7200 })}
      range="Week"
      status="ready"
    />,
  )
  expect(screen.getByText(`-${formatTraining(1800)} vs previous week`)).toBeTruthy()
})

test("with no previous period the comparison is hidden", async () => {
  const screen = await render(
    <TrainingActivityCard
      activity={activity({ previousSeconds: null })}
      range="Week"
      status="ready"
    />,
  )
  expect(screen.queryByText(/vs previous/)).toBeNull()
})

test("tapping a bar selects it and shows its details, and tapping again clears it", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity()} range="Week" status="ready" />,
  )
  expect(screen.getByText("Tap a bar for details.")).toBeTruthy()

  await fireEvent.press(screen.getByLabelText("Period Mon, 1 session, 1h 00m"))
  expect(screen.getByText(`Period Mon: 1 session, ${formatTraining(3600)}`)).toBeTruthy()

  await fireEvent.press(screen.getByLabelText("Period Mon, 1 session, 1h 00m"))
  expect(screen.getByText("Tap a bar for details.")).toBeTruthy()
})

test("the plan legend shows the weekly plan when one exists", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity({ planSeconds: 7200 })} range="Week" status="ready" />,
  )
  expect(screen.getByText(`Plan ${formatTraining(7200, true)} / week`)).toBeTruthy()
})

test("the plan legend is absent when there is no plan", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity()} range="Week" status="ready" />,
  )
  expect(screen.queryByText(/^Plan /)).toBeNull()
})

test("the stats show sessions, average length and weeks on plan", async () => {
  const screen = await render(
    <TrainingActivityCard activity={activity()} range="Week" status="ready" />,
  )
  expect(screen.getByLabelText("Sessions: 2")).toBeTruthy()
  expect(screen.getByLabelText(`Avg session: ${formatTraining(2700)}`)).toBeTruthy()
  expect(screen.getByLabelText("Weeks on plan: 1 of 4")).toBeTruthy()
})

test("with no weeks yet the weeks-on-plan stat is a dash", async () => {
  const screen = await render(
    <TrainingActivityCard
      activity={activity({ weeksOnPlan: { met: 0, total: 0 }, sessions: 0, totalSeconds: 0 })}
      range="Week"
      status="ready"
    />,
  )
  expect(screen.getByLabelText("Weeks on plan: -")).toBeTruthy()
  expect(screen.getByLabelText("Avg session: -")).toBeTruthy()
})
