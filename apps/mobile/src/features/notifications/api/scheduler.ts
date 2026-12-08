import * as Notifications from "expo-notifications"
import { Platform } from "react-native"

import { captureException } from "@/lib/analytics/posthog"

import type { Reminder } from "../utils/reminder-plan"

export const CHANNEL_ID = "reminders"
/** Marks the notifications this module owns, so nothing else scheduled is ever cancelled. */
const SOURCE = "voochealth-reminder"

export const notificationsSupported = Platform.OS === "android" || Platform.OS === "ios"

/** Android 13+ only shows the permission prompt once a channel exists. */
export async function ensureChannel() {
  if (Platform.OS !== "android") return
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "Reminders",
    description: "Meal and streak reminders",
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: "#9D2332",
  })
}

export type PermissionState = "granted" | "denied" | "undetermined" | "unsupported"

export async function permissionState(): Promise<PermissionState> {
  if (!notificationsSupported) return "unsupported"
  const settings = await Notifications.getPermissionsAsync()
  if (settings.granted || settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL)
    return "granted"
  return settings.canAskAgain ? "undetermined" : "denied"
}

/** Asks only when the system still allows it; returns the resulting state. */
export async function requestPermission(): Promise<PermissionState> {
  if (!notificationsSupported) return "unsupported"
  await ensureChannel()
  const current = await permissionState()
  if (current !== "undetermined") return current
  await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: false, allowSound: true },
  })
  return permissionState()
}

const ours = (request: Notifications.NotificationRequest) =>
  (request.content.data as { source?: unknown } | null)?.source === SOURCE

export async function cancelReminders() {
  if (!notificationsSupported) return
  const scheduled = await Notifications.getAllScheduledNotificationsAsync()
  await Promise.all(
    scheduled
      .filter(ours)
      .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier)),
  )
}

/**
 * Makes the scheduled reminders match the plan: ones no longer planned are cancelled, new ones
 * scheduled, and unchanged ones left alone.
 */
export async function syncReminders(plan: Reminder[]) {
  if (!notificationsSupported) return
  if ((await permissionState()) !== "granted") {
    await cancelReminders()
    return
  }
  await ensureChannel()
  const scheduled = (await Notifications.getAllScheduledNotificationsAsync()).filter(ours)
  const wanted = new Map(plan.map((reminder) => [reminder.id, reminder]))
  const fingerprint = (reminder: Reminder) =>
    `${reminder.at.getTime()}|${reminder.title}|${reminder.body}`

  const kept = new Set<string>()
  for (const request of scheduled) {
    const reminder = wanted.get(request.identifier)
    const data = request.content.data as { fingerprint?: unknown }
    if (reminder && data.fingerprint === fingerprint(reminder)) kept.add(reminder.id)
    else await Notifications.cancelScheduledNotificationAsync(request.identifier)
  }
  for (const reminder of plan) {
    if (kept.has(reminder.id)) continue
    await Notifications.scheduleNotificationAsync({
      identifier: reminder.id,
      content: {
        title: reminder.title,
        body: reminder.body,
        sound: "default",
        data: {
          source: SOURCE,
          kind: reminder.kind,
          url: reminder.url,
          fingerprint: fingerprint(reminder),
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: reminder.at,
        channelId: CHANNEL_ID,
      },
    })
  }
}

/** The screen a tapped reminder should open, or null for anything that isn't ours. */
export function reminderUrl(response: Notifications.NotificationResponse | null) {
  const data = response?.notification.request.content.data as
    | { source?: unknown; url?: unknown }
    | undefined
  if (data?.source !== SOURCE) return null
  return data.url === "/capture" || data.url === "/streak" ? data.url : null
}

// Reminder work runs one job at a time, in order, so two quick changes never interleave.
let queue: Promise<void> = Promise.resolve()
// Bumped at sign-out: a sync queued for the old account is skipped, not run after the cancel.
let epoch = 0

/** Plans for the signed-in account, after any reminder work already queued. */
export function queueReminderSync(plan: Reminder[]) {
  const mine = epoch
  queue = queue
    .then(() => (mine === epoch ? syncReminders(plan) : undefined))
    .catch(captureException)
  return queue
}

/** At sign-out: waits for a sync in flight, then cancels every reminder this app scheduled. */
export function stopReminders() {
  epoch += 1
  queue = queue.then(cancelReminders).catch(captureException)
  return queue
}
