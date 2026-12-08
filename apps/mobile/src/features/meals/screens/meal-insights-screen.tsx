import { useQueries } from "@tanstack/react-query"
import { Image } from "expo-image"
import { router } from "expo-router"
import { useMemo, useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { FetchErrorState, LoadingSkeleton } from "@/components/feedback/fetch-states"
import { BackHeader, Button, Card, PageHeading, Screen } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { useAuth } from "@/features/auth"
import { Palette as C } from "@/theme"

import { fetchMealSummary } from "../api/meals-api"
import { useLogAgain } from "../components/log-again"
import { localDate, mealsQueryKeys, mealTypeLabel, useMeals } from "../hooks/meals-hooks"
import {
  CALORIE_TOLERANCE,
  formatMinutes,
  recentMeals,
  weekDays,
  weekInsights,
  type DayTargets,
} from "../utils/meal-insights"
import { dayLabel, mealTitle, shiftDateKey } from "../utils/meal-journal"

const chevron = require("@/assets/images/profile/chevron-right.svg")

const MACROS = [
  { key: "protein", label: "Protein", color: C.accent },
  { key: "carbs", label: "Carbs", color: C.accentSoft },
  { key: "fat", label: "Fat", color: C.textMuted },
] as const

const shortDate = (dateKey: string) =>
  new Date(`${dateKey}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })

export function MealInsightsScreen() {
  const { user } = useAuth()
  const { history, historyState, refresh } = useMeals()
  const { logAgain, dialog } = useLogAgain()
  const todayKey = localDate()
  const [weeksBack, setWeeksBack] = useState(0)
  const lastDay = shiftDateKey(todayKey, -7 * weeksBack)
  const days = weekDays(lastDay)

  const summaries = useQueries({
    queries: days.map((date) => ({
      queryKey: user
        ? mealsQueryKeys.summary(user.id, date)
        : ["meals", "signed-out", "summary", date],
      enabled: Boolean(user?.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchMealSummary(date, signal),
    })),
  })
  const targetsLoading = summaries.some(
    (query) => query.isPending && query.fetchStatus === "fetching",
  )
  const targetsFailed = !targetsLoading && summaries.some((query) => query.data === undefined)
  const targets = new Map<string, DayTargets>()
  summaries.forEach((query, index) => {
    if (query.data?.targets) targets.set(days[index], query.data.targets)
  })
  const insights = weekInsights(history, lastDay, targets)
  const recent = useMemo(() => recentMeals(history), [history])
  const range = `${shortDate(days[0])} – ${shortDate(lastDay)}`
  const empty = insights.mealCount === 0

  return (
    <Screen>
      <BackHeader label="Meals" onPress={() => router.back()} />
      <PageHeading title="Meal insights" subtitle="Patterns from the meals you logged." />

      <View style={styles.weekNav}>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Previous week"
          onPress={() => setWeeksBack((value) => value + 1)}
        >
          <Image
            accessible={false}
            source={chevron}
            style={[styles.navIcon, styles.flip]}
            contentFit="contain"
            tintColor={C.accent}
          />
        </Pressable>
        <Text style={styles.range} accessibilityLiveRegion="polite">
          {weeksBack === 0 ? `Last 7 days · ${range}` : range}
        </Text>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Next week"
          disabled={weeksBack === 0}
          onPress={() => setWeeksBack((value) => Math.max(0, value - 1))}
        >
          <Image
            accessible={false}
            source={chevron}
            style={styles.navIcon}
            contentFit="contain"
            tintColor={weeksBack === 0 ? C.track : C.accent}
          />
        </Pressable>
      </View>

      {historyState === "loading" && !history.length ? (
        <LoadingSkeleton label="Loading meal insights" rows={4} />
      ) : historyState === "offline" && !history.length ? (
        <FetchErrorState
          title="Insights unavailable offline"
          message="No meal history is saved on this device. Reconnect to load it."
        />
      ) : historyState === "error" && !history.length ? (
        <FetchErrorState
          title="Could not load your meals"
          message="Check your connection and try again."
          retrySuccessMessage="Meals loaded."
          onRetry={refresh}
        />
      ) : empty ? (
        <Card>
          <Text style={styles.cardTitle}>No meals this week</Text>
          <Text style={styles.muted}>
            Log a few meals and this page shows when you eat, your macro split and how often you hit
            your targets.
          </Text>
        </Card>
      ) : (
        <>
          <View style={styles.stats}>
            <Stat value={String(insights.mealCount)} label="Meals" />
            <Stat value={`${insights.loggedDays}/7`} label="Days logged" />
            <Stat value={insights.averageKcal.toLocaleString("en-US")} label="Avg kcal / day" />
          </View>

          <Card>
            <Text accessibilityRole="header" style={styles.cardTitle}>
              Targets hit
            </Text>
            {targetsLoading ? (
              <Text style={styles.muted}>Loading targets…</Text>
            ) : insights.hits.days ? (
              <>
                <HitRow
                  label="Calories"
                  detail={`within ${CALORIE_TOLERANCE * 100}% of target`}
                  hits={insights.hits.calories}
                  days={insights.hits.days}
                />
                <HitRow
                  label="Protein"
                  detail="reached target"
                  hits={insights.hits.protein}
                  days={insights.hits.days}
                />
              </>
            ) : targetsFailed ? (
              <>
                <Text style={styles.muted}>Your daily targets did not load.</Text>
                <Button
                  variant="secondary"
                  label="Try again"
                  onPress={() => summaries.forEach((query) => void query.refetch())}
                  style={styles.retry}
                />
              </>
            ) : (
              <Text style={styles.muted}>Complete your body profile to get daily targets.</Text>
            )}
          </Card>

          <Card>
            <Text accessibilityRole="header" style={styles.cardTitle}>
              Macro split
            </Text>
            <View style={styles.track}>
              {MACROS.map((macro) => (
                <View
                  key={macro.key}
                  style={{ flex: insights.macroShares[macro.key], backgroundColor: macro.color }}
                />
              ))}
            </View>
            <View style={styles.legend}>
              {MACROS.map((macro) => (
                <View key={macro.key} style={styles.legendRow}>
                  <View style={[styles.dot, { backgroundColor: macro.color }]} />
                  <Text style={styles.body}>
                    {macro.label} {Math.round(insights.macroShares[macro.key] * 100)}%
                  </Text>
                </View>
              ))}
            </View>
            <Text style={styles.footnote}>Share of calories, all meals this week.</Text>
          </Card>

          <Card>
            <Text accessibilityRole="header" style={styles.cardTitle}>
              Meal timing
            </Text>
            {insights.timing.map((entry) => (
              <View key={entry.mealType} style={styles.row}>
                <Text style={styles.body}>{mealTypeLabel(entry.mealType)}</Text>
                <Text style={styles.value}>
                  usually {formatMinutes(entry.usualMinutes)}
                  <Text style={styles.muted}> · {entry.count}×</Text>
                </Text>
              </View>
            ))}
          </Card>

          <Card>
            <Text accessibilityRole="header" style={styles.cardTitle}>
              Most eaten
            </Text>
            {insights.topFoods.map((food, index) => (
              <View key={food.name} style={styles.row}>
                <Text style={styles.body} numberOfLines={1}>
                  {index + 1}. {food.name}
                </Text>
                <Text style={styles.value}>
                  {food.count}×<Text style={styles.muted}> · ~{food.averageKcal} kcal</Text>
                </Text>
              </View>
            ))}
          </Card>
        </>
      )}

      {recent.length ? (
        <Card>
          <Text accessibilityRole="header" style={styles.cardTitle}>
            Log a past meal
          </Text>
          <Text style={styles.muted}>Copy a meal you logged before to today, then adjust it.</Text>
          {recent.map((meal) => (
            <View key={meal.id} style={styles.recent}>
              <Pressable
                style={styles.recentText}
                accessibilityRole="button"
                onPress={() => router.push(`/meal?log=${meal.id}`)}
              >
                <Text style={styles.body} numberOfLines={1}>
                  {mealTitle(meal)}
                </Text>
                <Text style={styles.footnote}>
                  {mealTypeLabel(meal.mealType)} · {dayLabel(meal.targetDate, todayKey)} ·{" "}
                  {Math.round(meal.kcal)} kcal
                </Text>
              </Pressable>
              <Button
                variant="secondary"
                label="Log again"
                accessibilityLabel={`Log ${mealTitle(meal)} again`}
                onPress={() => logAgain(meal)}
                style={styles.recentButton}
                labelStyle={styles.recentLabel}
              />
            </View>
          ))}
        </Card>
      ) : null}
      {dialog}
    </Screen>
  )
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.footnote}>{label}</Text>
    </View>
  )
}

function HitRow({
  label,
  detail,
  hits,
  days,
}: {
  label: string
  detail: string
  hits: number
  days: number
}) {
  return (
    <View
      style={styles.hit}
      accessible
      accessibilityLabel={`${label}: ${hits} of ${days} days ${detail}`}
    >
      <View style={styles.row}>
        <Text style={styles.body}>
          {label} <Text style={styles.muted}>{detail}</Text>
        </Text>
        <Text style={styles.value}>
          {hits}/{days} days
        </Text>
      </View>
      <View style={styles.dots}>
        {Array.from({ length: days }, (_, index) => (
          <View key={index} style={[styles.hitDot, index < hits && styles.hitDotOn]} />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  retry: { marginTop: 12 },
  weekNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  navIcon: { width: 22, height: 22, margin: 11 },
  flip: { transform: [{ scaleX: -1 }] },
  range: { fontSize: 13, fontWeight: "600", color: C.text },
  stats: { flexDirection: "row", gap: 10 },
  stat: {
    flex: 1,
    padding: 14,
    // Same shape as Card.
    borderRadius: 20,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    gap: 2,
  },
  statValue: { fontSize: 20, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  cardTitle: { fontSize: 16, fontWeight: "600", color: C.text, marginBottom: 8 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    paddingVertical: 4,
  },
  body: { fontSize: 14, color: C.text, flexShrink: 1 },
  value: { fontSize: 14, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  muted: { fontSize: 13, color: C.textMuted, fontWeight: "400" },
  footnote: { fontSize: 12, color: C.textMuted },
  track: {
    flexDirection: "row",
    height: 10,
    borderRadius: 5,
    overflow: "hidden",
    backgroundColor: C.track,
  },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 14, marginVertical: 8 },
  legendRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  hit: { gap: 6, paddingVertical: 4 },
  dots: { flexDirection: "row", gap: 6 },
  hitDot: { width: 18, height: 6, borderRadius: 3, backgroundColor: C.track },
  hitDotOn: { backgroundColor: C.accent },
  recent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
  },
  recentText: { flex: 1, gap: 2 },
  recentButton: { minHeight: 36, paddingHorizontal: 14, paddingVertical: 6 },
  recentLabel: { fontSize: 13 },
})
