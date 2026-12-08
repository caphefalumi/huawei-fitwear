import { StyleSheet, Text, View } from "react-native"

import { Button, Card } from "@/components/ui"
import { Palette as C } from "@/theme"

import { notificationsSupported } from "../api/scheduler"
import { useReminderToggle } from "../screens/notifications-screen"
import { useReminderPrefs } from "../store/reminder-prefs.store"

/** Offered on the streak screen, as Duolingo offers its reminder, until it is turned on. */
export function StreakReminderOffer() {
  const on = useReminderPrefs((state) => state.streak)
  const { permission, turn } = useReminderToggle()
  if (!notificationsSupported || on || permission === null || permission === "unsupported")
    return null
  return (
    <Card>
      <View style={styles.text}>
        <Text style={styles.title}>Never lose your streak</Text>
        <Text style={styles.body}>
          {permission === "denied"
            ? "Notifications are off for VoocHealth. Turn them on in Settings › Notifications."
            : "Get one reminder in the evening when nothing is logged yet."}
        </Text>
      </View>
      {permission === "denied" ? null : (
        <Button label="Remind me" onPress={() => void turn("streak", true)} style={styles.button} />
      )}
    </Card>
  )
}

const styles = StyleSheet.create({
  text: { gap: 4 },
  title: { fontSize: 16, fontWeight: "600", color: C.text },
  body: { fontSize: 14, color: C.textMuted },
  button: { marginTop: 12 },
})
