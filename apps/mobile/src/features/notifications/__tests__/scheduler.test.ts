import * as Notifications from "expo-notifications"

import {
  cancelReminders,
  queueReminderSync,
  reminderUrl,
  requestPermission,
  stopReminders,
  syncReminders,
} from "../api/scheduler"
import type { Reminder } from "../utils/reminder-plan"

jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  SchedulableTriggerInputTypes: { DATE: "date" },
  setNotificationChannelAsync: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
}))

const mocked = jest.mocked(Notifications)

const reminder = (id: string, hour = 8): Reminder => ({
  id,
  kind: "meal",
  at: new Date(2026, 11, 9, hour, 10),
  title: "Breakfast time?",
  body: "Snap it.",
  url: "/capture",
})

const scheduled = (identifier: string, data: Record<string, unknown>) =>
  ({ identifier, content: { data }, trigger: null }) as unknown as Notifications.NotificationRequest

function permission(granted: boolean, canAskAgain = true) {
  mocked.getPermissionsAsync.mockResolvedValue({ granted, canAskAgain } as never)
}

beforeEach(() => {
  jest.clearAllMocks()
  mocked.getAllScheduledNotificationsAsync.mockResolvedValue([])
})

test("asks for permission only while the system still allows it", async () => {
  permission(false, false)
  await expect(requestPermission()).resolves.toBe("denied")
  expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled()

  permission(false, true)
  mocked.requestPermissionsAsync.mockImplementation(async () => {
    permission(true)
    return {} as never
  })
  await expect(requestPermission()).resolves.toBe("granted")
})

test("schedules new reminders, keeps unchanged ones and cancels stale ones", async () => {
  permission(true)
  await syncReminders([reminder("meal-a")])
  const first = mocked.scheduleNotificationAsync.mock.calls[0][0]
  expect(first.identifier).toBe("meal-a")
  expect(first.trigger).toMatchObject({ type: "date", channelId: "reminders" })

  jest.clearAllMocks()
  permission(true)
  mocked.getAllScheduledNotificationsAsync.mockResolvedValue([
    scheduled("meal-a", first.content.data as Record<string, unknown>),
    scheduled("meal-old", { source: "voochealth-reminder" }),
    scheduled("someone-else", { source: "other" }),
  ])
  await syncReminders([reminder("meal-a"), reminder("meal-b", 12)])
  expect(mocked.cancelScheduledNotificationAsync.mock.calls).toEqual([["meal-old"]])
  expect(
    mocked.scheduleNotificationAsync.mock.calls.map(([request]) => request.identifier),
  ).toEqual(["meal-b"])
})

test("a moved reminder is replaced", async () => {
  permission(true)
  await syncReminders([reminder("meal-a", 8)])
  const data = mocked.scheduleNotificationAsync.mock.calls[0][0].content.data
  jest.clearAllMocks()
  permission(true)
  mocked.getAllScheduledNotificationsAsync.mockResolvedValue([
    scheduled("meal-a", data as Record<string, unknown>),
  ])
  await syncReminders([reminder("meal-a", 9)])
  expect(mocked.cancelScheduledNotificationAsync).toHaveBeenCalledWith("meal-a")
  expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1)
})

test("without permission, its reminders are cleared and nothing is scheduled", async () => {
  permission(false, false)
  mocked.getAllScheduledNotificationsAsync.mockResolvedValue([
    scheduled("meal-a", { source: "voochealth-reminder" }),
  ])
  await syncReminders([reminder("meal-b")])
  expect(mocked.cancelScheduledNotificationAsync).toHaveBeenCalledWith("meal-a")
  expect(mocked.scheduleNotificationAsync).not.toHaveBeenCalled()
})

test("signing out cancels only this app's reminders", async () => {
  mocked.getAllScheduledNotificationsAsync.mockResolvedValue([
    scheduled("meal-a", { source: "voochealth-reminder" }),
    scheduled("other", {}),
  ])
  await cancelReminders()
  expect(mocked.cancelScheduledNotificationAsync.mock.calls).toEqual([["meal-a"]])
})

test("a tapped reminder opens only known screens", () => {
  const response = (data: Record<string, unknown>) =>
    ({ notification: { request: { content: { data } } } }) as never
  expect(reminderUrl(response({ source: "voochealth-reminder", url: "/streak" }))).toBe("/streak")
  expect(reminderUrl(response({ source: "voochealth-reminder", url: "/evil" }))).toBeNull()
  expect(reminderUrl(response({ url: "/streak" }))).toBeNull()
  expect(reminderUrl(null)).toBeNull()
})

test("sign-out waits for a sync in flight and skips syncs queued before it", async () => {
  permission(true)
  let finish = () => {}
  let started = () => {}
  const inFlight = new Promise<void>((resolve) => (started = resolve))
  mocked.scheduleNotificationAsync.mockImplementationOnce(() => {
    started()
    return new Promise((resolve) => (finish = () => resolve("id")))
  })
  void queueReminderSync([reminder("meal-a")])
  await inFlight
  void queueReminderSync([reminder("meal-b")])
  const stopped = stopReminders()
  finish()
  await stopped
  // meal-b was queued for the old account, so it is never scheduled.
  expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1)
  // The cancel reads the scheduled list only after meal-a finished scheduling.
  const reads = mocked.getAllScheduledNotificationsAsync.mock.invocationCallOrder
  expect(reads[reads.length - 1]).toBeGreaterThan(
    mocked.scheduleNotificationAsync.mock.invocationCallOrder[0],
  )
})
