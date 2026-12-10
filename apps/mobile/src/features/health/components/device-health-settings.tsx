import { isRunningInExpoGo } from "expo"
import { useState } from "react"
import { Platform, StyleSheet, Text, View } from "react-native"

import { Pressable } from "@/components/ui/pressable"
import { Toggle } from "@/components/ui/toggle"
import { fetchWorkoutHistory } from "@/features/workout/api/workout-api"
import type { WorkoutSession } from "@/features/workout/hooks/workout-hooks"
import { Palette as C } from "@/theme"

import {
  allowMealSync,
  allowWorkoutSync,
  openDeviceHealthSettings,
  readDeviceHealth,
  shareWorkoutWithDeviceHealth,
} from "../api/device-health"
import { useHealthPrefs } from "../store/health-prefs.store"

export function DeviceHealthSettings() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const syncWorkouts = useHealthPrefs((state) => state.syncWorkouts)
  const syncMeals = useHealthPrefs((state) => state.syncMeals)
  const update = useHealthPrefs((state) => state.update)
  if (Platform.OS !== "ios" && Platform.OS !== "android") return null
  const provider = Platform.OS === "ios" ? "Apple Health" : "Health Connect"
  if (isRunningInExpoGo()) {
    return (
      <Text style={styles.description}>
        {provider} needs a development build. You can still log workouts and weight in VoocHealth.
      </Text>
    )
  }

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setMessage(null)
    try {
      setMessage(await action())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Health access failed.")
    } finally {
      setBusy(false)
    }
  }

  async function read(metric: "weight" | "heartRate") {
    const result = await readDeviceHealth(metric)
    if (!result)
      return "No data available or access was not granted. Android reads the last 30 days."
    return `${metric === "weight" ? `${result.value.toFixed(1)} kg` : `${Math.round(result.value)} bpm`} · ${result.time.toLocaleString()}`
  }

  async function shareLatest() {
    let latest: WorkoutSession | undefined
    let offset = 0
    let count: number
    do {
      const page = await fetchWorkoutHistory(offset)
      count = page.count
      if (!page.sessions.length) break
      for (const session of page.sessions) {
        if (
          session.completedAt &&
          (!latest?.completedAt || session.completedAt > latest.completedAt)
        )
          latest = session
      }
      offset += page.sessions.length
    } while (offset < count)
    if (!latest) return "No completed workout to share."
    await shareWorkoutWithDeviceHealth(latest)
    return `Shared ${latest.sessionTitle} with ${provider}.`
  }

  return (
    <View>
      <Text style={styles.title}>{provider}</Text>
      <View style={styles.toggleRow}>
        <View style={styles.toggleCopy}>
          <Text style={styles.label}>Sync workouts</Text>
          <Text style={styles.description}>
            Each finished workout, with your watch's heart rate and an estimate of the energy it
            used, is saved to {provider}.
          </Text>
        </View>
        <Toggle
          accessibilityLabel={`Sync workouts to ${provider}`}
          value={syncWorkouts}
          disabled={busy}
          onValueChange={(on) => {
            if (!on) {
              update({ syncWorkouts: false })
              setMessage(null)
              return
            }
            void run(async () => {
              if (!(await allowWorkoutSync()))
                return `${provider} did not allow VoocHealth to save workouts. Allow it in ${provider} to sync.`
              update({ syncWorkouts: true })
              return `Finished workouts will be saved to ${provider}.`
            })
          }}
        />
      </View>
      <View style={styles.toggleRow}>
        <View style={styles.toggleCopy}>
          <Text style={styles.label}>Sync meals</Text>
          <Text style={styles.description}>
            The calories, protein, carbs and fat of meals you log in the last 7 days are saved to{" "}
            {provider}. Edits and deletes follow.
          </Text>
        </View>
        <Toggle
          accessibilityLabel={`Sync meals to ${provider}`}
          value={syncMeals}
          disabled={busy}
          onValueChange={(on) => {
            if (!on) {
              update({ syncMeals: false })
              setMessage(null)
              return
            }
            void run(async () => {
              if (!(await allowMealSync()))
                return `${provider} did not allow VoocHealth to save nutrition. Allow it in ${provider} to sync.`
              update({ syncMeals: true })
              return `Meals will be saved to ${provider}.`
            })
          }}
        />
      </View>
      <Text style={styles.description}>
        Reads health data only when you choose an action below. Readings are displayed here, not
        saved to your profile.
      </Text>
      {(
        [
          ["Read latest weight", () => read("weight")],
          ["Read latest heart rate", () => read("heartRate")],
          ["Share latest completed workout", shareLatest],
        ] as const
      ).map(([label, action]) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void run(action)}
          style={styles.row}
        >
          <Text style={styles.label}>{label}</Text>
        </Pressable>
      ))}
      {busy ? <Text style={styles.description}>Working…</Text> : null}
      {message ? (
        <Text accessibilityLiveRegion="polite" selectable style={styles.description}>
          {message}
        </Text>
      ) : null}
      {/* A refusal can only be undone in the system screen, so offer the way there. */}
      {message && /did not allow|not granted/.test(message) ? (
        <Pressable
          accessibilityRole="link"
          style={styles.settingsLink}
          onPress={() => void openDeviceHealthSettings().catch(() => undefined)}
        >
          <Text style={styles.settingsLinkText}>Open {provider} settings</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: "600", color: C.text, paddingBottom: 8 },
  description: { fontSize: 13, color: C.textMuted, paddingVertical: 6 },
  settingsLink: { alignSelf: "flex-start" },
  settingsLinkText: { fontSize: 14, fontWeight: "600", color: C.accent },
  row: {
    minHeight: 50,
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  label: { fontSize: 13, fontWeight: "600", color: C.text },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  toggleCopy: { flex: 1 },
})
