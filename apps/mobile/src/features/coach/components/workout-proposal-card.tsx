import * as Haptics from "expo-haptics"
import { router } from "expo-router"
import { useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { Button } from "@/components/ui"
import { useCoachWorkout } from "@/features/workout"
import { posthog } from "@/lib/analytics/posthog"
import { ApiError, apiErrorMessage } from "@/lib/api/client"
import { Palette as C } from "@/theme"

import { dismissProposal, saveProposal, type WorkoutProposal } from "../api/coach-api"

const restText = (seconds: number) =>
  seconds === 0
    ? "no rest"
    : seconds < 120
      ? `${seconds}s rest`
      : `${Math.round(seconds / 60)} min rest`

function failureText(cause: unknown, decision: "save" | "dismiss") {
  if (cause instanceof ApiError && cause.status === 410)
    return "This suggestion is out of date. Ask the coach for a new one."
  if (cause instanceof ApiError && cause.status === 409)
    return "You already decided on this workout. Ask the coach for a new one."
  return apiErrorMessage(cause, decision === "save" ? "this workout" : "this suggestion", "save")
}

/**
 * A workout the coach suggests, shown in full before anything changes: every exercise with its sets,
 * reps and rest, and which routine it would replace. Use this workout is the confirmation.
 */
export function WorkoutProposalCard({
  proposal,
  onChange,
}: {
  proposal: WorkoutProposal
  onChange: (status: WorkoutProposal["status"]) => void
}) {
  const { replaces, isToday, apply } = useCoachWorkout()
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const when = isToday ? "today's" : "your next"

  async function decide(decision: "save" | "dismiss") {
    if (busy) return
    setBusy(decision)
    setError(null)
    try {
      if (decision === "save") {
        // Keep it on the phone first, so the server never says "used" for a workout that didn't fit.
        try {
          apply({ title: proposal.title, exercises: proposal.exercises })
        } catch {
          setError(
            "This workout doesn't fit this version of the app. Update the app and try again.",
          )
          return
        }
        await saveProposal(proposal.id)
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
        onChange("saved")
      } else {
        await dismissProposal(proposal.id)
        onChange("dismissed")
      }
      posthog?.capture("coach_proposal_decided", { decision, kind: proposal.kind })
    } catch (cause) {
      setError(failureText(cause, decision))
    } finally {
      setBusy(null)
    }
  }

  if (proposal.status === "dismissed")
    return (
      <View style={[styles.card, styles.dismissed]}>
        <Text style={styles.muted}>Not used: {proposal.title}</Text>
      </View>
    )

  return (
    <View
      style={styles.card}
      accessible={false}
      accessibilityLabel={`Suggested workout: ${proposal.title}, ${proposal.exercises.length} exercises, about ${proposal.minutes} minutes`}
    >
      <View style={styles.body}>
        <Text style={styles.slot}>Workout</Text>
        <Text style={styles.title}>{proposal.title}</Text>
        <Text style={styles.muted}>
          {proposal.exercises.length} exercises · {proposal.sets} sets · about {proposal.minutes}{" "}
          min
        </Text>
        <View style={styles.items}>
          {proposal.exercises.map((item) => (
            <Text key={item.id} style={styles.item}>
              {item.name} · {item.sets} × {item.reps}
              {item.unit === "seconds" ? "s" : ""} · {restText(item.restSeconds)}
            </Text>
          ))}
        </View>
        {proposal.status === "saved" ? (
          <View style={styles.row} accessibilityLiveRegion="polite">
            <Text style={styles.saved}>✓ Now {when} workout</Text>
            <Button
              variant="secondary"
              label="View routine"
              onPress={() => router.push("/routine")}
              style={styles.button}
            />
          </View>
        ) : (
          <>
            <Text style={styles.muted}>
              {replaces
                ? `Replaces ${when} ${replaces} routine. You can reset it from the routine screen.`
                : "Your plan has no session to replace right now."}
            </Text>
            <View style={styles.row}>
              <Button
                label="Use this workout"
                accessibilityLabel={`Use ${proposal.title} as ${when} workout`}
                busy={busy === "save"}
                disabled={busy !== null || !replaces}
                onPress={() => void decide("save")}
                style={styles.button}
              />
              <Button
                variant="secondary"
                label="Not now"
                accessibilityLabel={`Don't use ${proposal.title}`}
                busy={busy === "dismiss"}
                disabled={busy !== null}
                onPress={() => void decide("dismiss")}
                style={styles.button}
              />
            </View>
          </>
        )}
        {error ? (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    overflow: "hidden",
  },
  dismissed: { padding: 12, backgroundColor: C.background },
  body: { padding: 12, gap: 4 },
  slot: { fontSize: 12, fontWeight: "600", color: C.accent, textTransform: "uppercase" },
  title: { fontSize: 16, fontWeight: "600", color: C.text },
  muted: { fontSize: 13, lineHeight: 18, color: C.textMuted },
  items: { gap: 2, paddingTop: 4 },
  item: { fontSize: 13, color: C.text },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8, flexWrap: "wrap" },
  button: { minHeight: 40, paddingHorizontal: 14 },
  saved: { fontSize: 14, fontWeight: "600", color: C.text, flexShrink: 1 },
  error: { fontSize: 13, color: C.accent, paddingTop: 4 },
})
