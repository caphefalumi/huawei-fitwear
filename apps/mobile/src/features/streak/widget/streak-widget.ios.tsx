import { AccessoryWidgetBackground, HStack, Image, Text, VStack, ZStack } from "@expo/ui/swift-ui"
import {
  background,
  clipShape,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  padding,
  resizable,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers"
import { createWidget, type WidgetEnvironment } from "expo-widgets"

import type { StreakWidgetProps } from "./streak-widget.types"

// Runs in the widget's own runtime: no hooks, state or outside values, only props and the
// environment. WidgetKit draws each timeline entry at its time, even while the app is closed.
const StreakWidget = (props: StreakWidgetProps, environment: WidgetEnvironment) => {
  "widget"
  const now = environment.date ? new Date(environment.date).getTime() : Date.now()
  const entry = props.entries.filter((candidate) => candidate.from <= now).pop() ?? props.entries[0]
  const family = environment.widgetFamily ?? "systemSmall"
  // Tinted home screens and the Lock Screen colour widgets themselves.
  const fullColor = (environment.widgetRenderingMode ?? "fullColor") === "fullColor"
  const dark = environment.colorScheme === "dark"
  const surface = dark ? "#252321" : "#FAF9F6"
  const ink = dark ? "#FAF9F6" : "#252321"
  const muted = dark ? "#B8B1AA" : "#68625C"
  const brand = dark ? "#F29AA4" : "#9D2332"
  const done = dark ? "#7FC99B" : "#2E7D4F"
  const color = (value: string) => (fullColor ? [foregroundStyle(value)] : [])
  const link = props.url ? [widgetURL(props.url)] : []
  const accessory = family.startsWith("accessory")
  const container = [containerBackground(accessory ? "clear" : surface, "widget"), ...link]

  if (!entry)
    return (
      <VStack modifiers={container}>
        <Text modifiers={[font({ size: 13 }), ...color(muted)]}>{props.message}</Text>
      </VStack>
    )

  const days = `${entry.count}-day streak`
  if (family === "accessoryInline")
    return (
      <Text modifiers={container}>
        {entry.status === "done" ? `${days} · done today` : `${days} · ${entry.headline}`}
      </Text>
    )
  if (family === "accessoryCircular")
    return (
      <ZStack modifiers={container}>
        <AccessoryWidgetBackground />
        <VStack spacing={0}>
          <Text
            modifiers={[
              font({ size: 22, weight: "bold" }),
              monospacedDigit(),
              minimumScaleFactor(0.5),
            ]}
          >
            {String(entry.count)}
          </Text>
          <Text modifiers={[font({ size: 10, weight: "semibold" })]}>
            {entry.status === "done" ? "done" : "days"}
          </Text>
        </VStack>
      </ZStack>
    )
  if (family === "accessoryRectangular")
    return (
      <VStack alignment="leading" spacing={1} modifiers={container}>
        <Text modifiers={[font({ size: 15, weight: "bold" }), monospacedDigit()]}>{days}</Text>
        <Text modifiers={[font({ size: 13 }), lineLimit(1)]}>{entry.headline}</Text>
        <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>{`Your voọc: ${entry.mood}`}</Text>
      </VStack>
    )

  const headlineColor = entry.status === "done" ? done : entry.status === "start" ? muted : brand
  const headline =
    entry.status === "urgent" && fullColor ? (
      <Text
        modifiers={[
          font({ size: 12, weight: "bold" }),
          foregroundStyle(surface),
          padding({ horizontal: 8, vertical: 2 }),
          background(brand),
          clipShape("capsule"),
          lineLimit(1),
        ]}
      >
        {entry.headline}
      </Text>
    ) : (
      <Text
        modifiers={[font({ size: 12, weight: "semibold" }), ...color(headlineColor), lineLimit(1)]}
      >
        {entry.status === "done" ? `✓ ${entry.headline}` : entry.headline}
      </Text>
    )
  const count = (
    <HStack alignment="firstTextBaseline" spacing={4}>
      <Text modifiers={[font({ size: 30, weight: "bold" }), monospacedDigit(), ...color(ink)]}>
        {String(entry.count)}
      </Text>
      <Text modifiers={[font({ size: 12, weight: "semibold" }), ...color(muted)]}>day streak</Text>
    </HStack>
  )
  const pet = (side: number) =>
    entry.image ? (
      <Image
        uiImage={entry.image}
        modifiers={[
          resizable(),
          frame({ width: side, height: side }),
          widgetAccentedRenderingMode("desaturated"),
        ]}
      />
    ) : null

  if (family === "systemMedium")
    return (
      <HStack spacing={14} modifiers={container}>
        {pet(96)}
        <VStack alignment="leading" spacing={3}>
          {count}
          {headline}
          <Text modifiers={[font({ size: 12 }), ...color(muted), lineLimit(2)]}>{entry.line}</Text>
        </VStack>
      </HStack>
    )
  return (
    <VStack alignment="leading" spacing={2} modifiers={container}>
      {pet(52)}
      {count}
      {headline}
    </VStack>
  )
}

export default createWidget<StreakWidgetProps>("StreakWidget", StreakWidget, {
  url: "",
  entries: [],
  message: "Open VoocHealth to see your streak.",
})
