import { router } from "expo-router"
import { StyleSheet, Text, View } from "react-native"

import { Card } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

/** What the user's day says they are likely to ask next, most pressing first. */
export function entryPrompts({
  kcalLeft,
  trainToday,
  injured,
}: {
  /** Negative when the day is over target; null when targets are unknown. */
  kcalLeft: number | null
  /** A planned session not done yet. */
  trainToday: boolean
  injured: boolean
}) {
  const prompts: string[] = []
  if (injured) prompts.push("How should I train around my injury?")
  if (trainToday) prompts.push("What should I train today?")
  if (kcalLeft !== null && kcalLeft >= 150)
    prompts.push(`What should I eat with ${kcalLeft.toLocaleString("en-US")} kcal left?`)
  else if (kcalLeft !== null && kcalLeft < 0) prompts.push("How do I get back on track tomorrow?")
  prompts.push("Am I on track this week?")
  return prompts.slice(0, 2)
}

/** Opens the coach with a question already asked. */
export function openCoach(ask?: string) {
  router.push(ask ? { pathname: "/coach", params: { ask } } : "/coach")
}

/**
 * The coach's place on Home, as fitness apps with an assistant do it: a box that looks like the
 * chat's own composer, and two questions picked from the user's day.
 */
export function CoachEntryCard(props: Parameters<typeof entryPrompts>[0]) {
  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Coach
        </Text>
        <Text style={styles.subtitle}>Answers from your meals, workouts and recovery</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Ask the coach"
        pressScale={Motion.pressScale}
        onPress={() => openCoach()}
        style={styles.field}
      >
        <Text style={styles.placeholder} numberOfLines={1}>
          Ask about meals, workouts or habits
        </Text>
        <View style={styles.send}>
          <Text style={styles.sendArrow}>↑</Text>
        </View>
      </Pressable>
      <View style={styles.prompts}>
        {entryPrompts(props).map((prompt) => (
          <Pressable
            key={prompt}
            accessibilityRole="button"
            accessibilityHint="Asks the coach"
            pressScale={Motion.pressScale}
            onPress={() => openCoach(prompt)}
            style={styles.prompt}
          >
            <Text style={styles.promptLabel}>{prompt}</Text>
          </Pressable>
        ))}
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { gap: 12 },
  header: { gap: 2 },
  title: { fontSize: 14, fontWeight: "600", color: C.text },
  subtitle: { fontSize: 12, color: C.textMuted },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 5,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.background,
  },
  placeholder: { flex: 1, fontSize: 14, color: C.textMuted },
  send: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.accent,
  },
  sendArrow: { fontSize: 18, fontWeight: "700", color: C.onAccent },
  prompts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  prompt: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: "center",
    borderRadius: 18,
    backgroundColor: C.accentTint,
  },
  promptLabel: { fontSize: 13, color: C.accent, fontWeight: "500" },
})
