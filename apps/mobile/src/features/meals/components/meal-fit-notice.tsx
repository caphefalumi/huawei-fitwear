import { Image } from "expo-image"
import { useEffect, useMemo } from "react"
import { StyleSheet, Text, View } from "react-native"
import Animated, { FadeIn, FadeOut } from "react-native-reanimated"

import { useAuth } from "@/features/auth"
import { posthog } from "@/lib/analytics/posthog"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

import {
  localDate,
  useDaySummary,
  type MealEstimate,
  type MealItem,
  type MealType,
} from "../hooks/meals-hooks"
import { mealFit, reasonText } from "../utils/meal-fit"
import { icons } from "./meals-ui"

/**
 * A heads-up under a meal that is about to be logged, when it is fast food or sweets, or does
 * not suit the user's goal. It explains with the meal's own numbers and never blocks logging.
 */
export function MealFitNotice({
  items,
  totals,
  mealType,
}: {
  items: MealItem[]
  totals: MealEstimate
  mealType: MealType
}) {
  const { user } = useAuth()
  // A meal being logged now counts toward today, whatever day the journal shows.
  const summary = useDaySummary(localDate())
  const fit = useMemo(
    () =>
      mealFit({
        items,
        totals,
        mealType,
        goal: user?.fitnessGoal ?? null,
        calorieTargetKcal: summary?.targets?.calorieTargetKcal ?? null,
        consumedKcal: summary?.consumed.caloriesKcal ?? 0,
      }),
    [items, totals, mealType, user?.fitnessGoal, summary],
  )

  const kinds = fit?.reasons.map((reason) => reason.kind).join(",") ?? ""
  useEffect(() => {
    if (kinds) posthog?.capture("meal_fit_warning_shown", { reasons: kinds })
  }, [kinds])

  if (!fit) return null
  return (
    // It appears and leaves as portions change, so it fades the way the meal's rows do.
    <Animated.View
      entering={FadeIn.duration(Motion.duration.base)}
      exiting={FadeOut.duration(Motion.duration.fast)}
      accessibilityLiveRegion="polite"
      style={styles.card}
    >
      <View style={styles.header}>
        <Image
          accessible={false}
          source={icons.alert}
          style={styles.icon}
          contentFit="contain"
          tintColor={C.accent}
        />
        <Text accessibilityRole="header" style={styles.title}>
          {fit.title}
        </Text>
      </View>
      {fit.reasons.map((reason) => (
        <Text key={reason.kind} style={styles.reason}>
          {reasonText(reason)}
        </Text>
      ))}
      <Text style={styles.tip}>{fit.tip}</Text>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: 6,
    padding: 16,
    borderRadius: 20,
    borderCurve: "continuous",
    backgroundColor: C.accentTint,
    borderWidth: 1,
    borderColor: C.accentSoft,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 },
  icon: { width: 18, height: 18 },
  title: { flex: 1, fontSize: 16, fontWeight: "600", color: C.text },
  reason: { fontSize: 14, lineHeight: 20, color: C.text },
  tip: { marginTop: 4, fontSize: 14, lineHeight: 20, color: C.textMuted },
})
