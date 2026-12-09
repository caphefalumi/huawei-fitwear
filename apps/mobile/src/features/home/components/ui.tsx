import { useEffect } from "react"
import { StyleSheet, Text, View } from "react-native"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

export function MacroBar({
  label,
  value,
  target,
  unit,
  note,
}: {
  label: string
  value: number
  target: number
  unit: string
  note?: string
}) {
  const fill = Math.max(0, Math.min(1, value / target))
  const reduced = useReducedMotion()
  const shown = useSharedValue(0)

  useEffect(() => {
    shown.set(
      reduced ? fill : withTiming(fill, { duration: Motion.duration.slow, easing: EASE_OUT }),
    )
  }, [fill, reduced, shown])

  // The fill is the track's only child, so animating its width re-lays-out nothing else, and
  // keeps the rounded end that a horizontal scale would squash.
  const fillStyle = useAnimatedStyle(() => ({ width: `${shown.get() * 100}%` }))
  return (
    <View style={styles.macro}>
      <View style={styles.macroRow}>
        <Text style={styles.macroLabel}>{label}</Text>
        <Text style={styles.macroValue}>
          {value} / {target} {unit}
        </Text>
      </View>
      <View style={styles.track}>
        <Animated.View style={[styles.fill, fillStyle]} />
      </View>
      {note ? <Text style={styles.macroNote}>{note}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  macro: {
    gap: 4,
  },
  macroRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  macroLabel: {
    fontSize: 11,
    color: C.textMuted,
  },
  macroValue: {
    fontSize: 11,
    fontWeight: "600",
    color: C.text,
  },
  track: {
    height: 5,
    borderRadius: 100,
    backgroundColor: C.card,
    overflow: "hidden",
  },
  fill: {
    height: 5,
    borderRadius: 100,
    backgroundColor: C.accent,
  },
  macroNote: {
    fontSize: 11,
    color: C.textMuted,
  },
})
