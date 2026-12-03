import * as Haptics from "expo-haptics"
import { SymbolView, type SymbolViewProps } from "expo-symbols"
import { StyleSheet } from "react-native"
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

/** How far the pill sits from the row edge, and the gap it keeps to the card behind the finger. */
const EDGE_INSET = 10
/** The block's near edge meets the card's edge, so it reads as attached to the card. */
const CARD_GAP = 0

/** How far a row must be dragged before letting go commits the action. */
export const SWIPE_COMMIT = 80

const tick = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)

export const swipeGlyphs = {
  trash: { ios: "trash", android: "delete", web: "delete" },
  edit: { ios: "pencil", android: "edit", web: "edit" },
} satisfies Record<string, SymbolViewProps["name"]>

/**
 * The action revealed behind a swipeable row, as in Gmail: a stadium-shaped block attached to
 * the card's edge. It grows out from behind the card as the finger moves, the icon sits centred
 * in it, and once the drag passes the commit distance the icon pops and the phone ticks, telling
 * the user that letting go will act.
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
}: {
  /** The row's current offset, handed to `render*Actions` by the swipeable. */
  translation: SharedValue<number>
  /** The edge the block is attached to: where the row started moving away from. */
  side: "left" | "right"
  color: string
  icon: SymbolViewProps["name"]
}) {
  // Reduce Motion keeps the reveal and the tick but drops the icon's growth.
  const reduced = useReducedMotion()
  const crossed = useDerivedValue(() =>
    side === "left" ? translation.get() > SWIPE_COMMIT : translation.get() < -SWIPE_COMMIT,
  )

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

  // The block grows out of the edge towards the card and stays attached to it: its far edge is
  // the row edge, its near edge is always CARD_GAP short of the card.
  const pillStyle = useAnimatedStyle(() => ({
    width: Math.max(Math.abs(translation.get()) - EDGE_INSET - CARD_GAP, 0),
  }))

  // Shown only while the row moves towards this side: at rest its colour would fringe the row's
  // rounded corners, and both actions are stacked full-size, so the other side would cover it.
  const fillStyle = useAnimatedStyle(() => ({
    opacity: side === "left" ? (translation.get() > 0 ? 1 : 0) : translation.get() < 0 ? 1 : 0,
  }))

  // The row exposes edit and delete as accessibility actions, so this is decoration.
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.fill, side === "right" && styles.end, fillStyle]}
    >
      <Animated.View style={[styles.pill, { backgroundColor: color }, pillStyle]}>
        <Animated.View style={[styles.icon, iconStyle]}>
          <SymbolView name={icon} size={22} tintColor={C.onAccent} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    justifyContent: "center",
    alignItems: "flex-start",
    paddingHorizontal: EDGE_INSET,
    paddingVertical: 8,
    // Opaque like the row it hides behind, so the revealed strip never shows the page through.
    backgroundColor: C.surface,
  },
  end: {
    alignItems: "flex-end",
  },
  pill: {
    // Grows to the row's height; its animated width comes from the drag.
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    overflow: "hidden",
  },
  icon: {
    alignItems: "center",
  },
})
