import { router } from "expo-router"
import { StyleSheet, Text } from "react-native"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

import { useStreak } from "../hooks/use-streak"
import { MOOD_TEXT } from "../utils/streak"
import { Pet } from "./pet"

/** The home screen's streak counter. Opens the pet. */
export function StreakChip() {
  const streak = useStreak()
  const days = `${streak.count} ${streak.count === 1 ? "day" : "days"}`
  // Offline before any history arrived, the count is unknown rather than zero.
  const known = !streak.loading && !streak.unavailable
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        !known
          ? streak.loading
            ? "Streak, loading"
            : "Streak, not loaded"
          : `Streak ${days}, ${MOOD_TEXT[streak.mood].title}${streak.atRisk ? ", log something today to keep it" : ""}`
      }
      hitSlop={8}
      pressScale={Motion.pressScale}
      style={[styles.chip, known && streak.atRisk && styles.atRisk]}
      onPress={() => router.push("/streak")}
    >
      <Pet mood={streak.mood} stage={streak.stage} size={26} />
      <Text style={styles.count}>{known ? streak.count : "–"}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 3,
    paddingRight: 10,
    paddingVertical: 3,
    // A pill: Pressable keeps the tap target 44 tall.
    borderRadius: 999,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
  },
  atRisk: { borderColor: C.accent },
  count: {
    minWidth: 10,
    textAlign: "center",
    fontSize: 14,
    fontWeight: "700",
    color: C.text,
    fontVariant: ["tabular-nums"],
  },
})
