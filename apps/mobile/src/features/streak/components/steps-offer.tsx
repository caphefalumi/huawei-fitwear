import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Platform, StyleSheet, Text } from "react-native"

import { showToast } from "@/components/feedback/toast"
import { Button, Card } from "@/components/ui"
import { useAuth } from "@/features/auth"
import { requestStepsAccess, stepsAccess } from "@/features/health/api/device-health"
import { captureException, posthog } from "@/lib/analytics/posthog"
import { Palette as C } from "@/theme"

import { STEP_GOAL } from "../hooks/use-streak"

/**
 * Asks for steps when the phone can count them but the app may not read them yet, such as for
 * users who connected health data before steps kept the streak. Hidden otherwise.
 */
export function StepsOffer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const access = useQuery({
    queryKey: ["streak", "steps-access"],
    enabled: Platform.OS !== "web",
    queryFn: () => stepsAccess().catch(() => "unsupported" as const),
  })
  if (access.data !== "missing") return null

  async function allow() {
    setBusy(true)
    try {
      const granted = await requestStepsAccess()
      posthog?.capture("streak_steps_requested", { granted })
      if (!granted)
        showToast({
          message: `Steps were not allowed. You can change this in ${Platform.OS === "ios" ? "the Health app" : "Health Connect"}.`,
        })
      await queryClient.invalidateQueries({ queryKey: ["streak", "steps-access"] })
      await queryClient.invalidateQueries({
        queryKey: ["streak", user?.id ?? "signed-out", "step-days"],
      })
    } catch (error) {
      captureException(error)
      showToast({ message: "Could not ask for steps. Try again." })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        Count your steps too
      </Text>
      <Text style={styles.body}>
        Walking {STEP_GOAL.toLocaleString("en-US")} steps keeps your streak on days without a meal
        or a workout.
      </Text>
      <Button
        variant="secondary"
        label="Allow steps"
        busy={busy}
        disabled={busy}
        onPress={() => void allow()}
        style={styles.button}
      />
    </Card>
  )
}

const styles = StyleSheet.create({
  title: { fontSize: 16, fontWeight: "600", color: C.text, marginBottom: 6 },
  body: { fontSize: 14, lineHeight: 20, color: C.textMuted },
  button: { marginTop: 14 },
})
