import { Column, Image, Row, Text } from "@expo/ui/jetpack-compose"
import {
  background,
  cornerRadius,
  fillMaxSize,
  paddingAll,
  size,
} from "@expo/ui/jetpack-compose/modifiers"
import { createWidget } from "expo-widgets"

import type { StreakWidgetProps } from "./streak-widget.types"

// Runs in the widget's own runtime: no hooks, state or outside values, only props.
const StreakWidget = (props: StreakWidgetProps) => {
  "widget"
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: 12 }}
      modifiers={[fillMaxSize(), background("#FAF9F6"), cornerRadius(24), paddingAll(14)]}
    >
      {props.image ? (
        <Image
          source={{ uri: props.image }}
          contentDescription={props.mood}
          modifiers={[size(64, 64)]}
        />
      ) : null}
      <Column verticalArrangement={{ spacedBy: 2 }}>
        <Text color="#252321" style={{ fontSize: 28, fontWeight: "700" }}>
          {String(props.count)}
        </Text>
        <Text color="#9D2332" style={{ fontSize: 13, fontWeight: "600" }}>
          day streak
        </Text>
        <Text color="#68625C" maxLines={2} style={{ fontSize: 12 }}>
          {props.line}
        </Text>
      </Column>
    </Row>
  )
}

export default createWidget<StreakWidgetProps>("StreakWidget", StreakWidget, {
  count: 0,
  mood: "Ready",
  line: "Open VoocHealth to start your streak.",
  image: null,
})
