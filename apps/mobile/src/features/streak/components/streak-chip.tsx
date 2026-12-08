import { router } from "expo-router"
import { StyleSheet, Text } from "react-native"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"

import { useStreak } from "../hooks/use-streak"
import { MOOD_TEXT } from "../utils/streak"
import { Pet } from "./pet"

/** The home screen's streak counter. Opens the pet. */
export function StreakChip() {
  const streak = useStreak()
  const days = `${streak.count} ${streak.count === 1 ? "day" : "days"}`
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        streak.loading
          ? "Streak, loading"
          : `Streak ${days}, ${MOOD_TEXT[streak.mood].title}${streak.atRisk ? ", log something today to keep it" : ""}`
      }
      hitSlop={8}
      style={[styles.chip, streak.atRisk && !streak.loading && styles.atRisk]}
      onPress={() => router.push("/streak")}
    >
      <Pet mood={streak.mood} stage={streak.stage} size={26} />
      <Text style={styles.count}>{streak.loading ? "–" : streak.count}</Text>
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
