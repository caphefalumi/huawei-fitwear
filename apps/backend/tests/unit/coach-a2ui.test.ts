import { describe, expect, it } from "bun:test"

import {
  BASIC_CATALOG,
  createSurface,
  MAX_ACTIONS,
  sanitizeSurface,
} from "../../src/modules/coach/a2ui"

describe("coach A2UI surfaces", () => {
  it("keeps basic catalog components and drops what the app can't render", () => {
    const surface = sanitizeSurface({
      components: [
        {
          id: "root",
          component: "Column",
          children: ["title", "card", "video", "ghost"],
          justify: "start",
          gap: 4,
        },
        { id: "title", component: "Text", text: "  **Your week**  ", variant: "headline" },
        { id: "card", component: "Card", child: "button" },
        {
          id: "button",
          component: "Button",
          child: "label",
          variant: "primary",
          action: {
            event: {
              name: "show_day",
              context: { day: "Monday", "bad key": 1, when: { "@call": "now" } },
            },
          },
        },
        { id: "label", component: "Text", text: "Show exercises" },
        { id: "video", component: "Video", url: "https://example.com/a.mp4" },
        { id: "orphan", component: "Text", text: "Never shown" },
        { id: "root", component: "Text", text: "A second root is ignored" },
      ],
      dataModel: { done: { sleep: false } },
    })
    expect(surface).toEqual({
      components: [
        { id: "root", component: "Column", children: ["title", "card"], justify: "start" },
        { id: "title", component: "Text", text: "**Your week**" },
        { id: "card", component: "Card", child: "button" },
        {
          id: "button",
          component: "Button",
          child: "label",
          variant: "primary",
          action: { event: { name: "show_day", context: { day: "Monday" } } },
        },
        { id: "label", component: "Text", text: "Show exercises" },
      ],
      dataModel: { done: { sleep: false } },
    })
  })

  it("refuses functions, links and paths it can't trust", () => {
    const surface = sanitizeSurface({
      components: [
        { id: "root", component: "List", children: ["open", "check", "bound", "icon", "bad_icon"] },
        {
          id: "open",
          component: "Button",
          child: "open_label",
          action: { functionCall: { "@call": "openUrl", args: { url: "https://evil.example" } } },
        },
        { id: "open_label", component: "Text", text: "Open" },
        {
          id: "check",
          component: "CheckBox",
          label: "Drink water",
          value: { "@path": "/done/water" },
        },
        { id: "bound", component: "Text", text: { "@path": "../../secrets" } },
        { id: "icon", component: "Icon", name: "check" },
        { id: "bad_icon", component: "Icon", name: { svgPath: "M0 0" } },
      ],
      dataModel: "not an object",
    })
    expect(surface!.components.map((item) => item.id)).toEqual(["root", "check", "icon"])
    expect(surface!.dataModel).toEqual({})
  })

  it("has nothing to show without a root, and wraps a surface as A2UI v1.0", () => {
    expect(
      sanitizeSurface({ components: [{ id: "main", component: "Text", text: "Hi" }] }),
    ).toBeNull()
    expect(sanitizeSurface(null)).toBeNull()
    const message = createSurface("coach-1", {
      components: [{ id: "root", component: "Text", text: "Hi" }],
      dataModel: {},
    })
    expect(message).toEqual({
      version: "1.0",
      createSurface: {
        surfaceId: "coach-1",
        catalogId: BASIC_CATALOG,
        components: [{ id: "root", component: "Text", text: "Hi" }],
        dataModel: {},
      },
    })
  })

  it("offers at most a dozen follow-up buttons", () => {
    const buttons = Array.from({ length: 20 }, (_, index) => [
      {
        id: `b${index}`,
        component: "Button",
        child: `l${index}`,
        action: { event: { name: "more", context: { index } } },
      },
      { id: `l${index}`, component: "Text", text: `Option ${index}` },
    ]).flat()
    const surface = sanitizeSurface({
      components: [
        { id: "root", component: "Column", children: buttons.map((item) => item.id) },
        ...buttons,
      ],
    })
    expect(surface!.components.filter((item) => item.component === "Button")).toHaveLength(
      MAX_ACTIONS,
    )
  })
})
