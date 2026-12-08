import * as Notifications from "expo-notifications"
import { router, useNavigationContainerRef } from "expo-router"
import { useEffect, useRef, useState } from "react"
import { AppState } from "react-native"

import { useMeals } from "@/features/meals"
import { useStreak } from "@/features/streak"
import { captureException, posthog } from "@/lib/analytics/posthog"

import { notificationsSupported, queueReminderSync, reminderUrl } from "../api/scheduler"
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

/**
 * Keeps the scheduled reminders in step with the meals, the streak and the settings. It plans
 * again when any of them change and whenever the app comes back to the foreground.
 */
export function ReminderSync() {
  const { history } = useMeals()
  const streak = useStreak()
  const loaded = useReminderPrefs((state) => state.loaded)
  const meals = useReminderPrefs((state) => state.meals)
  const streakOn = useReminderPrefs((state) => state.streak)
  const [foregrounded, setForegrounded] = useState(0)

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setForegrounded((value) => value + 1)
    })
    return () => subscription.remove()
  }, [])

  // Planning before the history arrives, or after it failed to, would cancel wanted reminders.
  const ready = loaded && !streak.loading && !streak.unavailable
  const { count, todayDone, freezes } = streak
  useEffect(() => {
    if (!ready || !notificationsSupported) return
    const plan = planReminders({
      meals: history,
      streak: { count, todayDone, freezes },
      prefs: { meals, streak: streakOn },
      now: new Date(),
    })
    void queueReminderSync(plan)
  }, [ready, history, count, todayDone, freezes, meals, streakOn, foregrounded])

  return <ReminderTaps />
}

/**
 * Opens the screen a tapped reminder points to, once per tap. A tap that launched the app waits
 * until the navigator has mounted, since navigating earlier throws.
 */
function ReminderTaps() {
  const response = Notifications.useLastNotificationResponse()
  const navigation = useNavigationContainerRef()
  const handled = useRef<string | null>(null)
  useEffect(() => {
    const url = reminderUrl(response ?? null)
    const id = response?.notification.request.identifier
    if (!url || !id || handled.current === id) return
    const open = () => {
      handled.current = id
      const { kind } = (response?.notification.request.content.data ?? {}) as { kind?: unknown }
      posthog?.capture("reminder_opened", { kind: typeof kind === "string" ? kind : "unknown" })
      try {
        router.push(url)
      } catch (error) {
        captureException(error)
      }
      void Notifications.clearLastNotificationResponseAsync().catch(() => {})
    }
    if (navigation.isReady()) {
      open()
      return
    }
    const unsubscribe = navigation.addListener("state", () => {
      if (!navigation.isReady() || handled.current === id) return
      unsubscribe()
      open()
    })
    return unsubscribe
  }, [response, navigation])
  return null
}
