import * as Notifications from "expo-notifications"
import { router } from "expo-router"
import { useEffect, useRef, useState } from "react"
import { AppState } from "react-native"

import { useMeals } from "@/features/meals"
import { useStreak } from "@/features/streak"
import { captureException, posthog } from "@/lib/analytics/posthog"

import { notificationsSupported, reminderUrl, syncReminders } from "../api/scheduler"
import { useReminderPrefs } from "../store/reminder-prefs.store"
import { planReminders } from "../utils/reminder-plan"

if (notificationsSupported)
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  })

// One sync at a time, in order, so two quick changes never interleave their cancels.
let queue: Promise<void> = Promise.resolve()

/**
 * Keeps the scheduled reminders in step with the meals, the streak and the settings. It plans
 * again when any of them change and whenever the app comes back to the foreground.
 */
export function ReminderSync() {
  const { history, historyState } = useMeals()
  const streak = useStreak()
  const loaded = useReminderPrefs((state) => state.loaded)
  const load = useReminderPrefs((state) => state.load)
  const meals = useReminderPrefs((state) => state.meals)
  const streakOn = useReminderPrefs((state) => state.streak)
  const [foregrounded, setForegrounded] = useState(0)

  useEffect(load, [load])
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setForegrounded((value) => value + 1)
    })
    return () => subscription.remove()
  }, [])

  // Planning before the history arrives would cancel reminders that are still wanted.
  const ready = loaded && historyState !== "loading" && !streak.loading
  const { count, todayDone, freezes } = streak
  useEffect(() => {
    if (!ready || !notificationsSupported) return
    const plan = planReminders({
      meals: history,
      streak: { count, todayDone, freezes },
      prefs: { meals, streak: streakOn },
      now: new Date(),
    })
    queue = queue.then(() => syncReminders(plan)).catch(captureException)
  }, [ready, history, count, todayDone, freezes, meals, streakOn, foregrounded])

  return <ReminderTaps />
}

/** Opens the screen a tapped reminder points to, once per tap. */
function ReminderTaps() {
  const response = Notifications.useLastNotificationResponse()
  const handled = useRef<string | null>(null)
  useEffect(() => {
    const url = reminderUrl(response ?? null)
    const id = response?.notification.request.identifier
    if (!url || !id || handled.current === id) return
    handled.current = id
    const { kind } = (response?.notification.request.content.data ?? {}) as { kind?: unknown }
    posthog?.capture("reminder_opened", { kind: typeof kind === "string" ? kind : "unknown" })
    router.push(url)
    void Notifications.clearLastNotificationResponseAsync().catch(() => {})
  }, [response])
  return null
}
