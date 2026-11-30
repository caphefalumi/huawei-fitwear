import { fireEvent, render } from "@testing-library/react-native"
import { Animated } from "react-native"

import { WeightChart } from "@/features/home/components/weight-chart"

jest.mock("react-native-svg", () => {
  const { View: RNView, Text } = jest.requireActual("react-native")
  const shape = (name: string) => (props: Record<string, unknown>) => (
    <RNView testID={name} {...props} />
  )
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => <RNView testID="Svg" {...props} />,
    Circle: shape("Circle"),
    Line: shape("Line"),
    Polyline: shape("Polyline"),
    Text: ({ children }: { children: unknown }) => <Text>{children}</Text>,
  }
})

// Bars and the goal line animate on timers; the drawing is not under test, so the animations are stubbed.
beforeEach(() => {
  jest.spyOn(Animated, "timing").mockReturnValue({ start: jest.fn(), stop: jest.fn() } as never)
  jest.spyOn(Animated, "loop").mockReturnValue({ start: jest.fn(), stop: jest.fn() } as never)
})

afterEach(() => jest.clearAllMocks())

// The chart reports its width from its container; the SVG only appears after that.
async function layOutChart(screen: Awaited<ReturnType<typeof render>>, width = 300) {
  await fireEvent(screen.getByTestId("weight-chart"), "layout", {
    nativeEvent: { layout: { width, height: 124 } },
  })
}

test("with no logged weights it asks for the first one", async () => {
  const screen = await render(<WeightChart weights={[]} />)
  expect(screen.getByText("No weight logs yet")).toBeTruthy()
})

test("once laid out it draws the weight line through every logged point", async () => {
  const screen = await render(<WeightChart weights={[80, 79, 78.5]} />)
  expect(screen.queryByTestId("Polyline")).toBeNull()

  await layOutChart(screen)

  const line = screen.getByTestId("Polyline")
  expect(line.props.points.split(" ")).toHaveLength(3)
})

test("a goal near the logged weights is drawn on the chart and labelled", async () => {
  const screen = await render(<WeightChart weights={[80, 79]} goalKg={77} />)
  await layOutChart(screen)
  expect(screen.getByText("Goal 77.0")).toBeTruthy()
  expect(screen.getByTestId("Line")).toBeTruthy()
})

test("a goal far below the logged weights is pinned to the bottom with a down arrow", async () => {
  const screen = await render(<WeightChart weights={[80, 79]} goalKg={60} />)
  await layOutChart(screen)
  expect(screen.getByText("Goal 60.0 ↓")).toBeTruthy()
  expect(screen.queryByTestId("Line")).toBeNull()
})

test("a goal far above the logged weights is pinned to the top with an up arrow", async () => {
  const screen = await render(<WeightChart weights={[80, 79]} goalKg={100} />)
  await layOutChart(screen)
  expect(screen.getByText("Goal 100.0 ↑")).toBeTruthy()
  expect(screen.queryByTestId("Line")).toBeNull()
})
