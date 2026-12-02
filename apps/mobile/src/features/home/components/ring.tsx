import { useEffect } from "react"
import { StyleSheet, Text, View } from "react-native"
import Animated, {
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import Svg, { Circle } from "react-native-svg"

import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"

/** Ring frame size from Figma (node 4:3836, "Nutrition" body). */
const SIZE = 112
const R = 46
const LEN = 2 * Math.PI * R

/** Long enough to read as the day filling up, as Apple Fitness rings do; data, not UI chrome. */
const FILL_MS = 600

const ACircle = Animated.createAnimatedComponent(Circle)

export function NutritionRing({
  kcal,
  over = false,
  progress,
}: {
  /** Kcal left, or kcal over the target when `over` is set. */
  kcal: number
  over?: boolean
  progress: number
}) {
  const fill = Math.max(0, Math.min(1, progress))
  const reduced = useReducedMotion()
  const shown = useSharedValue(0)

  // Fills once when Home first appears, then moves from where it is when a meal changes it.
  useEffect(() => {
    shown.set(reduced ? fill : withTiming(fill, { duration: FILL_MS, easing: EASE_OUT }))
  }, [fill, reduced, shown])

  const arc = useAnimatedProps(() => ({ strokeDashoffset: LEN * (1 - shown.get()) }))

  return (
    <View style={styles.ring}>
      {/* Turned a quarter so the arc starts at 12 o'clock, as Apple's rings do. */}
      <Svg width={SIZE} height={SIZE} style={styles.fromTop}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke={C.card} strokeWidth={10} />
        <ACircle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          fill="none"
          stroke={C.accent}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={LEN}
          animatedProps={arc}
        />
      </Svg>
      <View style={styles.center}>
        <Text style={styles.value}>{kcal.toLocaleString("en-US")}</Text>
        <Text style={styles.label}>{over ? "kcal over" : "kcal left"}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  ring: {
    width: SIZE,
    height: SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  fromTop: {
    transform: [{ rotate: "-90deg" }],
  },
  center: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  value: {
    fontSize: 18,
    fontWeight: "700",
    color: C.text,
  },
  label: {
    fontSize: 9,
    color: C.textMuted,
  },
})
