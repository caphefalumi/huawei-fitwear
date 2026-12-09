import * as Haptics from "expo-haptics"
import * as Notifications from "expo-notifications"
import { useEffect, useRef } from "react"
import { AccessibilityInfo, AppState, Platform, StyleSheet, Text, View } from "react-native"

import { useWatchStore } from "@/features/watch"
import { Palette as C } from "@/theme"

/** A reading older than this is not shown as the heart rate now. */
const FRESH_MS = 20_000
const ALERT_CHANNEL = "workout-alerts"

/**
 * Tells the wearer when the app is in the background, since the screen is then not in view. The
 * watch has already buzzed; this is the phone's copy. Fails quietly without notification access.
 */
async function notifyHighHeartRate(bpm: number, limit: number) {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return
  try {
    const { granted } = await Notifications.getPermissionsAsync()
    if (!granted) return
    if (Platform.OS === "android")
      await Notifications.setNotificationChannelAsync(ALERT_CHANNEL, {
        name: "Workout alerts",
        description: "Heart rate warnings during a workout",
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: "#9D2332",
      })
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Heart rate high",
        body: `${bpm} bpm, above your ${limit} bpm limit. Slow down and rest.`,
        sound: "default",
        data: { source: "voochealth-heart-rate" },
      },
      trigger: Platform.OS === "android" ? { channelId: ALERT_CHANNEL } : null,
    })
  } catch {
    // A warning that cannot be shown here is still on the watch.
  }
}

/**
 * The watch's heart rate during this workout, and its warning when the heart rate stays above the
 * limit. Shown only while readings for this workout are arriving.
 */
export function HeartRateBanner({ sessionId, now }: { sessionId: string; now: number }) {
  const heartRate = useWatchStore((state) =>
    state.heartRate?.id === sessionId ? state.heartRate : null,
  )
  const high = heartRate?.high ?? false
  const wasHigh = useRef(false)

  useEffect(() => {
    if (high && !wasHigh.current && heartRate) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {})
      // iOS does not read an alert out on its own.
      AccessibilityInfo.announceForAccessibility(
        `Heart rate high, ${heartRate.bpm} beats per minute. Slow down and rest.`,
      )
      if (AppState.currentState !== "active")
        void notifyHighHeartRate(heartRate.bpm, heartRate.limit)
    }
    wasHigh.current = high
  }, [high, heartRate])

  if (!heartRate || now - heartRate.receivedAt > FRESH_MS) return null
  if (high)
    return (
      <View
        style={[styles.banner, styles.high]}
        accessible
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        accessibilityLabel={`Heart rate high, ${heartRate.bpm} beats per minute, above your ${heartRate.limit} limit. Slow down and rest until it drops.`}
      >
        <Text style={styles.highTitle}>Heart rate high · {heartRate.bpm} bpm</Text>
        <Text style={styles.highBody}>
          Above your {heartRate.limit} bpm limit. Slow down and rest until it drops.
        </Text>
      </View>
    )
  return (
    <View
      style={[styles.banner, styles.calm]}
      accessible
      accessibilityLabel={`Heart rate ${heartRate.bpm} beats per minute`}
    >
      <Text style={styles.calmText}>♥ {heartRate.bpm} bpm</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  banner: { marginHorizontal: 20, marginTop: 8, borderRadius: 16 },
  calm: {
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: C.card,
  },
  calmText: { fontSize: 14, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  high: { padding: 14, gap: 4, backgroundColor: C.accent },
  highTitle: { fontSize: 16, fontWeight: "700", color: C.onAccent, fontVariant: ["tabular-nums"] },
  highBody: { fontSize: 14, lineHeight: 19, color: C.onAccent },
})
