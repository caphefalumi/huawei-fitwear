/**
 * The part of A2UI v1.0 (https://a2ui.org/specification/v1.0-a2ui/) the coach speaks: a
 * `createSurface` message with components from the basic catalog. Model output is untrusted, so
 * every component is rebuilt from known fields and anything else is dropped.
 */
export const A2UI_VERSION = "1.0"
export const BASIC_CATALOG = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"

export const MAX_COMPONENTS = 80
/** Buttons per surface: each is a follow-up the user can send, so a surface offers a few, not dozens. */
export const MAX_ACTIONS = 12
const MAX_CHILDREN = 30
const MAX_TEXT = 800
const MAX_DATA_MODEL = 8000
const ID = /^[A-Za-z0-9_-]{1,64}$/
const PATH = /^(\/[A-Za-z0-9_-]{1,64}){1,6}$/
const EVENT = /^[A-Za-z0-9_.-]{1,64}$/

/** Icons from the basic catalog that the app can draw. */
export const ICONS = ["check", "home", "person", "search", "warning"] as const

type Path = { "@path": string }
type Dynamic<T> = T | Path
type Literal = string | number | boolean

export type A2uiComponent =
  | { id: string; component: "Text"; text: Dynamic<string>; variant?: "body" | "caption" }
  | {
      id: string
      component: "Column" | "Row" | "List"
      children: string[]
      justify?: string
      align?: string
    }
  | { id: string; component: "Card"; child: string }
  | { id: string; component: "Divider" }
  | { id: string; component: "Icon"; name: (typeof ICONS)[number] }
  | {
      id: string
      component: "Button"
      child: string
      variant?: "default" | "primary" | "borderless"
      action: { event: { name: string; context?: Record<string, Dynamic<Literal>> } }
    }
  | { id: string; component: "CheckBox"; label: Dynamic<string>; value: Dynamic<boolean> }

export type CreateSurfaceMessage = {
  version: typeof A2UI_VERSION
  createSurface: {
    surfaceId: string
    catalogId: string
    components: A2uiComponent[]
    dataModel: Record<string, unknown>
  }
}

const JUSTIFY = ["start", "center", "end", "spaceBetween", "spaceAround", "spaceEvenly", "stretch"]
const ALIGN = ["start", "center", "end", "stretch"]

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isPath = (value: unknown): value is Path =>
  isObject(value) && typeof value["@path"] === "string" && PATH.test(value["@path"])
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.includes(value as T) ? (value as T) : undefined

function text(value: unknown): Dynamic<string> | undefined {
  if (isPath(value)) return { "@path": value["@path"] }
  if (typeof value !== "string") return undefined
  const trimmed = value.trim().slice(0, MAX_TEXT)
  return trimmed ? trimmed : undefined
}

function literal(value: unknown): Dynamic<Literal> | undefined {
  if (isPath(value)) return { "@path": value["@path"] }
  if (typeof value === "string") return value.slice(0, 200)
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "boolean") return value
  return undefined
}

function component(raw: unknown): A2uiComponent | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) return null
  const id = raw.id
  switch (raw.component) {
    case "Text": {
      const value = text(raw.text)
      if (!value) return null
      const variant = oneOf(raw.variant, ["body", "caption"] as const)
      return { id, component: "Text", text: value, ...(variant ? { variant } : {}) }
    }
    case "Column":
    case "Row":
    case "List": {
      if (!Array.isArray(raw.children)) return null
      const children = raw.children
        .filter((child): child is string => typeof child === "string" && ID.test(child))
        .slice(0, MAX_CHILDREN)
      const justify = oneOf(raw.justify, JUSTIFY)
      const align = oneOf(raw.align, ALIGN)
      return {
        id,
        component: raw.component,
        children,
        ...(justify ? { justify } : {}),
        ...(align ? { align } : {}),
      }
    }
    case "Card":
      return typeof raw.child === "string" && ID.test(raw.child)
        ? { id, component: "Card", child: raw.child }
        : null
    case "Divider":
      return { id, component: "Divider" }
    case "Icon": {
      const name = oneOf(raw.name, ICONS)
      return name ? { id, component: "Icon", name } : null
    }
    case "Button": {
      if (typeof raw.child !== "string" || !ID.test(raw.child)) return null
      const event = isObject(raw.action) && isObject(raw.action.event) ? raw.action.event : null
      if (!event || typeof event.name !== "string" || !EVENT.test(event.name)) return null
      const context: Record<string, Dynamic<Literal>> = {}
      if (isObject(event.context))
        for (const [key, value] of Object.entries(event.context).slice(0, 8)) {
          const clean = ID.test(key) ? literal(value) : undefined
          if (clean !== undefined) context[key] = clean
        }
      const variant = oneOf(raw.variant, ["default", "primary", "borderless"] as const)
      return {
        id,
        component: "Button",
        child: raw.child,
        ...(variant ? { variant } : {}),
        action: { event: { name: event.name, context } },
      }
    }
    case "CheckBox": {
      const label = text(raw.label)
      const value = isPath(raw.value)
        ? { "@path": raw.value["@path"] }
        : typeof raw.value === "boolean"
          ? raw.value
          : undefined
      return label && value !== undefined ? { id, component: "CheckBox", label, value } : null
    }
    default:
      return null
  }
}

const childIds = (item: A2uiComponent): string[] =>
  "children" in item ? item.children : "child" in item ? [item.child] : []

/**
 * Rebuilds a model's surface from what the app can render: known components and fields only,
 * links that point at components that exist, and only what can be reached from `root`. Null when
 * nothing usable is left.
 */
export function sanitizeSurface(
  raw: unknown,
): { components: A2uiComponent[]; dataModel: Record<string, unknown> } | null {
  if (!isObject(raw) || !Array.isArray(raw.components)) return null
  const byId = new Map<string, A2uiComponent>()
  let actions = 0
  for (const item of raw.components.slice(0, MAX_COMPONENTS)) {
    const clean = component(item)
    if (!clean || byId.has(clean.id)) continue
    if (clean.component === "Button" && ++actions > MAX_ACTIONS) continue
    byId.set(clean.id, clean)
  }

  // A card or button whose one child is missing is dropped, which can orphan its parent.
  let changed = true
  while (changed) {
    changed = false
    for (const [id, item] of byId) {
      if ("children" in item) item.children = item.children.filter((child) => byId.has(child))
      else if ("child" in item && !byId.has(item.child)) {
        byId.delete(id)
        changed = true
      }
    }
  }

  if (!byId.has("root")) return null
  const reachable = new Set<string>()
  const queue = ["root"]
  while (queue.length) {
    const id = queue.shift()!
    if (reachable.has(id)) continue
    reachable.add(id)
    queue.push(...childIds(byId.get(id)!))
  }

  let dataModel: Record<string, unknown> = {}
  if (isObject(raw.dataModel)) {
    const json = JSON.stringify(raw.dataModel)
    if (json.length <= MAX_DATA_MODEL) dataModel = JSON.parse(json) as Record<string, unknown>
  }
  return {
    components: [...byId.values()].filter((item) => reachable.has(item.id)),
    dataModel,
  }
}

export function createSurface(
  surfaceId: string,
  surface: { components: A2uiComponent[]; dataModel: Record<string, unknown> },
): CreateSurfaceMessage {
  return {
    version: A2UI_VERSION,
    createSurface: { surfaceId, catalogId: BASIC_CATALOG, ...surface },
  }
}
