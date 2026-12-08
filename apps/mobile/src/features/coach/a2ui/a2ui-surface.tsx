import { Image } from "expo-image"
import { type ReactNode, useMemo, useState } from "react"
import { StyleSheet, Text, View, type ViewStyle } from "react-native"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

import {
  MAX_USER_MESSAGE,
  readPath,
  resolveContext,
  resolveText,
  resolveValue,
  writePath,
} from "./data-model"
import type { A2uiActionMessage, A2uiComponent, CreateSurfaceMessage } from "./types"

/** Deep enough for any card layout, shallow enough to stop a surface that loops on itself. */
const MAX_DEPTH = 12

const ICONS: Record<string, number> = {
  check: require("@/assets/images/home/check.svg"),
  home: require("@/assets/images/home/tab-house.svg"),
  person: require("@/assets/images/home/tab-user-round.svg"),
  search: require("@/assets/images/meals/search.svg"),
  warning: require("@/assets/images/meals/triangle-alert.svg"),
}

const JUSTIFY: Record<string, ViewStyle["justifyContent"]> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  spaceBetween: "space-between",
  spaceAround: "space-around",
  spaceEvenly: "space-evenly",
}
const ALIGN: Record<string, ViewStyle["alignItems"]> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
}

/** Text with **bold** runs, the only Markdown the coach is asked to use. */
export function MarkdownText({ text, caption }: { text: string; caption?: boolean }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean)
  return (
    <Text style={caption ? styles.caption : styles.body}>
      {parts.map((part, index) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <Text key={index} style={styles.bold}>
            {part.slice(2, -2)}
          </Text>
        ) : (
          part.replace(/\*\*/g, "")
        ),
      )}
    </Text>
  )
}

/**
 * Draws one A2UI `createSurface` with the app's own components. Checkboxes keep their state in
 * the surface's data model; buttons send an A2UI action back through `onAction`.
 */
export function A2uiSurface({
  message,
  onAction,
  disabled = false,
}: {
  message: CreateSurfaceMessage
  onAction: (action: A2uiActionMessage) => void
  disabled?: boolean
}) {
  const { surfaceId, components } = message.createSurface
  const [model, setModel] = useState(message.createSurface.dataModel)
  const byId = useMemo(() => new Map(components.map((item) => [item.id, item])), [components])

  const plainText = (id: string, depth = 0): string => {
    const item = byId.get(id)
    if (!item || depth > MAX_DEPTH) return ""
    if (item.component === "Text") return resolveText(item.text, model).replace(/\*\*/g, "")
    const children = "children" in item ? item.children : "child" in item ? [item.child] : []
    return children
      .map((child) => plainText(child, depth + 1))
      .filter(Boolean)
      .join(" ")
  }

  const render = (id: string, depth: number): ReactNode => {
    const item: A2uiComponent | undefined = byId.get(id)
    if (!item || depth > MAX_DEPTH) return null
    const children = (ids: string[]) =>
      ids.map((child) => <View key={child}>{render(child, depth + 1)}</View>)
    switch (item.component) {
      case "Text":
        return (
          <MarkdownText text={resolveText(item.text, model)} caption={item.variant === "caption"} />
        )
      case "Column":
      case "List":
        return (
          <View
            style={[
              styles.column,
              item.justify ? { justifyContent: JUSTIFY[item.justify] } : null,
              item.align ? { alignItems: ALIGN[item.align] } : null,
            ]}
          >
            {children(item.children)}
          </View>
        )
      case "Row":
        return (
          <View
            style={[
              styles.row,
              item.justify ? { justifyContent: JUSTIFY[item.justify] } : null,
              { alignItems: ALIGN[item.align ?? "center"] },
            ]}
          >
            {children(item.children)}
          </View>
        )
      case "Card":
        return <View style={styles.card}>{render(item.child, depth + 1)}</View>
      case "Divider":
        return <View style={styles.divider} />
      case "Icon": {
        const source = ICONS[item.name]
        return source ? (
          <Image accessible={false} source={source} style={styles.icon} contentFit="contain" />
        ) : null
      }
      case "Button": {
        const label = plainText(item.child)
        const variant = item.variant ?? "default"
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            pressScale={Motion.pressScale}
            onPress={() =>
              onAction({
                version: "1.0",
                action: {
                  name: item.action.event.name,
                  surfaceId,
                  sourceComponentId: item.id,
                  timestamp: new Date().toISOString(),
                  userMessage: label.slice(0, MAX_USER_MESSAGE),
                  context: resolveContext(item.action.event.context, model),
                },
              })
            }
            style={[
              styles.button,
              variant === "primary" && styles.buttonPrimary,
              variant === "borderless" && styles.buttonBorderless,
              disabled && styles.buttonDisabled,
            ]}
          >
            <Text style={[styles.buttonLabel, variant === "primary" && styles.buttonLabelPrimary]}>
              {label}
            </Text>
          </Pressable>
        )
      }
      case "CheckBox": {
        const label = resolveText(item.label, model)
        const path = typeof item.value === "object" ? item.value["@path"] : null
        const checked = resolveValue(item.value, model) === true
        return (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityState={{ checked }}
            onPress={() => {
              if (path)
                setModel((current) => writePath(current, path, readPath(current, path) !== true))
            }}
            style={styles.checkRow}
          >
            <View style={[styles.box, checked && styles.boxChecked]}>
              {checked ? <Text style={styles.tick}>✓</Text> : null}
            </View>
            <Text style={[styles.body, styles.checkLabel, checked && styles.checkedLabel]}>
              {label}
            </Text>
          </Pressable>
        )
      }
      default:
        return null
    }
  }

  return <View style={styles.surface}>{render("root", 0)}</View>
}

const styles = StyleSheet.create({
  surface: { gap: 8 },
  column: { gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: {
    backgroundColor: C.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.border },
  icon: { width: 18, height: 18 },
  body: { fontSize: 15, lineHeight: 21, color: C.text },
  caption: { fontSize: 13, lineHeight: 18, color: C.textMuted },
  bold: { fontWeight: "700", color: C.text },
  button: {
    alignSelf: "flex-start",
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.accentBorder,
  },
  buttonPrimary: { backgroundColor: C.accent },
  buttonBorderless: { borderWidth: 0, paddingHorizontal: 0, minHeight: 32 },
  buttonDisabled: { opacity: 0.5 },
  buttonLabel: { fontSize: 14, fontWeight: "600", color: C.accent },
  buttonLabelPrimary: { color: C.onAccent },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: C.track,
    alignItems: "center",
    justifyContent: "center",
  },
  boxChecked: { backgroundColor: C.accent, borderColor: C.accent },
  tick: { color: C.onAccent, fontSize: 14, fontWeight: "700" },
  checkLabel: { flexShrink: 1 },
  checkedLabel: { color: C.textMuted, textDecorationLine: "line-through" },
})
