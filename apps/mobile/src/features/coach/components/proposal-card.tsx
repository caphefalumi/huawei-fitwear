import { useQueryClient } from "@tanstack/react-query"
import * as Haptics from "expo-haptics"
import { Image } from "expo-image"
import { router } from "expo-router"
import { useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { Button } from "@/components/ui"
import { useAuth } from "@/features/auth"
import { localDate, MealPhoto, mealsQueryKeys, mealTypeLabel } from "@/features/meals"
import { posthog } from "@/lib/analytics/posthog"
import { apiErrorMessage } from "@/lib/api/client"
import { Palette as C } from "@/theme"

import { dismissProposal, saveProposal, type MealProposal, type Proposal } from "../api/coach-api"
import { WorkoutProposalCard } from "./workout-proposal-card"

/** "today", "tomorrow" or the weekday, as the user would say it. */
export function dayName(date: string, today = localDate()) {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000)
  if (days === 0) return "today"
  if (days === 1) return "tomorrow"
  if (days === -1) return "yesterday"
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" })
}

/**
 * A meal the coach suggests, shown in full before anything is written: the photo, every item, the
 * day and the meal it goes to. Save is the confirmation; until then nothing is logged.
 */
export function ProposalCard({
  proposal,
  onChange,
}: {
  proposal: Proposal
  onChange: (status: Proposal["status"]) => void
}) {
  return proposal.kind === "use_workout" ? (
    <WorkoutProposalCard proposal={proposal} onChange={onChange} />
  ) : (
    <MealProposalCard proposal={proposal} onChange={onChange} />
  )
}

function MealProposalCard({
  proposal,
  onChange,
}: {
  proposal: MealProposal
  onChange: (status: MealProposal["status"]) => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const slot = `${dayName(proposal.date)}'s ${proposal.mealType}`

  async function decide(decision: "save" | "dismiss") {
    if (busy) return
    setBusy(decision)
    setError(null)
    try {
      if (decision === "save") {
        await saveProposal(proposal.id)
        if (user) await queryClient.invalidateQueries({ queryKey: mealsQueryKeys.all(user.id) })
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
        onChange("saved")
      } else {
        await dismissProposal(proposal.id)
        onChange("dismissed")
      }
      posthog?.capture("coach_proposal_decided", { decision, kind: proposal.kind })
    } catch (cause) {
      setError(apiErrorMessage(cause, decision === "save" ? "this meal" : "this suggestion"))
    } finally {
      setBusy(null)
    }
  }

  if (proposal.status === "dismissed")
    return (
      <View style={[styles.card, styles.dismissed]}>
        <Text style={styles.muted}>Not saved: {proposal.title}</Text>
      </View>
    )

  return (
    <View
      style={styles.card}
      accessible={false}
      accessibilityLabel={`Suggested ${slot}: ${proposal.title}, ${proposal.totals.kcal} kcal`}
    >
      {proposal.photo?.kind === "meal" ? (
        <MealPhoto
          mealId={proposal.photo.mealId}
          imageUrl={proposal.photo.imageUrl}
          mealName={proposal.title}
          interactive={false}
          style={styles.photo}
        />
      ) : proposal.photo?.kind === "food" ? (
        <View>
          <Image
            source={{ uri: proposal.photo.url }}
            style={styles.photo}
            contentFit="cover"
            transition={150}
            accessibilityLabel={proposal.title}
          />
          {proposal.photo.credit ? (
            <Text style={styles.credit} numberOfLines={1}>
              Photo: {proposal.photo.credit}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.body}>
        <Text style={styles.slot}>
          {mealTypeLabel(proposal.mealType)} · {dayName(proposal.date)}
        </Text>
        <Text style={styles.title}>{proposal.title}</Text>
        <Text style={styles.muted}>
          {proposal.totals.kcal} kcal · {Math.round(proposal.totals.proteinG)} g protein ·{" "}
          {Math.round(proposal.totals.carbsG)} g carbs · {Math.round(proposal.totals.fatG)} g fat
        </Text>
        {proposal.items.length > 1 ? (
          <View style={styles.items}>
            {proposal.items.map((item, index) => (
              <Text key={`${item.name}-${index}`} style={styles.item}>
                {item.name} · {item.grams} g · {item.kcal} kcal
              </Text>
            ))}
          </View>
        ) : null}
        {proposal.status === "saved" ? (
          <View style={styles.row} accessibilityLiveRegion="polite">
            <Text style={styles.saved}>✓ Saved to {slot}</Text>
            <Button
              variant="secondary"
              label="View meals"
              onPress={() => router.push("/meals-history")}
              style={styles.button}
            />
          </View>
        ) : (
          <View style={styles.row}>
            <Button
              label={`Save to ${dayName(proposal.date)}`}
              accessibilityLabel={`Save ${proposal.title} as ${slot}`}
              busy={busy === "save"}
              disabled={busy !== null}
              onPress={() => void decide("save")}
              style={styles.button}
            />
            <Button
              variant="secondary"
              label="Not now"
              accessibilityLabel={`Don't save ${proposal.title}`}
              busy={busy === "dismiss"}
              disabled={busy !== null}
              onPress={() => void decide("dismiss")}
              style={styles.button}
            />
          </View>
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
  photo: { width: "100%", height: 150, backgroundColor: C.card },
  credit: { fontSize: 11, color: C.textMuted, paddingHorizontal: 12, paddingTop: 4 },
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
