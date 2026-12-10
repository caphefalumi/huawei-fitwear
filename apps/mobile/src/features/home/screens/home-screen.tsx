import { Image } from "expo-image"
import { router } from "expo-router"
import { useEffect, useRef, useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { Card, PageHeading, Screen, SectionHeading } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { useAuth } from "@/features/auth"
import { CoachEntryCard } from "@/features/coach"
import { dateKey, useHealth } from "@/features/health"
import { dateLabel } from "@/features/health/hooks/health-hooks"
import { useMeals } from "@/features/meals"
import { injuryEffect, injuryTitle, useActiveInjuries } from "@/features/recovery"
import { StreakChip } from "@/features/streak"
import { useWatchStatus } from "@/features/watch"
import { routineDoneOn, useRoutines, useWorkoutLog, useWorkouts } from "@/features/workout"
import { usePlanNow } from "@/lib/time/demo-clock"
import { Palette as C } from "@/theme"

import { CompleteProfileCard } from "../components/complete-profile-card"
import { NutritionRing } from "../components/ring"
import { MacroBar } from "../components/ui"
import { WeightChart } from "../components/weight-chart"
import { nutritionView } from "../utils/nutrition-view"

const icons = {
  chevronRight: require("@/assets/images/home/chevron-right.svg"),
  shieldCheck: require("@/assets/images/home/shield-check.svg"),
  check: require("@/assets/images/home/check.svg"),
}

export function HomeScreen() {
  const { weights, loading: weightsLoading, error: weightsError } = useHealth()
  const injuries = useActiveInjuries()
  const { summary, error: mealsError } = useMeals()
  const nutrition = nutritionView(summary)
  const targetKcal = nutrition.status === "ready" ? nutrition.targetKcal : null
  const over = nutrition.status === "ready" && nutrition.kcalOver > 0
  // Home is opened many times a day, so its numbers and cards are simply there: no count-up and
  // no entrance. The ring still moves when a logged meal changes it.
  const kcalShown =
    nutrition.status === "ready" ? (over ? nutrition.kcalOver : nutrition.kcalLeft) : 0

  // Tell the user when a profile change moved their daily target.
  const previousTargetKcal = useRef<number | null>(null)
  const [targetsUpdated, setTargetsUpdated] = useState(false)
  useEffect(() => {
    if (targetKcal === null) return
    if (previousTargetKcal.current !== null && previousTargetKcal.current !== targetKcal) {
      setTargetsUpdated(true)
    }
    previousTargetKcal.current = targetKcal
  }, [targetKcal])
  const today = useRoutines().today
  const finished = useWorkoutLog((state) => state.finished)
  const { sessions } = useWorkouts()
  const todayKey = dateKey(usePlanNow())
  const doneToday =
    today.exercises.length > 0 && routineDoneOn(todayKey, today.name, finished, sessions)
  const watch = useWatchStatus()
  const { user } = useAuth()
  const dateLine = usePlanNow()
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase()
  const latestWeight = weights.at(-1)

  return (
    <Screen>
      <View style={styles.topRow}>
        <Text style={styles.date}>{dateLine}</Text>
        <View style={styles.topRight}>
          {user?.name?.trim() ? (
            <Text style={styles.name} numberOfLines={1}>
              {user.name.trim()}
            </Text>
          ) : null}
          <StreakChip />
        </View>
      </View>

      <PageHeading title="Today" style={styles.heading} />

      <View>
        <Card style={styles.focus}>
          <Text style={styles.focusLine} numberOfLines={1}>
            {doneToday ? `Done today: ${today.name}` : `Today: ${today.name}`}
            {today.exercises.length && !doneToday
              ? ` - ${today.sets} sets - ~${today.minutes} min`
              : ""}
          </Text>
          {nutrition.status === "ready" ? (
            <Text style={styles.focusMuted} numberOfLines={1}>
              {kcalShown.toLocaleString("en-US")} kcal {over ? "over" : "left"}
            </Text>
          ) : null}
          {injuries.length ? <Text style={styles.focusMuted}>{injuryTitle(injuries)}</Text> : null}
          <Pressable onPress={() => router.push("/watch")}>
            <Text style={styles.focusMuted}>Watch - {watch.summary}</Text>
          </Pressable>
        </Card>
      </View>

      {targetsUpdated ? (
        <View style={styles.banner}>
          <Image source={icons.check} style={styles.bannerIcon} contentFit="contain" />
          <Text style={styles.bannerText}>Nutrition targets updated</Text>
          <Pressable
            onPress={() => setTargetsUpdated(false)}
            hitSlop={10}
            accessibilityLabel="Dismiss"
          >
            <Text style={styles.bannerClose}>✕</Text>
          </Pressable>
        </View>
      ) : null}

      <View>
        {nutrition.status === "ready" ? (
          <Pressable onPress={() => router.push("/nutrition")}>
            <Card>
              <Text style={styles.cardHeaderText}>Nutrition</Text>

              <View style={styles.nutritionBody}>
                <NutritionRing kcal={kcalShown} over={over} progress={nutrition.progress} />

                <View style={styles.macros}>
                  {nutrition.macros.map((macro) => (
                    <MacroBar
                      key={macro.label}
                      label={macro.label}
                      value={macro.value}
                      target={macro.target}
                      unit="g"
                    />
                  ))}
                </View>
              </View>

              <Text style={styles.consumedLine}>
                {nutrition.consumedKcal.toLocaleString("en-US")} consumed -{" "}
                {kcalShown.toLocaleString("en-US")} kcal {over ? "over the" : "left of"}{" "}
                {nutrition.targetKcal.toLocaleString("en-US")}
                {over ? " target" : ""}
              </Text>
              {nutrition.targetReached ? (
                <Text style={styles.consumedLine}>
                  Target weight reached - your target now keeps your weight steady.
                </Text>
              ) : null}
            </Card>
          </Pressable>
        ) : (
          <Card>
            <Text style={styles.cardHeaderText}>Nutrition</Text>
            {nutrition.status === "incomplete" ? (
              <>
                <CompleteProfileCard missing={nutrition.missing} />
                <Text style={styles.consumedLine}>
                  {nutrition.consumedKcal.toLocaleString("en-US")} kcal logged today
                </Text>
              </>
            ) : (
              <Text style={styles.consumedLine}>{mealsError ?? "Loading nutrition..."}</Text>
            )}
          </Card>
        )}
      </View>

      <CoachEntryCard
        kcalLeft={
          nutrition.status === "ready" ? (over ? -nutrition.kcalOver : nutrition.kcalLeft) : null
        }
        trainToday={today.exercises.length > 0 && !doneToday}
        injured={injuries.length > 0}
      />

      <View style={styles.section}>
        <SectionHeading title="Progress" />
        <Pressable onPress={() => router.push("/progress")}>
          <Card>
            <View style={styles.weightText}>
              <Text style={styles.weightLabel} numberOfLines={1}>
                Latest weight
              </Text>
              {latestWeight ? (
                <>
                  <View style={styles.weightValueRow}>
                    <Text style={styles.weightValue}>{latestWeight.weightKg.toFixed(1)}</Text>
                    <Text style={styles.weightUnit}>kg</Text>
                  </View>
                  <Text style={styles.weightSub}>Logged {dateLabel(latestWeight.loggedDate)}</Text>
                </>
              ) : (
                <Text style={styles.weightSub}>
                  {weightsLoading ? "Loading weight…" : (weightsError ?? "No weight logged yet.")}
                </Text>
              )}
            </View>
            {weights.length > 1 ? (
              <WeightChart weights={weights.slice(-7).map(({ weightKg }) => weightKg)} />
            ) : null}
          </Card>
        </Pressable>
      </View>

      {injuries.length ? (
        <Pressable style={styles.recovery} onPress={() => router.push("/injuries")}>
          <Image source={icons.shieldCheck} style={styles.recoveryIcon} contentFit="contain" />
          <View style={styles.recoveryText}>
            <Text style={styles.recoveryTitle}>{injuryTitle(injuries)}</Text>
            <Text style={styles.recoverySub}>
              {injuries.map((injury) => injuryEffect(injury)).join("\n")}
            </Text>
          </View>
          <Image source={icons.chevronRight} style={styles.recoveryChevron} contentFit="contain" />
        </Pressable>
      ) : null}

      {nutrition.status === "ready" ? (
        <Text style={styles.footnote}>Targets are estimates, not medical advice.</Text>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexShrink: 1,
  },
  date: {
    fontSize: 12,
    color: C.textMuted,
  },
  name: {
    fontSize: 13,
    fontWeight: "600",
    color: C.accent,
  },
  heading: {
    marginTop: -6,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.accentTint,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  bannerIcon: {
    width: 14,
    height: 14,
  },
  bannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: C.accent,
  },
  bannerClose: {
    fontSize: 14,
    fontWeight: "600",
    color: C.accent,
  },
  cardHeaderText: {
    fontSize: 14,
    fontWeight: "600",
    color: C.text,
  },
  nutritionBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 20,
  },
  macros: {
    flex: 1,
    gap: 10,
  },
  consumedLine: {
    fontSize: 11,
    color: C.textMuted,
  },
  focus: {
    gap: 4,
    paddingVertical: 14,
  },
  focusLine: {
    fontSize: 13,
    fontWeight: "600",
    color: C.text,
  },
  focusMuted: {
    fontSize: 12,
    color: C.textMuted,
  },
  section: {
    gap: 10,
  },
  weightText: {
    gap: 2,
  },
  weightLabel: {
    fontSize: 12,
    color: C.textMuted,
  },
  weightValueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
  },
  weightValue: {
    fontSize: 27,
    fontWeight: "600",
    color: C.text,
  },
  weightUnit: {
    fontSize: 14,
    color: C.textMuted,
  },
  weightSub: {
    fontSize: 11,
    color: C.textMuted,
  },
  recovery: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 14,
  },
  recoveryIcon: {
    width: 21,
    height: 21,
  },
  recoveryText: {
    flex: 1,
    gap: 2,
  },
  recoveryTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: C.text,
  },
  recoverySub: {
    fontSize: 11,
    color: C.textMuted,
  },
  recoveryChevron: {
    width: 17,
    height: 17,
  },
  footnote: {
    fontSize: 11,
    color: C.textMuted,
    textAlign: "center",
  },
})
