# Notifications

All reminders are local notifications scheduled with `expo-notifications`. There is no push server, so no FCM or APNs keys are needed. The code is in `apps/mobile/src/features/notifications/`.

## What is sent

| Reminder | When | Opens |
| --- | --- | --- |
| Meal reminder | 45 minutes after the usual time of breakfast, lunch or dinner, only if that meal isn't logged yet today. A usual time is the median log time from the last 21 days, and a meal needs 3 logs before it gets one. Snacks are never reminded. | Capture |
| Streak reminder | 20:00, when the streak is above 0 and nothing counts for today yet. | Streak |
| Comeback | 19:00 two days after the app was last opened. Each launch pushes it back. | Streak |

Nothing is sent between 22:00 and 07:00.

## How it is scheduled

- `ReminderSync`, mounted in the signed-in providers, plans the next 7 days with `planReminders()`, a pure function covered by unit tests.
- It plans again when meals, the streak or the settings change, and each time the app returns to the foreground.
- `syncReminders()` compares the plan with what is scheduled, using each reminder's stable id and a fingerprint. It cancels stale reminders, schedules new ones, and leaves unchanged ones alone.
- Only notifications tagged with `data.source = "voochealth-reminder"` are ever cancelled.
- Signing out cancels all reminders.
- Delivery is inexact, so no `SCHEDULE_EXACT_ALARM` permission (a restricted Play Store permission) is needed. On Android they post to the `reminders` channel, using the monochrome icon `assets/images/notification-icon.png`.

## Permission

The app never asks at launch. It asks the first time the user turns on a reminder, in Settings › Notifications or with **Remind me** on the streak screen. If access was denied, the settings screen links to the system settings. If access is revoked later, the next sync clears the scheduled reminders. Settings are kept per device in `fitwear-reminders-v1.json`.

## Testing on a device

These need a development build. Run `bunx expo run:android` or `bunx expo run:ios` after pulling, because the config plugin adds `POST_NOTIFICATIONS` and the notification icon. To check delivery quickly, log breakfast three days in a row, turn on meal reminders, and look at the scheduled list with `Notifications.getAllScheduledNotificationsAsync()` in the dev menu's JS console.
