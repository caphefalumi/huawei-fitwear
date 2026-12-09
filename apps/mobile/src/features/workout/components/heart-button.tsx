import * as Haptics from "expo-haptics"
import { useEffect } from "react"
import { StyleSheet, View } from "react-native"
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

// The Lucide heart, on a 24 px grid so the stroke weight matches the tab bar icons.
const HEART =
  "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
const CROSS = "M6 6l12 12M18 6L6 18"

export function HeartIcon({
  size = 24,
  color = C.textMuted,
  filled = false,
}: {
  size?: number
  color?: string
  filled?: boolean
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d={HEART}
        stroke={color}
        strokeWidth={1.8}
        strokeLinejoin="round"
        fill={filled ? color : "none"}
      />
    </Svg>
  )
}

export function CrossIcon({ size = 24, color = C.textMuted }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={CROSS} stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  )
}

/**
 * The like toggle on an exercise row: an outline heart that fills with the accent when liked, the
 * way Hevy, Spotify and Strava do it. It is only ever a like: dislike lives on the swipe, so the
 * button never changes meaning between taps.
 */
export function HeartButton({
  liked,
  onPress,
  size = 24,
}: {
  liked: boolean
  onPress: () => void
  size?: number
}) {
  const reduced = useReducedMotion()
  const fill = useSharedValue(liked ? 1 : 0)

  useEffect(() => {
    fill.set(
      withTiming(liked ? 1 : 0, {
        // Entering takes the full beat; leaving is quicker.
        duration: liked ? Motion.duration.base : Motion.duration.fast,
        easing: EASE_OUT,
      }),
    )
  }, [liked, fill])

  const filledStyle = useAnimatedStyle(() => ({
    opacity: fill.get(),
    // The filled heart grows into place from 0.6; Reduce Motion keeps the fade and drops the growth.
    transform: [{ scale: reduced ? 1 : interpolate(fill.get(), [0, 1], [0.6, 1]) }],
  }))

  return (
    <Pressable
      hitSlop={4}
      accessibilityLabel={liked ? "Remove like" : "Like"}
      accessibilityState={{ selected: liked }}
      onPress={() => {
        // A light impact when it fills; a quieter tick when it empties.
        void (liked
          ? Haptics.selectionAsync()
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light))
        onPress()
      }}
      style={styles.target}
    >
      <View style={{ width: size, height: size }}>
        <HeartIcon size={size} color={C.textMuted} />
        <Animated.View style={[StyleSheet.absoluteFill, filledStyle]} pointerEvents="none">
          <HeartIcon size={size} color={C.accent} filled />
        </Animated.View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  target: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
})
