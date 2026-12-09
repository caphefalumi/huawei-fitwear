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
| Android | `ExerciseSession`, `HeartRate`, `ActiveCaloriesBurned` | One `ExerciseSession` (strength training), `HeartRate` records of up to 1000 samples each, and one `ActiveCaloriesBurned` record. |
| iOS | Workouts, heart rate, active energy | One `HKWorkout` (traditional strength training), with the heart rate samples attached and the energy as its total, each when sharing it is allowed. |

- The workout is written after it is saved to VoocHealth, or queued offline, and never holds up
  the save. A failure shows a toast, `Not synced to <app>: <reason>`.
- Writing never asks for access. If access was taken back in the system settings, the toast says
  so and nothing is written.
- Each workout carries its VoocHealth id (`clientRecordId` on Android, `HKSyncIdentifier` on
  iOS), so writing one twice replaces it instead of adding a copy.
- Only readings inside the workout's start and end, between 25 and 250 bpm, are written.
- Someone who turned on workout sync before energy was added keeps their old permissions: turning
  the setting off and on again asks for the new one. Without it the workout is written as before,
  with no energy.
- The setting is kept per account on the device (`health` in saved settings).

## Active energy

The energy is an **estimate**, worked out on the phone from the profile (weight, birth date, sex)
and the watch's readings:

- Where the readings cover the workout, each second uses the Keytel et al. (2005) equation from
  heart rate, age, weight and sex (the average of the two for an unknown sex), less the energy
  the body spends at rest.
- The rest of the time, and with no readings, it uses the typical rate for strength training, 3.5
  METs (2024 Compendium of Physical Activities), less rest.
- With no weight in the profile there is no estimate, and nothing is written for it.

A wrist sensor misreads under load, so the app calls it an estimate wherever it shows it.

## Heart rate summary

When the watch sent at least 30 readings, the workout summary shows a **Heart rate** card:
average, peak, the estimated active energy, the best recovery, and the time in each of five zones
(easy, warm-up, aerobic, hard, peak; below 60%, 60, 70, 80 and 90% of the estimated maximum).

- **Best recovery** is the largest fall in heart rate over one minute during the workout, on
  readings smoothed with a median of five so one bad reading is not a peak. It is shown only
  when the fall is 5 bpm or more. A fitter heart recovers more between sets.
- The card is shown here only. It is not saved on the server or written to Health.

## Meals

**Settings › Health › Sync meals** writes the calories, protein, carbs and fat of each logged
meal to Apple Health or Health Connect. It is off by default, and turning it on asks for write
access once.

| Platform | Asks to write | Written |
| --- | --- | --- |
| Android | `Nutrition` | One record per meal: energy, protein, total carbohydrate, total fat, meal type. |
| iOS | Dietary energy, protein, carbohydrates, total fat | One sample of each per meal. |

One component, `MealHealthSync`, keeps Health in step with the meal list instead of hooking every
screen that changes a meal. Each time the list changes, and each time the app comes back to the
foreground, it compares the list with what it wrote before:

- A new meal, or one whose time, type or nutrition changed, is written again, and replaces the
  earlier write (the meal's id is the record id on Android and the `HKSyncIdentifier` on iOS).
- A meal that is gone from the list is taken out of Health. Meals deleted while offline leave once
  the delete reaches the server and the list updates.
- Only meals from the last 7 days are written, so turning it on does not copy a whole history
  into Health. Older ones stay where they are and are forgotten, never deleted, as they age out.
- Nothing is changed until the meal list has loaded, so a list that failed to load is not taken
  for an empty one.
- A write that fails is tried again at the next change and shows one toast, `Not synced to <app>:
  <reason>`, per launch. Writing never asks for access.
- The record of what was written is kept per account on the device, with the settings.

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
| 8 | Finish a workout with the watch connected and profile weight set. | The summary shows the Heart rate card; the workout in Health has its energy. |
| 9 | Turn on **Sync meals**, log a meal, edit its calories, then delete it. | It appears in Health, changes there with the edit, and is gone after the delete. |
| 10 | Log a meal with no connection, then go online. | It reaches Health once the app has uploaded it. |
| 11 | Turn the warning off on the phone, then repeat 5. | Neither device warns; the heart rate still shows. |
