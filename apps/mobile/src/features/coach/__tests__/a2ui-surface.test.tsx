import { fireEvent, render } from "@testing-library/react-native"

import { A2uiSurface } from "../a2ui/a2ui-surface"
import {
  MAX_CONTEXT_TEXT,
  MAX_USER_MESSAGE,
  readPath,
  resolveContext,
  writePath,
} from "../a2ui/data-model"
import type { A2uiComponent, CreateSurfaceMessage } from "../a2ui/types"

const surface = (components: A2uiComponent[], dataModel = {}): CreateSurfaceMessage => ({
  version: "1.0",
  createSurface: {
    surfaceId: "coach-1",
    catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    components,
    dataModel,
  },
})

test("reads and writes JSON Pointer paths without changing the original model", () => {
  const model = { done: { sleep: false } }
  const next = writePath(model, "/done/water", true)
  expect(next).toEqual({ done: { sleep: false, water: true } })
  expect(model).toEqual({ done: { sleep: false } })
  expect(readPath(next, "/done/water")).toBe(true)
  expect(readPath(next, "/missing/key")).toBeUndefined()
  expect(
    resolveContext(
      { day: "Monday", water: { "@path": "/done/water" }, gone: { "@path": "/x" } },
      next,
    ),
  ).toEqual({
    day: "Monday",
    water: true,
    gone: null,
  })
})

test("draws cards, bold text and checklists, and sends a button's action with its context", async () => {
  const onAction = jest.fn()
  const screen = await render(
    <A2uiSurface
      onAction={onAction}
      message={surface(
        [
          { id: "root", component: "Column", children: ["card", "water", "more", "missing"] },
          { id: "card", component: "Card", child: "title" },
          { id: "title", component: "Text", text: "**Monday** · Upper body" },
          {
            id: "water",
            component: "CheckBox",
            label: "Drink 2 L of water",
            value: { "@path": "/done/water" },
          },
          {
            id: "more",
            component: "Button",
            child: "more_label",
            variant: "primary",
            action: {
              event: {
                name: "show_day",
                context: { day: "Monday", water: { "@path": "/done/water" } },
              },
            },
          },
          { id: "more_label", component: "Text", text: "Show exercises" },
        ],
        { done: { water: false } },
      )}
    />,
  )
  expect(screen.getByText("Monday")).toBeTruthy()
  expect(screen.getByText("Upper body", { exact: false })).toBeTruthy()

  const water = screen.getByRole("checkbox", { name: "Drink 2 L of water" })
  expect(water.props.accessibilityState).toEqual({ checked: false })
  await fireEvent.press(water)
  expect(
    screen.getByRole("checkbox", { name: "Drink 2 L of water" }).props.accessibilityState,
  ).toEqual({
    checked: true,
  })

  await fireEvent.press(screen.getByRole("button", { name: "Show exercises" }))
  expect(onAction).toHaveBeenCalledWith({
    version: "1.0",
    action: {
      name: "show_day",
      surfaceId: "coach-1",
      sourceComponentId: "more",
      timestamp: expect.any(String),
      userMessage: "Show exercises",
      context: { day: "Monday", water: true },
    },
  })
})

test("a surface that points at itself stops instead of looping forever", async () => {
  const screen = await render(
    <A2uiSurface
      onAction={jest.fn()}
      message={surface([
        { id: "root", component: "Column", children: ["root", "hello"] },
        { id: "hello", component: "Text", text: "Hello" },
      ])}
    />,
  )
  expect(screen.getAllByText("Hello").length).toBeGreaterThan(0)
})

test("a button with long words still sends an action the coach API accepts", async () => {
  const onAction = jest.fn()
  const screen = await render(
    <A2uiSurface
      onAction={onAction}
      message={surface(
        [
          { id: "root", component: "Column", children: ["go"] },
          {
            id: "go",
            component: "Button",
            child: "go_label",
            action: { event: { name: "swap", context: { note: { "@path": "/note" } } } },
          },
          { id: "go_label", component: "Text", text: "a".repeat(800) },
        ],
        { note: "b".repeat(1000) },
      )}
    />,
  )
  await fireEvent.press(screen.getByRole("button"))
  const { action } = onAction.mock.calls[0]![0]
  expect(action.userMessage).toHaveLength(MAX_USER_MESSAGE)
  expect(action.context.note).toHaveLength(MAX_CONTEXT_TEXT)
})
