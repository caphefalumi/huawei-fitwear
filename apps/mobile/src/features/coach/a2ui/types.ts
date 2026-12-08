/**
 * The part of A2UI v1.0 (https://a2ui.org/specification/v1.0-a2ui/) the coach uses: surfaces
 * built from the basic catalog, and the action message sent back when a button is tapped. The
 * server rebuilds every surface from these shapes before it reaches the app.
 */
export type A2uiPath = { "@path": string }
export type Dynamic<T> = T | A2uiPath
export type A2uiLiteral = string | number | boolean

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
  | { id: string; component: "Icon"; name: string }
  | {
      id: string
      component: "Button"
      child: string
      variant?: "default" | "primary" | "borderless"
      action: { event: { name: string; context?: Record<string, Dynamic<A2uiLiteral>> } }
    }
  | { id: string; component: "CheckBox"; label: Dynamic<string>; value: Dynamic<boolean> }

export type A2uiDataModel = Record<string, unknown>

export type CreateSurfaceMessage = {
  version: "1.0"
  createSurface: {
    surfaceId: string
    catalogId: string
    components: A2uiComponent[]
    dataModel: A2uiDataModel
  }
}

/** Renderer-to-agent message for a tapped button. */
export type A2uiActionMessage = {
  version: "1.0"
  action: {
    name: string
    surfaceId: string
    sourceComponentId: string
    timestamp: string
    userMessage?: string
    context: Record<string, A2uiLiteral | null>
  }
}
