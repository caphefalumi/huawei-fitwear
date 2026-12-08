import type { A2uiDataModel, A2uiLiteral, A2uiPath, Dynamic } from "./types"

export const isPath = (value: unknown): value is A2uiPath =>
  typeof value === "object" && value !== null && typeof (value as A2uiPath)["@path"] === "string"

/** The coach API's limits on a tapped button's action, so a tap is never refused. */
export const MAX_CONTEXT_TEXT = 200
export const MAX_USER_MESSAGE = 500

const segments = (path: string) => path.split("/").slice(1).filter(Boolean)

/** Reads a JSON Pointer such as `/done/sleep` from the data model. */
export function readPath(model: A2uiDataModel, path: string): unknown {
  let current: unknown = model
  for (const key of segments(path)) {
    if (typeof current !== "object" || current === null) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

/** A copy of the data model with `value` at `path`, creating objects on the way. */
export function writePath(model: A2uiDataModel, path: string, value: unknown): A2uiDataModel {
  const keys = segments(path)
  if (!keys.length) return model
  const write = (node: unknown, index: number): Record<string, unknown> => {
    const copy = typeof node === "object" && node !== null ? { ...(node as object) } : {}
    const key = keys[index]!
    ;(copy as Record<string, unknown>)[key] =
      index === keys.length - 1 ? value : write((copy as Record<string, unknown>)[key], index + 1)
    return copy as Record<string, unknown>
  }
  return write(model, 0)
}

/** A literal as it is, or the data model's value at a bound path. */
export function resolveValue<T>(value: Dynamic<T>, model: A2uiDataModel): unknown {
  return isPath(value) ? readPath(model, value["@path"]) : value
}

export function resolveText(value: Dynamic<string>, model: A2uiDataModel): string {
  const resolved = resolveValue(value, model)
  return typeof resolved === "string" || typeof resolved === "number" ? String(resolved) : ""
}

/** An action's context with paths replaced by their current values, as A2UI sends it. */
export function resolveContext(
  context: Record<string, Dynamic<A2uiLiteral>> | undefined,
  model: A2uiDataModel,
): Record<string, A2uiLiteral | null> {
  const resolved: Record<string, A2uiLiteral | null> = {}
  for (const [key, value] of Object.entries(context ?? {})) {
    const current = resolveValue(value, model)
    resolved[key] =
      typeof current === "string"
        ? current.slice(0, MAX_CONTEXT_TEXT)
        : typeof current === "number" || typeof current === "boolean"
          ? current
          : null
  }
  return resolved
}
