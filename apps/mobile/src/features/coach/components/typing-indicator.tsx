import { useEffect, useState } from "react"
import { StyleSheet, Text, View } from "react-native"
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated"

import { Palette as C } from "@/theme"

const DOT_CYCLE = 1200
const DOT_OFFSET = 160

/** What the coach is doing, in the order a long answer goes through it. */
const STATUS = [
  { after: 0, text: "Looking at your logs…" },
  { after: 7000, text: "Putting an answer together…" },
  { after: 20000, text: "Still working on it…" },
]

function Dot({ index }: { index: number }) {
  const reduced = useReducedMotion()
  const level = useSharedValue(0.3)
  useEffect(() => {
    // Reduce Motion keeps the dots still but visible; the status text still says it is working.
    if (reduced) return
    level.set(
      withDelay(
        index * DOT_OFFSET,
        withRepeat(
          withSequence(
            withTiming(1, { duration: DOT_CYCLE / 3, easing: Easing.inOut(Easing.quad) }),
            withTiming(0.3, { duration: DOT_CYCLE / 3, easing: Easing.inOut(Easing.quad) }),
            withTiming(0.3, { duration: DOT_CYCLE / 3 }),
          ),
          -1,
        ),
      ),
    )
    return () => cancelAnimation(level)
  }, [index, level, reduced])
  const style = useAnimatedStyle(() => ({
    opacity: level.get(),
    transform: [{ translateY: -3 * (level.get() - 0.3) }, { scale: 0.85 + 0.15 * level.get() }],
  }))
  return <Animated.View style={[styles.dot, style]} />
}

/** Three pulsing dots and a status line that moves on as the wait gets longer. */
export function TypingIndicator() {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const timers = STATUS.slice(1).map((item, index) =>
      setTimeout(() => setStage(index + 1), item.after),
    )
    return () => timers.forEach(clearTimeout)
  }, [])
  return (
    <View
      style={styles.row}
      accessibilityLabel="The coach is thinking"
      accessibilityLiveRegion="polite"
    >
      <View style={styles.dots}>
        {[0, 1, 2].map((index) => (
          <Dot key={index} index={index} />
        ))}
      </View>
      <Text style={styles.text}>{STATUS[stage].text}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 28 },
  dots: { flexDirection: "row", alignItems: "center", gap: 5, height: 14 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.accent },
  text: { fontSize: 14, color: C.textMuted },
})
