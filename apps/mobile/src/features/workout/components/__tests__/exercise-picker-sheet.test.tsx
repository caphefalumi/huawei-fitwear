import { fireEvent, render } from "@testing-library/react-native"

import { ExercisePickerSheet } from "@/features/workout/components/exercise-picker-sheet"
import { CATALOG } from "@/features/workout/utils/catalog"

jest.mock("@/components/ui/sheet", () => {
  const { View: RNView, Text: RNText } = jest.requireActual("react-native")
  return {
    Sheet: ({
      visible,
      title,
      children,
    }: {
      visible: boolean
      title: string
      children: unknown
    }) =>
      visible ? (
        <RNView>
          <RNText>{title}</RNText>
          {children}
        </RNView>
      ) : null,
  }
})

const onAdd = jest.fn()
const onClose = jest.fn()

const [first, second] = CATALOG

function setup(props: Partial<Parameters<typeof ExercisePickerSheet>[0]> = {}) {
  return render(
    <ExercisePickerSheet visible inRoutine={[]} onAdd={onAdd} onClose={onClose} {...props} />,
  )
}

afterEach(() => jest.clearAllMocks())

test("lists the whole catalogue when visible and nothing when hidden", async () => {
  const screen = await setup()
  expect(screen.getByText("Add exercises")).toBeTruthy()
  expect(screen.getByLabelText(new RegExp(`^${first.name}, `))).toBeTruthy()

  const hidden = await setup({ visible: false })
  expect(hidden.queryByText("Add exercises")).toBeNull()
})

test("search matches names ignoring case", async () => {
  const screen = await setup()
  await fireEvent.changeText(screen.getByLabelText("Search exercises"), "BENCH")
  expect(screen.getByLabelText(/^Bench press, /)).toBeTruthy()
  expect(screen.queryByLabelText(new RegExp(`^${second.name}, `))).toBeNull()
})

test("a search with no matches says so", async () => {
  const screen = await setup()
  await fireEvent.changeText(screen.getByLabelText("Search exercises"), "zzzz-no-such")
  expect(screen.getByText('No exercises match "zzzz-no-such".')).toBeTruthy()
})

test("a muscle group chip narrows the list to that group", async () => {
  const screen = await setup()
  await fireEvent.press(screen.getByText("Legs"))

  const legs = CATALOG.filter((exercise) => exercise.group === "Legs")
  expect(screen.getByLabelText(new RegExp(`^${legs[0].name}, `))).toBeTruthy()
  expect(screen.queryByLabelText(/^Bench press, /)).toBeNull()
  expect(screen.getByText("Legs").props.style).toBeDefined()
})

test("picking exercises updates the button and adds them all at once", async () => {
  const screen = await setup()
  expect(screen.getByText("Pick exercises to add")).toBeTruthy()

  await fireEvent.press(screen.getByLabelText(new RegExp(`^${first.name}, `)))
  await fireEvent.press(screen.getByLabelText(new RegExp(`^${second.name}, `)))
  expect(screen.getByText("Add 2 exercises")).toBeTruthy()

  await fireEvent.press(screen.getByText("Add 2 exercises"))
  expect(onAdd).toHaveBeenCalledWith([first, second])
})

test("unticking an exercise removes it from the selection", async () => {
  const screen = await setup()
  await fireEvent.press(screen.getByLabelText(new RegExp(`^${first.name}, `)))
  await fireEvent.press(screen.getByLabelText(new RegExp(`^${first.name}, `)))
  expect(screen.getByText("Pick exercises to add")).toBeTruthy()
})

test("exercises already in the routine are shown locked and cannot be picked", async () => {
  const screen = await setup({ inRoutine: [first.key] })
  const locked = screen.getByLabelText(`${first.name}, In routine`)
  expect(locked.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }))
})

test("the search field is cleared and the selection reset when the sheet reopens", async () => {
  const screen = await setup()
  await fireEvent.changeText(screen.getByLabelText("Search exercises"), "bench")
  await fireEvent.press(screen.getByLabelText(new RegExp(`^${first.name}, `)))
  expect(screen.getByText("Add 1 exercise")).toBeTruthy()

  await screen.rerender(
    <ExercisePickerSheet visible={false} inRoutine={[]} onAdd={onAdd} onClose={onClose} />,
  )
  await screen.rerender(
    <ExercisePickerSheet visible inRoutine={[]} onAdd={onAdd} onClose={onClose} />,
  )
  expect(screen.getByLabelText("Search exercises").props.value).toBe("")
  expect(screen.getByText("Pick exercises to add")).toBeTruthy()
})

test("search forgives typos and partial words", async () => {
  const screen = await setup()
  const input = screen.getByLabelText("Search exercises")
  await fireEvent.changeText(input, "benhc pres")
  expect(screen.getByLabelText(/^Bench press, /)).toBeTruthy()
  await fireEvent.changeText(input, "inc dumb")
  expect(screen.getByLabelText(/^Incline dumbbell, /)).toBeTruthy()
})
