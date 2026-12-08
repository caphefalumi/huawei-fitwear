import { Column, Image, Row, Text } from "@expo/ui/jetpack-compose"
import {
  background,
  cornerRadius,
  fillMaxSize,
  padding,
  paddingAll,
  size,
} from "@expo/ui/jetpack-compose/modifiers"
import { createWidget, type WidgetEnvironment } from "expo-widgets"

import type { StreakWidgetProps } from "./streak-widget.types"

// Runs in the widget's own runtime: no hooks, state or outside values, only props and the
// environment. Android redraws it every 30 minutes, so it picks the entry for the time itself.
const StreakWidget = (props: StreakWidgetProps, environment: WidgetEnvironment) => {
  "widget"
  const env = environment as unknown as { colorScheme?: string; width?: number }
  const now = Date.now()
  const entry = props.entries.filter((candidate) => candidate.from <= now).pop() ?? props.entries[0]

  const dark = env.colorScheme === "dark"
  const surface = dark ? "#252321" : "#FAF9F6"
  const ink = dark ? "#FAF9F6" : "#252321"
  const muted = dark ? "#B8B1AA" : "#68625C"
  const brand = dark ? "#F29AA4" : "#9D2332"
  const done = dark ? "#7FC99B" : "#2E7D4F"
  const frame = [fillMaxSize(), background(surface), cornerRadius(24), paddingAll(12)]

  if (!entry)
    return (
      <Column verticalArrangement="center" horizontalAlignment="center" modifiers={frame}>
        <Text color={muted} maxLines={3} style={{ fontSize: 13 }}>
          {props.message}
        </Text>
      </Column>
    )

  const headline =
    entry.status === "urgent" ? (
      <Row modifiers={[background(brand), cornerRadius(12), padding(8, 2, 8, 2)]}>
        <Text color={surface} maxLines={1} style={{ fontSize: 12, fontWeight: "700" }}>
          {entry.headline}
        </Text>
      </Row>
    ) : (
      <Text
        color={entry.status === "done" ? done : entry.status === "keep" ? brand : muted}
        maxLines={1}
        style={{ fontSize: 12, fontWeight: "600" }}
      >
        {entry.status === "done" ? `✓ ${entry.headline}` : entry.headline}
      </Text>
    )
  const count = (
    <Row verticalAlignment="bottom" horizontalArrangement={{ spacedBy: 4 }}>
      <Text color={ink} style={{ fontSize: 26, fontWeight: "700" }}>
        {String(entry.count)}
      </Text>
      <Text color={muted} maxLines={1} style={{ fontSize: 12, fontWeight: "600" }}>
        day streak
      </Text>
    </Row>
  )
  const pet = (side: number) =>
    entry.image ? (
      <Image
        source={{ uri: entry.image }}
        contentDescription={`Your voọc: ${entry.mood}`}
        modifiers={[size(side, side)]}
      />
    ) : null

  // Wide enough for the pet beside the words, like a 4x2 or 3x2 widget.
  if ((env.width ?? 0) >= 240)
    return (
      <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 12 }} modifiers={frame}>
        {pet(72)}
        <Column verticalArrangement={{ spacedBy: 2 }}>
          {count}
          {headline}
          <Text color={muted} maxLines={2} style={{ fontSize: 12 }}>
            {entry.line}
          </Text>
        </Column>
      </Row>
    )
  return (
    <Column verticalArrangement={{ spacedBy: 2 }} horizontalAlignment="center" modifiers={frame}>
      {pet(44)}
      {count}
      {headline}
    </Column>
  )
}

export default createWidget<StreakWidgetProps>("StreakWidget", StreakWidget, {
  url: "",
  entries: [],
  message: "Open VoocHealth to see your streak.",
})
