import { render } from "@testing-library/react-native"

import { HeartRateSummaryCard } from "../heart-rate-summary-card"

const T0 = 1_764_320_000_000
const body = { weightKg: 80, birthDate: "1996-01-01", gender: "male" as const }
const readings = (seconds: number, bpm: (second: number) => number): [number, number][] =>
  Array.from({ length: seconds }, (_, second) => [T0 + second * 1000, bpm(second)])

test("shows nothing when the watch sent too few readings", async () => {
  const screen = await render(
    <HeartRateSummaryCard
      samples={readings(10, () => 140)}
      startedAt={T0}
      completedAt={T0 + 10_000}
      body={body}
    />,
  )
  expect(screen.toJSON()).toBeNull()
})

test("sums up the heart rate, the energy and the recovery of a workout", async () => {
  // Up to 170 over a minute, then back down to 120 over two more.
  const samples = readings(180, (s) => (s < 60 ? 100 + s * (70 / 60) : 170 - (s - 60) * (50 / 120)))
  const screen = await render(
    <HeartRateSummaryCard
      samples={samples}
      startedAt={T0}
      completedAt={T0 + 180_000}
      body={body}
    />,
  )
  expect(screen.getByText("Heart rate")).toBeTruthy()
  expect(screen.getByText("Average")).toBeTruthy()
  expect(screen.getByText("170 bpm")).toBeTruthy()
  expect(screen.getByText(/^~\d+ kcal$/)).toBeTruthy()
  expect(screen.getByText(/^−\d+ bpm in 1 min$/)).toBeTruthy()
  expect(screen.getByText(/Energy is an estimate/)).toBeTruthy()
  expect(screen.getByLabelText(/^Heart rate\. Average \d+ bpm\. Peak 170 bpm/)).toBeTruthy()
})

test("leaves out the energy without a weight, and the recovery when the heart rate never fell", async () => {
  const screen = await render(
    <HeartRateSummaryCard
      samples={readings(120, () => 140)}
      startedAt={T0}
      completedAt={T0 + 120_000}
      body={{ ...body, weightKg: null }}
    />,
  )
  expect(screen.queryByText("Active energy")).toBeNull()
  expect(screen.queryByText("Best recovery")).toBeNull()
  expect(screen.getByText("Average")).toBeTruthy()
})
