import * as Haptics from "expo-haptics"
import { SymbolView, type SymbolViewProps } from "expo-symbols"
import { StyleSheet, Text } from "react-native"
import Animated, {
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  withTiming,
  type SharedValue,
} from "react-native-reanimated"
import { scheduleOnRN } from "react-native-worklets"

import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"

/** How far a row must be dragged before letting go commits the action. */
export const SWIPE_COMMIT = 80

const tick = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)

export const swipeGlyphs = {
  trash: { ios: "trash", android: "delete", web: "delete" },
  edit: { ios: "pencil", android: "edit", web: "edit" },
} satisfies Record<string, SymbolViewProps["name"]>

/**
 * The colour revealed behind a swipeable row, as in Gmail: it fills the whole row, the icon
 * waits at the edge the row was dragged from, and once the drag passes the commit distance
 * the icon grows and the phone ticks, telling the user that letting go will act.
 *
 * Use it as `renderLeftActions` / `renderRightActions` of a `ReanimatedSwipeable` whose
 * thresholds are `SWIPE_COMMIT`. The actions then span the row, so a committed swipe carries
 * the row all the way off screen.
 */
export function SwipeAction({
  translation,
  side,
  color,
  icon,
  label,
}: {
  /** The row's current offset, handed to `render*Actions` by the swipeable. */
  translation: SharedValue<number>
  /** The edge the icon sits on: where the row started moving away from. */
  side: "left" | "right"
  color: string
  icon: SymbolViewProps["name"]
  label: string
}) {
  // Reduce Motion keeps the reveal and the tick but drops the icon's growth.
  const reduced = useReducedMotion()
  const crossed = useDerivedValue(() => Math.abs(translation.get()) > SWIPE_COMMIT)

  // One tick when the drag reaches the commit distance, not on the way back.
  useAnimatedReaction(
    () => crossed.get(),
    (now, before) => {
      if (now && !before) scheduleOnRN(tick)
    },
  )

  const iconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(translation.get()), [0, 36], [0, 1], "clamp"),
    transform: [
      {
        scale: withTiming(crossed.get() && !reduced ? 1.3 : 1, { duration: 150, easing: EASE_OUT }),
      },
    ],
  }))

  // Shown only while the row moves: at rest its colour would fringe the row's rounded corners.
  const fillStyle = useAnimatedStyle(() => ({ opacity: translation.get() === 0 ? 0 : 1 }))

  // The row exposes edit and delete as accessibility actions, so this is decoration.
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.fill, { backgroundColor: color }, side === "right" && styles.end, fillStyle]}
    >
      <Animated.View style={[styles.icon, iconStyle]}>
        <SymbolView name={icon} size={22} tintColor={C.onAccent} />
        <Text style={styles.label}>{label}</Text>
      </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    justifyContent: "center",
    alignItems: "flex-start",
    paddingHorizontal: 24,
  },
  end: {
    alignItems: "flex-end",
  },
  icon: {
    alignItems: "center",
    gap: 2,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
    color: C.onAccent,
  },
})
