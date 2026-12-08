import { Image } from "expo-image"
import { router } from "expo-router"
import { StyleSheet, Text, View } from "react-native"

import { FetchErrorState, LoadingSkeleton } from "@/components/feedback/fetch-states"
import { BackHeader, Button, Card, Screen } from "@/components/ui"
import { localDate } from "@/features/meals"
import { StreakReminderOffer } from "@/features/notifications"
import { Palette as C } from "@/theme"

import { Pet } from "../components/pet"
import { StepsOffer } from "../components/steps-offer"
import { STEP_GOAL, useActiveDays, useStreak } from "../hooks/use-streak"
import {
  addDays,
  FREEZE_EVERY,
  MAX_FREEZES,
  MILESTONES,
  MOOD_TEXT,
  STAGE_TEXT,
} from "../utils/streak"

const icons = {
  check: require("@/assets/images/streak/check.svg"),
  snowflake: require("@/assets/images/streak/snowflake.svg"),
  star: require("@/assets/images/streak/star.svg"),
  lock: require("@/assets/images/streak/lock.svg"),
}

export function StreakScreen() {
  const streak = useStreak()
  const { days: active } = useActiveDays()
  const today = localDate()
  const week = Array.from({ length: 7 }, (_, index) => addDays(today, index - 6))
  const mood = MOOD_TEXT[streak.mood]

  return (
    <Screen>
      <BackHeader label="Home" onPress={() => router.back()} />
      {streak.loading ? (
        <LoadingSkeleton label="Loading your streak" rows={4} />
      ) : streak.unavailable ? (
        <FetchErrorState
          title="Could not load your streak"
          message="Your meals and workouts did not load. Check your connection and try again."
          retrySuccessMessage="Your streak is up to date."
          onRetry={streak.refresh}
        />
      ) : (
        <StreakContent streak={streak} active={active} today={today} mood={mood} week={week} />
      )}
    </Screen>
  )
}

function StreakContent({
  streak,
  active,
  today,
  mood,
  week,
}: {
  streak: ReturnType<typeof useStreak>
  active: Set<string>
  today: string
  mood: { title: string; line: string }
  week: string[]
}) {
  return (
    <>
      <View style={styles.hero}>
        <Pet mood={streak.mood} stage={streak.stage} size={168} alive />
        <Text style={styles.stage}>{STAGE_TEXT[streak.stage]}</Text>
        <Text accessibilityRole="header" style={styles.count}>
          {streak.count} {streak.count === 1 ? "day" : "days"}
        </Text>
        <Text style={styles.mood}>{mood.title}</Text>
        <Text style={styles.line}>
          {streak.todayDone
            ? "Today is done. See you tomorrow!"
            : streak.atRisk
              ? "Log a meal or a workout today, or your streak ends at midnight."
              : mood.line}
        </Text>
        {!streak.todayDone ? (
          <Button
            label="Capture a meal"
            onPress={() => router.push("/capture")}
            style={styles.button}
          />
        ) : null}
      </View>

      <Card>
        <Text accessibilityRole="header" style={styles.title}>
          This week
        </Text>
        <View style={styles.week}>
          {week.map((day) => {
            const done = active.has(day)
            const frozen = streak.frozenDays.includes(day)
            const label = new Date(`${day}T12:00:00`).toLocaleDateString("en-US", {
              weekday: "narrow",
            })
            return (
              <View
                key={day}
                style={styles.day}
                accessible
                accessibilityLabel={`${new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" })}: ${done ? "active" : frozen ? "freeze used" : day === today ? "not yet" : "missed"}`}
              >
                <View
                  style={[
                    styles.dot,
                    done && styles.dotDone,
                    frozen && styles.dotFrozen,
                    day === today && !done && styles.dotToday,
                  ]}
                >
                  {done || frozen ? (
                    <Image
                      accessible={false}
                      source={done ? icons.check : icons.snowflake}
                      style={done ? styles.dotIcon : styles.dotIconSmall}
                      contentFit="contain"
                      tintColor={done ? C.onAccent : C.accent}
                    />
                  ) : null}
                </View>
                <Text style={[styles.dayLabel, day === today && styles.dayToday]}>{label}</Text>
              </View>
            )
          })}
        </View>
      </Card>

      <StreakReminderOffer />
      <StepsOffer />

      <View style={styles.stats}>
        <Stat label="Best streak" value={`${streak.best}`} />
        <Stat label="Freezes" value={`${streak.freezes}/${MAX_FREEZES}`} />
      </View>

      <Card>
        <Text accessibilityRole="header" style={styles.title}>
          Milestones
        </Text>
        {MILESTONES.map((milestone) => {
          const reached = streak.best >= milestone
          return (
            <View key={milestone} style={styles.row}>
              <View style={styles.milestone}>
                <Image
                  accessible={false}
                  source={reached ? icons.star : icons.lock}
                  style={styles.milestoneIcon}
                  contentFit="contain"
                  tintColor={reached ? C.accent : C.textMuted}
                />
                <Text style={[styles.body, !reached && styles.muted]}>{milestone} days</Text>
              </View>
              <Text style={[styles.value, !reached && styles.muted]}>
                {reached
                  ? "Reached"
                  : milestone === streak.nextMilestone
                    ? `${milestone - streak.count} to go`
                    : "Locked"}
              </Text>
            </View>
          )
        })}
        <Text style={styles.footnote}>
          Your voọc grows at 7, 30 and 100 days in a row, and each milestone unlocks an app icon in
          Settings.
        </Text>
      </Card>

      <Card>
        <Text accessibilityRole="header" style={styles.title}>
          How it works
        </Text>
        <Text style={styles.body}>
          A day counts when you log a meal, finish a workout or walk{" "}
          {STEP_GOAL.toLocaleString("en-US")} steps with health data connected.
        </Text>
        <Text style={[styles.body, styles.gap]}>
          Every {FREEZE_EVERY} days in a row earns a freeze, up to {MAX_FREEZES}. A freeze is used
          by itself on a day you miss, so your streak survives it.
        </Text>
      </Card>
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.footnote}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  hero: { alignItems: "center", gap: 4, paddingVertical: 8 },
  stage: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: "600",
    color: C.accent,
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  count: { fontSize: 40, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  mood: { fontSize: 16, fontWeight: "600", color: C.text },
  line: { fontSize: 14, color: C.textMuted, textAlign: "center", maxWidth: 290 },
  button: { alignSelf: "stretch", marginTop: 12 },
  title: { fontSize: 16, fontWeight: "600", color: C.text, marginBottom: 10 },
  week: { flexDirection: "row", justifyContent: "space-between" },
  day: { alignItems: "center", gap: 6 },
  dot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.track,
    alignItems: "center",
    justifyContent: "center",
  },
  dotDone: { backgroundColor: C.accent },
  dotFrozen: { backgroundColor: C.accentTint },
  dotToday: { backgroundColor: C.background, borderWidth: 2, borderColor: C.accent },
  dotIcon: { width: 18, height: 18 },
  dotIconSmall: { width: 16, height: 16 },
  milestone: { flexDirection: "row", alignItems: "center", gap: 8 },
  milestoneIcon: { width: 16, height: 16 },
  dayLabel: { fontSize: 11, color: C.textMuted },
  dayToday: { color: C.accent, fontWeight: "700" },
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
  statValue: { fontSize: 22, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 5 },
  body: { fontSize: 14, color: C.text },
  value: { fontSize: 14, fontWeight: "600", color: C.text },
  muted: { color: C.textMuted },
  gap: { marginTop: 8 },
  footnote: { fontSize: 12, color: C.textMuted, marginTop: 4 },
})
