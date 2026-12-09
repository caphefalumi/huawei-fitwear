import { StyleSheet, Text, View } from "react-native"

import { Card } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { Toggle } from "@/components/ui/toggle"
import { useAuth } from "@/features/auth"
import { Palette as C } from "@/theme"

import { useHealthPrefs } from "../store/health-prefs.store"
import { ageOn, heartRateLimit, MAX_LIMIT, MIN_LIMIT } from "../utils/heart-rate"

const STEP = 5

/**
 * The high heart rate warning during workouts, as Garmin and Samsung Health offer it: on by
 * default, at the estimated maximum for the wearer's age, and adjustable.
 */
export function HeartRateAlertCard() {
  const birthDate = useAuth().user?.birthDate
  const { heartRateAlerts, heartRateLimit: own, update } = useHealthPrefs()
  const limit = heartRateLimit(birthDate, own)
  const age = ageOn(birthDate)
  const change = (delta: number) =>
    update({ heartRateLimit: Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, limit + delta)) })

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text style={styles.title}>High heart rate warning</Text>
          <Text style={styles.detail}>
            During a workout, the watch buzzes and this phone warns you when your heart rate stays
            above the limit for 10 seconds.
          </Text>
        </View>
        <Toggle
          accessibilityLabel="High heart rate warning"
          value={heartRateAlerts}
          onValueChange={(value) => update({ heartRateAlerts: value })}
        />
      </View>
      {heartRateAlerts ? (
        <>
          <View style={styles.limitRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Lower the limit"
              disabled={limit <= MIN_LIMIT}
              onPress={() => change(-STEP)}
              style={styles.step}
            >
              <Text style={styles.stepLabel}>−</Text>
            </Pressable>
            <Text
              style={styles.limit}
              accessibilityLabel={`Limit, ${limit} beats per minute`}
              accessibilityLiveRegion="polite"
            >
              {limit} bpm
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Raise the limit"
              disabled={limit >= MAX_LIMIT}
              onPress={() => change(STEP)}
              style={styles.step}
            >
              <Text style={styles.stepLabel}>+</Text>
            </Pressable>
          </View>
          <Text style={styles.detail}>
            {own !== null
              ? "Your own limit."
              : age !== null
                ? `Your estimated maximum at ${age}, from your birth date.`
                : "Add your birth date in Profile to fit the limit to your age."}
          </Text>
          {own !== null ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => update({ heartRateLimit: null })}
              hitSlop={8}
            >
              <Text style={styles.link}>Use the limit for my age</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  copy: { flex: 1, gap: 4 },
  title: { fontSize: 16, fontWeight: "600", color: C.text },
  detail: { fontSize: 13, lineHeight: 19, color: C.textMuted },
  limitRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 20 },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.accentTint,
  },
  stepLabel: { fontSize: 22, fontWeight: "600", color: C.accent },
  limit: { fontSize: 22, fontWeight: "700", color: C.text, fontVariant: ["tabular-nums"] },
  link: { fontSize: 14, fontWeight: "600", color: C.accent },
})
