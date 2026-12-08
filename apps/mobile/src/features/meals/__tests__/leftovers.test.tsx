import { act, fireEvent, render, waitFor } from "@testing-library/react-native"
import { Text } from "react-native"

import { Button } from "@/components/ui"
import { pickImage } from "@/features/camera"
import { ApiError } from "@/lib/api/client"

import { estimateLeftovers, uploadMealPhoto } from "../api/meals-api"
import { eatenFromLeft, eatenItem, useLeftovers } from "../components/leftovers"
import { useMeals, type MealItem, type MealLog } from "../hooks/meals-hooks"

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: require("react-native").View,
}))
jest.mock("@/features/camera", () => ({ pickImage: jest.fn() }))
jest.mock("@/lib/analytics/posthog", () => ({
  captureException: jest.fn(),
  posthog: { capture: jest.fn() },
}))
jest.mock("../api/meals-api", () => ({
  estimateLeftovers: jest.fn(),
  uploadMealPhoto: jest.fn(),
}))
jest.mock("../hooks/meals-hooks", () => ({
  ...jest.requireActual("../hooks/meals-hooks"),
  useMeals: jest.fn(),
}))

const food = (id: string, name: string, detail: string, kcal: number): MealItem => ({
  id,
  name,
  detail,
  kcal,
  macros: { protein: 10, carbs: 40, fat: 6 },
  glyph: "wheat",
})
const rice = food("rice", "Cơm tấm", "200g", 260)
const soup = food("soup", "Canh chua", "300ml", 90)
const pork = food("pork", "Sườn nướng", "100g", 250)
const log = {
  id: "meal-1",
  items: [rice, soup, pork],
  loggedAt: new Date().toISOString(),
  leftoversImageUrl: null,
} as unknown as MealLog

const applyLeftovers = jest.fn(async () => undefined)

function Harness() {
  const leftovers = useLeftovers(log)
  return (
    <>
      <Button label="Log leftovers" onPress={() => void leftovers.start()} />
      {leftovers.error ? <Text>{leftovers.error}</Text> : null}
      {leftovers.sheet}
    </>
  )
}

beforeEach(() => {
  jest.mocked(useMeals).mockReturnValue({ applyLeftovers } as never)
  jest.mocked(pickImage).mockResolvedValue({ uri: "file:///after.jpg" })
  jest.mocked(uploadMealPhoto).mockResolvedValue("photo-after")
})
afterEach(() => jest.clearAllMocks())

test("rounds the estimate to the nearest quarter eaten, keeping items it could not judge", () => {
  expect(eatenFromLeft(0)).toBe("1")
  expect(eatenFromLeft(0.3)).toBe("0.75")
  expect(eatenFromLeft(0.5)).toBe("0.5")
  expect(eatenFromLeft(1)).toBe("0")
  expect(eatenFromLeft(null)).toBe("1")
  expect(eatenItem(rice, 0.5)).toMatchObject({ detail: "100g", kcal: 130 })
})

test("reviews the estimate, then saves only the items that changed", async () => {
  jest.mocked(estimateLeftovers).mockResolvedValue({
    items: [
      { id: "rice", left: 0.5 },
      { id: "soup", left: null },
      { id: "pork", left: 0.9 },
    ],
  })
  const screen = await render(<Harness />)
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Log leftovers" })))

  expect(estimateLeftovers).toHaveBeenCalledWith("meal-1", "photo-after")
  expect(screen.getByText("How much did you eat?")).toBeTruthy()
  expect(screen.getByText("100g of 200g · 130 kcal")).toBeTruthy()
  // No answer for the soup, so it stays as logged.
  expect(screen.getByText("300ml of 300ml · 90 kcal")).toBeTruthy()
  expect(screen.getByText("Not eaten, removed from the meal")).toBeTruthy()
  expect(screen.getByText("220 kcal eaten of 600 kcal served")).toBeTruthy()

  // The pork was mostly left, but the user ate a quarter of it.
  // Rows are in the meal's order, so the pork's choices are the third set.
  await fireEvent.press(screen.getAllByRole("radio", { name: "A quarter eaten" })[2])
  expect(screen.getByText("25g of 100g · 63 kcal")).toBeTruthy()

  await act(async () =>
    fireEvent.press(screen.getByRole("button", { name: "Update the meal with what you ate" })),
  )
  expect(applyLeftovers).toHaveBeenCalledWith("meal-1", "photo-after", [
    { id: "rice", eaten: 0.5 },
    { id: "pork", eaten: 0.25 },
  ])
})

test("won't save a meal where nothing was eaten", async () => {
  jest.mocked(estimateLeftovers).mockResolvedValue({
    items: log.items.map((item) => ({ id: item.id, left: 1 })),
  })
  const screen = await render(<Harness />)
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Log leftovers" })))
  expect(screen.getByText("Nothing eaten? Delete the meal instead.")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Update the meal with what you ate" })).toBeDisabled()
})

test("asks for another photo when it does not show the meal", async () => {
  jest.mocked(estimateLeftovers).mockResolvedValue({
    items: log.items.map((item) => ({ id: item.id, left: null })),
  })
  const screen = await render(<Harness />)
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Log leftovers" })))
  expect(
    screen.getByText("This photo doesn't seem to show the meal. Try again with the plate in view."),
  ).toBeTruthy()
  expect(screen.queryByText("How much did you eat?")).toBeNull()
})

test("explains a camera refusal and an unreadable photo in its own words", async () => {
  jest
    .mocked(pickImage)
    .mockRejectedValueOnce(
      new Error("Camera permission was denied. Allow camera access in settings."),
    )
  const screen = await render(<Harness />)
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Log leftovers" })))
  expect(
    screen.getByText("Camera permission was denied. Allow camera access in settings."),
  ).toBeTruthy()
  expect(uploadMealPhoto).not.toHaveBeenCalled()

  jest.mocked(estimateLeftovers).mockRejectedValueOnce(new ApiError("bad", 502))
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Log leftovers" })))
  await waitFor(() =>
    expect(
      screen.getByText(
        "Couldn't read the leftovers in this photo. Try another, or change the amounts by hand.",
      ),
    ).toBeTruthy(),
  )
})
