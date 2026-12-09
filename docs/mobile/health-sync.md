# Workouts in Apple Health and Health Connect, and the heart rate warning

A finished workout can be saved to Apple Health (iOS) or Health Connect (Android), with the
heart rate the watch read during it. During a workout the watch warns when the heart rate stays
too high, and the phone shows the same warning.

The phone code is in `apps/mobile/src/features/health/` and `workout/components/heart-rate-banner.tsx`;
the watch code is in `apps/watch/entry/src/main/ets/features/health/`.

## Saving workouts

**Settings › Health › Sync workouts to Apple Health / Health Connect** turns it on. It is off by
default, and turning it on asks for write access once:

| Platform | Asks to write | Written |
| --- | --- | --- |
| Android | `ExerciseSession`, `HeartRate` | One `ExerciseSession` (strength training) and `HeartRate` records of up to 1000 samples each. |
| iOS | Workouts, heart rate | One `HKWorkout` (traditional strength training), with the heart rate samples attached when heart rate sharing is allowed. |

- The workout is written after it is saved to VoocHealth, or queued offline, and never holds up
  the save. A failure shows a toast, `Not synced to <app>: <reason>`.
- Writing never asks for access. If access was taken back in the system settings, the toast says
  so and nothing is written.
- Each workout carries its VoocHealth id (`clientRecordId` on Android, `HKSyncIdentifier` on
  iOS), so writing one twice replaces it instead of adding a copy.
- Only readings inside the workout's start and end, between 25 and 250 bpm, are written.
- The setting is kept per account on the device (`health` in saved settings).

## Heart rate from the watch

While a workout is under way in the watch app, the watch reads the wrist sensor once a second.
It asks for `ohos.permission.READ_HEALTH_DATA` when the first workout starts, not when the app
opens. It stops reading when the workout ends or the wearer leaves the app.

Readings go to the phone in an `hr` message every 5 s, at most 60 at a time (the newest minute is
kept while the phone is away). The phone keeps up to four hours of readings for the workout under
way and shows the latest one on the session screen as `♥ 142 bpm`. A reading more than 20 s
old is not shown.

## The warning

The watch decides when to warn, so the warning works with the phone in a pocket or out of range.

- **Limit.** The age-predicted maximum, 208 − 0.7 × age (Tanaka), from the birth date in the
  profile, between 120 and 220 bpm. With no birth date it is 185 bpm. **Watch › High heart rate
  warning** turns the warning off, or sets the limit in steps of 5 bpm. The phone sends the limit
  with the plan; 0 means off.
- **Starts** when the heart rate has stayed at or above the limit for 10 s.
- **Ends** when it has stayed at least 5 bpm below the limit for 10 s. Between the two nothing
  changes, so a reading at the edge does not flicker.
- A gap of more than 15 s between readings starts the count over.

When the warning starts:

| Watch | Phone |
| --- | --- |
| A long buzz, again every 30 s while it lasts. | A warning haptic, and a screen reader announcement. |
| "Heart rate high · 182 bpm · slow down" over the set and rest screens. | A red banner on the session screen. |
| | With the app in the background: a notification on the Android `workout-alerts` channel (high importance), if notifications are allowed. |

The warning is a prompt to rest. It is not a medical alert: a wrist sensor can misread during
heavy lifting, and the limit is an estimate.

## Device tests

These need a development build (`bunx expo run:android` / `bunx expo run:ios`) and the watch app
from the same commit.

| # | Do | Expect |
| - | -- | ------ |
| 1 | Turn on **Sync workouts**. | The system asks for workout and heart rate access once. |
| 2 | Finish a workout on the phone with the watch connected. | It appears in Health Connect / Apple Health with its heart rate. |
| 3 | Take back access in the system settings, then finish a workout. | A toast says it was not synced; the workout is saved in VoocHealth. |
| 4 | Start a workout on the watch. | The watch asks for health data access the first time; the phone shows `♥ N bpm` within 5 s. |
| 5 | Set the limit 10 bpm above your resting heart rate, then do a hard set. | After about 10 s above it, the watch buzzes and shows the warning, and so does the phone. |
| 6 | Rest. | Both warnings clear about 10 s after the heart rate is 5 bpm under the limit. |
| 7 | Repeat 5 with the phone app in the background. | The phone posts a "Heart rate high" notification. |
| 8 | Turn the warning off on the phone, then repeat 5. | Neither device warns; the heart rate still shows. |
