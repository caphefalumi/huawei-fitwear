import { router } from "expo-router"
import { useCallback, useEffect, useState } from "react"
import { AppState, Linking, StyleSheet, Text, View } from "react-native"

import { BackHeader, Button, Card, PageHeading, Screen } from "@/components/ui"
import { Toggle } from "@/components/ui/toggle"
import { mealTypeLabel, useMeals } from "@/features/meals"
import { posthog } from "@/lib/analytics/posthog"
import { Palette as C } from "@/theme"

import { permissionState, requestPermission, type PermissionState } from "../api/scheduler"
import { useReminderPrefs, type ReminderSettings } from "../store/reminder-prefs.store"
import {
  GRACE_MINUTES,
  MIN_LOGS,
  REMINDED_MEALS,
  STREAK_REMINDER_MINUTES,
  usualMealTimes,
} from "../utils/reminder-plan"

export const formatMinutes = (minutes: number) =>
  new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })

/** Permission plus the toggles, shared by the settings screen and the streak offer. */
export function useReminderToggle() {
  const update = useReminderPrefs((state) => state.update)
  const [permission, setPermission] = useState<PermissionState | null>(null)
  const refresh = useCallback(() => {
    void permissionState()
      .then(setPermission)
      .catch(() => setPermission("unsupported"))
  }, [])
  useEffect(() => {
    useReminderPrefs.getState().load()
    refresh()
    // Access may be changed in the system settings while the app is in the background.
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh()
    })
    return () => subscription.remove()
  }, [refresh])

  const turn = async (key: "meals" | "streak", on: boolean) => {
    if (!on) {
      update({ [key]: false, offered: true } as Partial<ReminderSettings>)
      return
    }
    const state = await requestPermission()
    setPermission(state)
    if (state !== "granted") return
    update({ [key]: true, offered: true } as Partial<ReminderSettings>)
    posthog?.capture("reminders_enabled", { kind: key })
  }
  return { permission, turn }
}

export function NotificationsScreen() {
  const meals = useReminderPrefs((state) => state.meals)
  const streak = useReminderPrefs((state) => state.streak)
  const { permission, turn } = useReminderToggle()
  const { history } = useMeals()
  const usual = usualMealTimes(history, new Date())
  const denied = permission === "denied"
  const unsupported = permission === "unsupported"

  return (
    <Screen>
      <BackHeader label="Settings" onPress={() => router.back()} />
      <PageHeading
        title="Notifications"
        subtitle="Reminders arrive only when you'd want them, and never at night."
      />

      {denied ? (
        <Card style={styles.warning}>
          <Text style={styles.label}>Notifications are off for VoocHealth</Text>
          <Text style={styles.muted}>Allow them in your phone's settings to get reminders.</Text>
          <Button
            variant="secondary"
            label="Open settings"
            onPress={() => void Linking.openSettings()}
            style={styles.button}
          />
        </Card>
      ) : null}
      {unsupported ? (
        <Text style={styles.muted}>Reminders are available in the Android and iOS apps.</Text>
      ) : null}

      <Card>
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={styles.label}>Meal reminders</Text>
            <Text style={styles.muted}>
              Learns when you usually eat and reminds you only when a meal isn't logged{" "}
              {GRACE_MINUTES} minutes after that.
            </Text>
          </View>
          <Toggle
            accessibilityLabel="Meal reminders"
            value={meals && !denied}
            disabled={unsupported || permission === null}
            onValueChange={(on) => void turn("meals", on)}
          />
        </View>
        <View style={styles.times}>
          {REMINDED_MEALS.map((type) => {
            const minutes = usual[type]
            return (
              <View key={type} style={styles.timeRow}>
                <Text style={styles.body}>{mealTypeLabel(type)}</Text>
                <Text style={styles.muted}>
                  {minutes === undefined
                    ? `Log it ${MIN_LOGS} times to learn`
                    : `usually ${formatMinutes(minutes)}`}
                </Text>
              </View>
            )
          })}
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={styles.label}>Streak reminder</Text>
            <Text style={styles.muted}>
              At {formatMinutes(STREAK_REMINDER_MINUTES)} if nothing is logged yet, and a nudge from
              your voọc after two days away.
            </Text>
          </View>
          <Toggle
            accessibilityLabel="Streak reminder"
            value={streak && !denied}
            disabled={unsupported || permission === null}
            onValueChange={(on) => void turn("streak", on)}
          />
        </View>
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  warning: { gap: 4, borderWidth: 1, borderColor: C.accentSoft },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, gap: 4 },
  label: { fontSize: 15, fontWeight: "600", color: C.text },
  body: { fontSize: 14, color: C.text },
  muted: { fontSize: 13, color: C.textMuted },
  button: { marginTop: 8 },
  times: {
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
  },
  timeRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
})
