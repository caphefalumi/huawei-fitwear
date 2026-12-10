import { fireEvent, render, screen } from "@testing-library/react-native"

import { fetchChart, type Chart } from "../api/coach-api"
import { ChartCard, describeDay } from "../components/chart-card"

jest.mock("../api/coach-api", () => ({
  ...jest.requireActual("../api/coach-api"),
  fetchChart: jest.fn(),
}))
jest.mock("@/features/meals", () => ({ localDate: () => "2026-12-10" }))

const protein: Chart = {
  metric: "protein",
  title: "Protein per day",
  unit: "g",
  kind: "bar",
  days: 7,
  points: [
    { date: "2026-12-04", value: 90 },
    { date: "2026-12-05", value: null },
    { date: "2026-12-06", value: 120 },
    { date: "2026-12-07", value: 100 },
    { date: "2026-12-08", value: 80 },
    { date: "2026-12-09", value: 110 },
    { date: "2026-12-10", value: 70 },
  ],
  average: 95,
  goal: 120,
}

const plot = () => screen.getByRole("adjustable", { name: "Protein per day, one day at a time" })

/** Lays the plot out 280 wide, so each of the 7 days is 40 wide. */
async function measured() {
  await fireEvent(plot(), "layout", { nativeEvent: { layout: { width: 280, height: 120 } } })
}

test("touching the chart shows that day, dragging moves along, and tapping it again lets go", async () => {
  await render(<ChartCard chart={protein} />)
  expect(screen.getByText("Avg 95 g")).toBeTruthy()

  await measured()
  // 280 wide over 7 days is 40 per day: x 90 is the third day.
  await fireEvent(plot(), "responderGrant", { nativeEvent: { locationX: 90 } })
  expect(screen.getByText(describeDay(protein, 2))).toBeTruthy()
  expect(screen.queryByText("Avg 95 g")).toBeNull()

  await fireEvent(plot(), "responderMove", { nativeEvent: { locationX: 50 } })
  expect(screen.getByText(/nothing logged$/)).toBeTruthy()

  await fireEvent(plot(), "responderGrant", { nativeEvent: { locationX: 50 } })
  expect(screen.getByText("Avg 95 g")).toBeTruthy()
})

test("a screen reader steps through the days one at a time", async () => {
  await render(<ChartCard chart={protein} />)
  await measured()
  await fireEvent(plot(), "accessibilityAction", { nativeEvent: { actionName: "increment" } })
  expect(plot().props.accessibilityValue.text).toBe(describeDay(protein, 0))
  await fireEvent(plot(), "accessibilityAction", { nativeEvent: { actionName: "increment" } })
  await fireEvent(plot(), "accessibilityAction", { nativeEvent: { actionName: "decrement" } })
  expect(plot().props.accessibilityValue.text).toBe(describeDay(protein, 0))
})

test("switching the range draws the new chart and tells the chat what is shown", async () => {
  const onShow = jest.fn()
  jest.mocked(fetchChart).mockResolvedValueOnce({ ...protein, days: 30 })
  await render(<ChartCard chart={protein} onShow={onShow} />)
  await fireEvent.press(screen.getByText("30 days"))
  expect(fetchChart).toHaveBeenCalledWith("protein", 30, "2026-12-10", expect.anything())
  expect(onShow).toHaveBeenCalledWith("protein", 30)
})

test("a range with nothing logged still shows its days and its buttons", async () => {
  const empty: Chart = {
    ...protein,
    points: protein.points.map((point) => ({ ...point, value: null })),
    average: null,
  }
  await render(<ChartCard chart={empty} />)
  expect(screen.getByText("Nothing logged in these days yet")).toBeTruthy()
  expect(screen.getByText("90 days")).toBeTruthy()
  await measured()
  await fireEvent(plot(), "responderGrant", { nativeEvent: { locationX: 10 } })
  expect(screen.getByText(/nothing logged$/)).toBeTruthy()
})
