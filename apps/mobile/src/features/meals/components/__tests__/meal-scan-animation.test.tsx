import { act, render } from "@testing-library/react-native"

import { MealScanAnimation, SCAN_STEP_MS, SCAN_STEPS } from "../meal-scan/meal-scan-animation"

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

test("walks through the scan steps and holds on the last one", async () => {
  const screen = await render(<MealScanAnimation />)
  expect(screen.getByTestId("meal-scan-step")).toHaveTextContent(SCAN_STEPS[0])

  await act(async () => jest.advanceTimersByTime(SCAN_STEP_MS))
  expect(screen.getByTestId("meal-scan-step")).toHaveTextContent(SCAN_STEPS[1])

  await act(async () => jest.advanceTimersByTime(SCAN_STEP_MS * (SCAN_STEPS.length + 3)))
  expect(screen.getByTestId("meal-scan-step")).toHaveTextContent(SCAN_STEPS.at(-1)!)
})

test("screen readers hear one steady label", async () => {
  const screen = await render(<MealScanAnimation />)
  expect(screen.getByLabelText("Analyzing your meal")).toBeTruthy()
})
