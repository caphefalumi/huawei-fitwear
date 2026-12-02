import { fireEvent, render } from "@testing-library/react-native"

import { MealRow } from "@/features/meals/components/meal-row"

jest.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  __esModule: true,
  // Render both action panes so their handlers can be pressed without a native gesture.
  default: ({
    children,
    renderLeftActions,
    renderRightActions,
  }: {
    children: React.ReactNode
    renderLeftActions: (...args: unknown[]) => React.ReactNode
    renderRightActions: (...args: unknown[]) => React.ReactNode
  }) => {
    const methods = { close: jest.fn() }
    return (
      <>
        {renderLeftActions({}, {}, methods)}
        {renderRightActions({}, {}, methods)}
        {children}
      </>
    )
  },
}))
jest.mock("expo-symbols", () => ({ SymbolView: () => null }))

const item = {
  id: "item-1",
  name: "Grilled chicken",
  detail: "150 g",
  kcal: 248,
  glyph: "meat",
  macros: { protein: 46, carbs: 0, fat: 5 },
} as never

async function setup(overrides: Partial<Parameters<typeof MealRow>[0]> = {}) {
  const handlers = { onPress: jest.fn(), onEdit: jest.fn(), onDelete: jest.fn() }
  const screen = await render(<MealRow item={item} last={false} {...handlers} {...overrides} />)
  return { screen, ...handlers }
}

afterEach(() => jest.clearAllMocks())

test("shows the food name, calories, portion and macros", async () => {
  const { screen } = await setup()
  expect(screen.getByText("Grilled chicken")).toBeTruthy()
  expect(screen.getByText("248 kcal")).toBeTruthy()
  expect(screen.getByText("150 g")).toBeTruthy()
  expect(screen.getByText("Protein 46g · Carbs 0g · Fat 5g")).toBeTruthy()
})

test("the row exposes a full summary and opens food options when tapped", async () => {
  const { screen, onPress } = await setup()
  const row = screen.getByLabelText(
    "Grilled chicken, 150 g, 248 kilocalories, protein 46 grams, carbs 0 grams, fat 5 grams",
  )
  await fireEvent.press(row)
  expect(onPress).toHaveBeenCalledTimes(1)
})

test("the Edit and Delete actions run their handlers", async () => {
  const { screen, onEdit, onDelete } = await setup()
  await fireEvent.press(screen.getByText("Edit"))
  await fireEvent.press(screen.getByText("Delete"))
  expect(onEdit).toHaveBeenCalledTimes(1)
  expect(onDelete).toHaveBeenCalledTimes(1)
})

test("screen-reader edit and delete actions run their handlers", async () => {
  const { screen, onEdit, onDelete } = await setup()
  const row = screen.getByLabelText(/Grilled chicken, 150 g/)

  await fireEvent(row, "accessibilityAction", { nativeEvent: { actionName: "edit" } })
  await fireEvent(row, "accessibilityAction", { nativeEvent: { actionName: "delete" } })

  expect(onEdit).toHaveBeenCalledTimes(1)
  expect(onDelete).toHaveBeenCalledTimes(1)
})
