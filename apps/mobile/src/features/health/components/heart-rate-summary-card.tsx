import { StyleSheet, Text, View } from "react-native"

import { Palette as C } from "@/theme"

import { activeCalories, type BodyProfile } from "../utils/calories"
import {
  maxHeartRate,
  workoutHeartRate,
  ZONE_NAMES,
  type HeartRateSample,
} from "../utils/heart-rate"

/** Fewer readings than this say too little to call a summary. */
const MIN_READINGS = 30

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`

/**
 * What the watch's heart rate says about the workout just done: average, peak, an estimate of
 * the energy used, the best minute of recovery and the time in each zone. Shown only when the
 * watch sent enough readings.
 */
export function HeartRateSummaryCard({
  samples,
  startedAt,
  completedAt,
  body,
}: {
  samples: HeartRateSample[]
  startedAt: number
  completedAt: number
  body: BodyProfile
}) {
  if (samples.length < MIN_READINGS) return null
  const max = maxHeartRate(body.birthDate)
  const summary = workoutHeartRate(samples, max)
  if (!summary) return null
  const kcal = activeCalories(samples, startedAt, completedAt, body)
  const zones = summary.zones
  const total = zones.reduce((sum, seconds) => sum + seconds, 0)
  const longest = zones.indexOf(Math.max(...zones))
  const stats: [string, string][] = [
    ["Average", `${summary.average} bpm`],
    ["Peak", `${summary.max} bpm`],
    ...(kcal !== null ? [["Active energy", `~${kcal} kcal`] as [string, string]] : []),
    ...(summary.recovery !== null
      ? [["Best recovery", `−${summary.recovery} bpm in 1 min`] as [string, string]]
      : []),
  ]
  const label = `Heart rate. ${stats.map(([name, value]) => `${name} ${value}`).join(". ")}. Most time in ${ZONE_NAMES[longest]}.`
  return (
    <View style={styles.card} accessible accessibilityLabel={label}>
      <Text style={styles.title}>Heart rate</Text>
      <View style={styles.stats}>
        {stats.map(([name, value]) => (
          <View key={name} style={styles.stat}>
            <Text style={styles.value}>{value}</Text>
            <Text style={styles.name}>{name}</Text>
          </View>
        ))}
      </View>
      {total > 0 ? (
        <>
          <View style={styles.bar}>
            {zones.map((seconds, index) =>
              seconds > 0 ? (
                <View
                  key={ZONE_NAMES[index]}
                  style={{ flex: seconds, backgroundColor: C.accent, opacity: 0.25 + index * 0.19 }}
                />
              ) : null,
            )}
          </View>
          <Text style={styles.caption}>
            Most time in {ZONE_NAMES[longest]!.toLowerCase()} ({minutes(zones[longest]!)}). Zones
            are shares of your estimated maximum, {max} bpm.
          </Text>
        </>
      ) : null}
      {kcal !== null ? (
        <Text style={styles.caption}>
          Energy is an estimate from heart rate, age, sex and weight; a wrist sensor can misread
          under load.
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 20, padding: 16, gap: 12 },
  title: { fontSize: 16, fontWeight: "700", color: C.text },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  stat: { flexGrow: 1, flexBasis: "40%", gap: 2 },
  value: { fontSize: 18, fontWeight: "700", color: C.text, fontVariant: ["tabular-nums"] },
  name: { fontSize: 13, color: C.textMuted },
  bar: { flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden" },
  caption: { fontSize: 13, lineHeight: 18, color: C.textMuted },
})
