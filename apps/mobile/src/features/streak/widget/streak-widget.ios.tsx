import { Text, VStack } from "@expo/ui/swift-ui"
import { containerBackground, font, foregroundStyle } from "@expo/ui/swift-ui/modifiers"
import { createWidget } from "expo-widgets"

import type { StreakWidgetProps } from "./streak-widget.types"

// Runs in the widget's own runtime: no hooks, state or outside values, only props.
const StreakWidget = (props: StreakWidgetProps) => {
  "widget"
  return (
    <VStack spacing={2} modifiers={[containerBackground("#FAF9F6", "widget")]}>
      <Text modifiers={[font({ size: 34, weight: "bold" }), foregroundStyle("#252321")]}>
        {String(props.count)}
      </Text>
      <Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle("#9D2332")]}>
        day streak
      </Text>
      <Text modifiers={[font({ size: 12 }), foregroundStyle("#68625C")]}>{props.mood}</Text>
    </VStack>
  )
}

export default createWidget<StreakWidgetProps>("StreakWidget", StreakWidget, {
  count: 0,
  mood: "Ready",
  line: "Open VoocHealth to start your streak.",
  image: null,
})
