import { router } from "expo-router"
import { useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { BackHeader, Button, Card, PageHeading, Screen } from "@/components/ui"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Toggle } from "@/components/ui/toggle"
import { useAuth } from "@/features/auth"
import { captureException } from "@/lib/analytics/posthog"
import { Palette as C } from "@/theme"

import { AppCacheSettings } from "../components/app-cache-settings"
import { MenuGroup, MenuRow } from "../components/menu"
import { useDeveloperMode } from "../store/developer-mode.store"

export function SettingsScreen() {
  const { signOut } = useAuth()
  const developerMode = useDeveloperMode((state) => state.enabled)
  const developerFeatures = useDeveloperMode((state) => state.features)
  const toggleDeveloperMode = useDeveloperMode((state) => state.toggle)
  // Asked first, as Hevy, Strong and Garmin Connect do: a stray tap should not end the session.
  const [confirmingSignOut, setConfirmingSignOut] = useState(false)

  return (
    <Screen>
      <BackHeader label="Profile" onPress={() => router.back()} />
      <PageHeading title="Settings" />
      <MenuGroup title="General">
        <MenuRow label="Notifications" onPress={() => router.push("/notifications")} />
        <MenuRow label="App icon" onPress={() => router.push("/app-icon")} />
      </MenuGroup>
      <Card>
        <AppCacheSettings />
      </Card>
      <MenuGroup title="Developer settings">
        <View style={styles.row}>
          <Text style={styles.label}>Developer mode</Text>
          <Toggle
            accessibilityLabel="Developer mode"
            value={developerMode}
            onValueChange={toggleDeveloperMode}
          />
        </View>
        {developerMode ? (
          <MenuRow label="Developer options" onPress={() => router.push("/developer-options")} />
        ) : null}
        {developerMode ? (
          <MenuRow label="Network and logs" onPress={() => router.push("/developer-logs")} />
        ) : null}
        {developerMode && developerFeatures.coach ? (
          <MenuRow label="AI coach" onPress={() => router.push("/coach")} />
        ) : null}
        {developerMode && developerFeatures.testError ? (
          <MenuRow
            label="Send test error"
            onPress={() => captureException(new Error("First error"))}
          />
        ) : null}
      </MenuGroup>
      <Button variant="secondary" label="Sign out" onPress={() => setConfirmingSignOut(true)} />
      <ConfirmDialog
        visible={confirmingSignOut}
        title="Sign out?"
        message="Your meals, workouts and settings are kept for when you sign back in."
        cancelLabel="Cancel"
        confirmLabel="Sign out"
        onCancel={() => setConfirmingSignOut(false)}
        onConfirm={() => {
          setConfirmingSignOut(false)
          void signOut()
        }}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  label: { flex: 1, fontSize: 15, fontWeight: "500", color: C.text },
})
