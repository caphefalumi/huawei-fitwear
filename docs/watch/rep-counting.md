# Watch rep counting

During a set of reps, the watch counts them with IMU-RepNet, a model trained on wrist
IMU data. The shipped checkpoint, `repnet-slow`, is `repnet-seed43` of the
[`imu-repnet-v1` bundle](https://github.com/caphefalumi/imu-repnet) fine-tuned on slow reps
([below](#slow-reps-a-fine-tuned-model-2026-12-27)). The bundle has the PyTorch training code,
3-seed TSM and synthetic-data ablations, 13-method streaming benchmarks, and ONNX export. Timed
sets, rest, pauses, the form screen and exercises whose reps the wrist cannot see do not count.
Code:
`apps/watch/entry/src/main/ets/features/reps/`.

## Pipeline

- `AutoReps.ets` samples the accelerometer (m/s², with gravity) and gyroscope (rad/s)
  at 100 Hz while a set is on screen. It starts from zero at each new set or after a
  pause.
- `ImuResampler.ets` puts both sensors on one 10 ms grid by their timestamps. If either
  sensor is silent for more than 0.5 s, it starts over.
- `RepCounter.ets` ports the bundle's `reference_counter.py` line by line
  (`referenceCount`). Every 0.5 s, it runs the model on the newest 12.8 s and averages
  each 0.1 s step's periodicity × rate over every window. The count is
  `floor(0.1 · Σ p·r + 0.7)`.
- `RepNet.ets` runs `resources/rawfile/repnet/imu_repnet.ms` on MindSpore Lite Kit
  (CPU, fp32). If the model cannot load or run, reps stay manual.
- Counted reps are added to the set, so −/+ still corrects it. The crown does not change reps. Reaching
  the target vibrates once.

## What the screen shows

The screen shows `count`, not `referenceCount`. The reference count scores any rhythm
as reps: one small arm movement reaches a rep, and on MM-Fit it recorded false reps in
97% of the rests between sets. It also goes up and down after the wrist stops, because
every newer window re-scores the last seconds. `count` counts only inside sets the model
has found, so one arm movement never counts. A set is found in one of two ways:

- **The bundle's set gate.** The gate opens when the mean periodicity of a window's
  newest 2 s reaches 0.9 (0.8 for the bundle's own checkpoint). Its reps show once it has
  stayed open 2.5 s, or about one rep if that is longer; a gate that closes sooner adds
  nothing.
- **Its reps.** With the gate shut, a set is found once the model has counted 2.5 reps in
  the last 12.8 s, in 0.1 s steps whose averaged periodicity is at least 0.5 and where the
  wrist moved. 2.5 reps of 6 s do not fit in 12.8 s, so a set is also found once such steps
  fill 80% of that time, each weighted by its periodicity. Its reps show at once. The gate
  reads only the newest 2 s of a window, less than one slow rep, and a watch other than
  MM-Fit's can score it lower; on one real watch the gate never opened during a whole set
  (see below).

Then:

- **Where a set starts.** It counts from where the averaged periodicity first reaches 0.5:
  for the gate at least 4 s before it opened, and at most one window (12.8 s). While the
  set is open, its start moves back when newer windows raise earlier steps to 0.5: the
  model is often unsure of a slow first rep until the second.
- **Where a set ends.** A gate set ends when the newest 2 s fall below 0.5; a set found
  by its reps also stays while 0.8 reps fall in the last 6 s. It ends 1 s before the
  last window that found it going on (a set found by its reps, at its last step of
  periodicity 0.5), and the count holds.
- **A set that comes back goes on.** Found again within 10 s of ending, it carries on
  from its start and its reps show at once. Slow reps dip the gate between them; this
  keeps them from being dropped or delayed.
- It leaves out the newest 1 s, which is still being re-scored.
- It never goes down.
- A 0.1 s step adds nothing unless the wrist moved like the exercise's reps over about one
  rep ending with it: 2 s, or the model's rep time there if that is longer, up to 6.4 s.
  See the next section.

## Which exercises count, and how much a rep moves the wrist

`RepProfiles.ets` gives each catalog exercise the least wrist motion its reps make: the
pooled std, over 2 s, of the accelerometer's or the gyroscope's three axes. A step
counts if either reaches its threshold.

| Profile | Exercises | Acc (m/s²) | Gyro (rad/s) |
|---|---|---|---|
| Triceps | triceps pushdown, overhead rope extension | 1.02 | 0.29 |
| Raise | lateral raise, rear delt fly | 0.90 | 0.18 |
| Row | seated cable row, one-arm dumbbell row, machine row, face pull, chest-supported row | 0.74 | 0.16 |
| Squat | barbell squat, goblet squat | 0.56 | 0.10 |
| Base | presses, push-up, lat pulldown, flies, pec deck, curls, lunges, split squat, Romanian deadlift, hip thrust, cable crunch, Pallof press | 0.40 | 0.10 |

- Each threshold is half the 1st percentile of the motion measured during the matching
  MM-Fit exercise (triceps extensions, lateral shoulder raises, dumbbell rows, squats)
  on its tuning workouts.
- The thresholds are for reps of up to 2 s. Done f times slower, a rep turns the wrist f
  times slower and accelerates it f² less, so `RepCounter` lowers them the same way, down
  to 0.2 m/s² and 0.03 rad/s for the slowest reps.
- Base is the stillness floor: a still wrist measures under 0.15 m/s² and 0.02 rad/s.
  Presses, push-ups and lunges move the wrist too little for a higher floor. MM-Fit's
  curls alternate arms, so the watch arm rests half the set, and any floor above Base
  dropped reps. Exercises with no close MM-Fit match also get Base.
- Not counted from the wrist, so reps stay on −/+:
  - Leg press, seated leg curl, leg extension, hip abduction machine and cable glute
    kickback: the machine holds the hands still.
  - Calf raises and hanging leg raises: the reps barely move the wrist.
  - Dead bugs, bird dogs and Russian twists: they alternate sides.
  - Plank: it is timed.
  - Exercises added to the phone's catalog later, until they get a profile.

## What Done set records

**Done set** records `finalCount()`, so a tap right after the last rep keeps it:

- While a set that counts is going on, it records the count without only the newest
  0.5 s, never less than the screen shows.
- Otherwise it records what the screen shows.

## On the phone

The watch sends the set on its screen to the phone on every change, as a `reps` message:
`{ t: "reps", live: { id, pos, reps, auto } }`. `auto` is true while the wrist is being
counted. The message is separate from the session merge. It goes from the watch to the
phone only, and older apps on either side ignore it.

The phone's workout screen shows that count for the same session and set:

- A set starts at 0 on the watch. Unless the watch counts from the wrist, the phone keeps
  the target it filled in until the watch's count changes.
- A count changed on the phone corrects the watch's, and the reps the wrist counts after it
  add to the corrected number on both. The phone offers the wrist's own count as **Use wrist
  count** when it differs.
- **Done set** on the phone records the count it shows. Done set on the watch records
  `finalCount()`, as above.
- The count is dropped when the link drops, so a stale count never stays on screen.

Code: `publishReps` in `HomePage.ets`, and `followWatch` in the phone's
`session-screen.tsx`.

## How the rules were chosen

The next three sections are about `repnet-seed43`, the model shipped until 2026-12-27; the
one after them is about `repnet-slow`, the model shipped now. Each ONNX model was replayed on
MM-Fit's smartwatch data (21 workouts, both wrists), at first through a Python copy of
`RepCounter`. With the previous rules, that copy gives
the device test's expected counts hop for hop. Two kinds of scenario:

- **Sets:** the counter starts 1 s or 5 s before the labelled start, so it also sees
  the end of the rest. **Done set** is tapped 0.5, 2 or 5 s after the labelled end.
  Alternating curls are scored against half the labelled reps, as the watch sees one
  arm.
- **Rests:** the set screen stays on between two sets, from 3 s after one to 2 s
  before the next (at most 60 s), with the next exercise's profile. People walk, sit
  and handle weights there. Any rep **Done set** would record is a false rep.

The thresholds and the confirmation time were chosen on MM-Fit's train and validation
workouts. The tables are from the test and unseen-subject workouts, which played no part
in choosing them.

### The set gate first (PR #245)

The first rules counted only inside the gate. Against the rules before them:

| Measure (test + unseen workouts) | Previous rules | Gate only |
|---|---|---|
| Rests where Done set would record a false rep (440) | 97.3% | 5.9% |
| False reps per minute of rest | 2.27 | 0.24 |
| Set count error, mean (2,744 replays) | 0.28 | 0.21 |
| Set count exact | 73.1% | 80.8% |
| Sets counted high / low | 23.2% / 3.6% | 10.0% / 9.2% |
| Delay before a rep shows, median / 90th percentile | −0.7 s / 0.5 s | 0.2 s / 2.9 s |

MM-Fit has no per-rep times, so the delay assumes evenly paced reps; a negative delay
means the rep showed before that even pace says it ended.

Confirmation time trades false reps for delay (train and validation workouts, with the
profiles):

| Gate open before reps show | Rests with a false rep | Set count error | Delay, 90th percentile |
|---|---|---|---|
| Not required (previous rules) | 98.1% | 0.28 | 0.2 s |
| 1.5 s | 11.9% | 0.20 | 1.7 s |
| 2 s | 6.2% | 0.20 | 2.1 s |
| **2.5 s** | 3.7% | 0.20 | 2.5 s |
| 3 s | 2.8% | 0.22 | 3.1 s |

- Backfilling 4 s, the bundle's `backfill_s`, kept set counts best; 3 s lost first reps
  and 5 s counted rest movement.
- Recording an unconfirmed stretch on **Done set** added false reps in 1.9% of rests
  and changed set counts by under 0.01.
- On MM-Fit, the profiles cut rests with a false rep only from 6.6% to 5.9%: walking
  and handling weights move the wrist more than many reps do. Their job is small
  movements. In a replay of six 0.15 rad wrist tilts at 1 Hz, Base counted 5 reps and
  the Triceps profile none.
- A cap on the model's rep rate per exercise changed nothing measurable. Requiring both
  the accelerometer and the gyroscope thresholds cut rests with a false rep by at most
  1.2 points, but raised the set count error to 0.22–0.40.

### Sets the gate misses

On a real watch (NIZ-AL00, 2026-12-02), the gate-only rules showed 0 for a whole set:
the reference count rose one per rep, about every 3 s, to 15. On MM-Fit the gate's
signal peaks above 0.99 in 99% of sets and above 0.8 in all, so MM-Fit never tested it.
Two things can keep
it shut on a real wrist, and both were replayed:

- **Slow reps.** MM-Fit sets were slowed down 1.5× and 2× (the wrist turns that much
  slower and accelerates that much less) and run through the model again. At 1.5×,
  about 3.5 s a rep, the gate still opens, but it closes mid-set in 37% of sets, and a
  gate found late lost first reps the 4 s backfill missed in 15%.
- **A weaker gate signal**, as from another watch or another way of wearing it: the
  gate's signal was scaled to 70%, leaving the counts' periodicity and rate as they
  were. The gate-only rules then count nothing at all.

Finding sets by their reps, reaching back to periodicity 0.5, ending the gate at 0.5
and resuming within 10 s fix most of both. Test and unseen workouts:

| Set count error (Done 0.5, 2 or 5 s after the set) | Gate only | Now |
|---|---|---|
| MM-Fit pace | 0.204 | 0.208 |
| Gate signal at 70% | 9.56 (counts nothing) | 0.246 |
| Reps 1.5× slower | 0.703 | 0.559 |
| Reps 1.5× slower, gate signal at 70% | 9.56 | 0.664 |
| Reps 2× slower (4–5 s a rep) | 2.22 | 2.07 |

| Rests with a false rep | Gate only | Now |
|---|---|---|
| MM-Fit pace | 6.6% | 8.2% |
| Gate signal at 70% | 0% | 6.1% |

- Slow reps are undercounted by the model itself. Inside the labelled sets it finds 8.9
  reps on average at 1.5× and 7.9 at 2×, where the labels say 9.5, so no rule recovers
  them.
- 2.5 reps, chosen on the tuning workouts, trades the two: 3 reps missed the first
  reps of slow sets with a weak gate (count error 1.8 against 0.6), and 2.5 raised rests
  with a false rep from 6.8% to 9.0%. Counting evidence only from steps of periodicity
  0.5 brought that back to 6.7% at no cost to sets.
- One or two arm movements, through the real model, still count 0: the evidence stays
  under 2.5 reps.

### Gravity-preserving slow-tempo replay and constant baseline (2026-12-26)

The earlier `slow()` helper subtracted a single set-wide mean accelerometer vector before scaling the remainder by `1/f^2`, which shrunk rotating gravity during forearm curls, raises, and rows. `services/repnet-replay/slow.mjs` replaces it with a 6-DOF complementary filter (Rodrigues gyro integration plus gentle accelerometer drift correction, verified by `slow.test.mjs`) that keeps rotating gravity at constant magnitude while scaling only linear acceleration by `1/f^2` and gyro by `1/f`.

Re-running the shipped `RepCounter.ets` and `imu_repnet.onnx` across all 8 held-out `test+unseen` MM-Fit workouts (`w00, w05, w09, w10, w11, w12, w13, w20`, `n = 458` set segments, both wrists) via `replay.mjs` and `report.py`:

| Measure (`test+unseen`, `n = 458`) | MAE (shown) | Exact | Within ±1 | Raw `refMAE` |
|---|---:|---:|---:|---:|
| Baseline: always guess 10 | 0.544 | 82.5% | 90.4% | n/a |
| Baseline: always guess 10 (5 for halved curls) | 0.094 | 90.8% | 99.6% | n/a |
| `pace` (1.0x) | 0.199 | 80.6% | 99.6% | 0.563 |
| `slow` (1.5x, gravity-preserved) | 0.500 | 70.3% | 93.0% | 0.721 |
| `slow2x` (2.0x, gravity-preserved) | 1.825 | 48.0% | 68.3% | 1.288 |

Because MM-Fit sets cluster tightly around 10 reps, constant-10 final counts are weakly discriminative; non-10 set accuracy, mid-set running counts, and unsegmented session benchmarks are documented in [`imu-repnet`](https://github.com/caphefalumi/imu-repnet/blob/main/reproduce/results/stream-v1/report.md) (`followup.md`: MAE 0.139 vs. 1.000 on non-10 sets; 0.187 vs. 4.976 at 50% mid-set).

With gravity preserved at 2x slow tempo (`slow2x`), per-exercise error splits cleanly by biomechanics:
- **High wrist rotation (gravity-dominated):** `tricep_extensions` (0.02 MAE, 98% exact), `lateral_shoulder_raises` (0.14 MAE, 90% exact), `jumping_jacks` (0.26 MAE, 74% exact) survive 2x slow tempo cleanly.
- **Translational / low rotation:** `lunges` (7.46 MAE, 0% exact), `dumbbell_shoulder_press` (4.07 MAE, 0% exact) and `squats` (1.77 MAE, 42% exact) still degrade because linear dynamic acceleration shrinks genuinely as `1/f^2` toward the motion floor while slow rep periods stretch toward the model's window limit.
- **Alternating arms:** `bicep_curls` (2.11 MAE, 23% exact) rotate the wrist a lot, but the watch arm does every other rep. One of its reps already takes about 4 s at MM-Fit's pace, so 2x slower it takes 8 s, past the model's slowest period class (6.4 s).

`sim_4sets.mjs` additionally simulates 10-rep and 7-rep normal vs. 5.0 s/rep sets offline, confirming that pure rotational curls count 10/10 and 7/7 accurately at 5 s/rep, while `tricep_extensions` and `squats` at 5 s/rep show `referenceCount` reaching 10 while the 2 s `RepProfiles` motion floor trims displayed `finalCount` to 8, and `dumbbell_shoulder_press` drops in both layers (model 5, screen 1). Live physical watch recordings are still needed to validate these replay predictions on hardware.

### Slow reps: a fine-tuned model (2026-12-27)

Slow reps were lost for two reasons, and both had to be fixed:

- **The model.** Its training slowed windows by at most 1.43x and left the signal as it
  was, so it never saw what a slow rep looks like on a wrist. Its slowest period class was
  6.4 s.
- **The motion thresholds.** They were judged over 2 s, less than one slow rep. In its
  quieter moments, a triceps extension at 5 s a rep moves the wrist 0.70 m/s² over 2 s,
  against a threshold of 1.02, but 2.22 m/s² over the whole rep.

What changed:

- **The model.** `services/repnet-replay/finetune_slow.py` fine-tunes `repnet-seed43` on
  windows slowed to up to 7.5 s a rep, with the physics of `slow.mjs`; its header lists the
  details. The shipped weights are 75% the fine-tuned network and 25% the one it started
  from. The fine-tuned network alone counted lunges at normal pace worse than before.
- **The rules.** Motion is judged over about one rep, with lower thresholds for slower reps.
  The gate opens at 0.9 and has to stay open for at least about one rep. A set the gate
  misses is also found when it fills 80% of a window. An open set's start can still move
  back.

The blend and the rules were chosen on the tuning workouts. The test and unseen workouts were
replayed twice: the lower thresholds and the moving start were added after the first replay,
because the tuning workouts gained from them. These are the results on test and unseen: 207 sets
of nine exercises on both wrists (414 recordings; 382 at 3 s, where sets that were already slower
are left out), each slowed to the same seconds per rep. **Done set** is tapped 2 s after the
labelled end.

| Sets off by more than one rep | Own pace | 3 s | 4 s | 5 s | 6 s |
|---|---|---|---|---|---|
| Before | 0.5% | 3.1% | 24.6% | 52.7% | 63.8% |
| New model, old rules | 1.0% | 2.1% | 18.1% | 43.2% | 55.6% |
| Old model, new rules | 0.5% | 2.1% | 12.6% | 30.0% | 51.2% |
| **Now** | 1.0% | 1.3% | 4.3% | 11.1% | 16.4% |
| Now, if the gate never opens | 0.7% | 1.3% | 3.6% | 11.8% | 21.0% |

| Sets counted exactly | Own pace | 3 s | 4 s | 5 s | 6 s |
|---|---|---|---|---|---|
| Before | 80.4% | 73.0% | 48.8% | 35.5% | 23.4% |
| **Now** | 84.3% | 79.8% | 66.7% | 56.3% | 50.5% |

| The model's own count, off by more than one | Own pace | 3 s | 4 s | 5 s | 6 s |
|---|---|---|---|---|---|
| `repnet-seed43` | 0.7% | 1.3% | 9.7% | 24.6% | 59.7% |
| `repnet-slow` | 0.7% | 1.6% | 4.1% | 8.7% | 13.8% |

| Rests with a false rep (440) | |
|---|---|
| Before (one rest more than in the earlier replay's 8.2%) | 8.4% |
| New model, old rules | 10.7% |
| **Now** | 6.8% |
| Now, if the gate never opens | 5.2% |

The eight workouts are by six people. MM-Fit's [own notes](https://github.com/KDMStromback/mm-fit/blob/master/EDA.ipynb)
say who did which: workouts 00, 05, 12, 13 and 20 are by four people who are in neither the
training nor the tuning workouts, and 09, 10 and 11 are by two who are also in training. On the
four new people alone (252 recordings):

| Sets off by more than one rep, new people | Own pace | 3 s | 4 s | 5 s | 6 s |
|---|---|---|---|---|---|
| Shown, before | 0.8% | 5.0% | 25.4% | 57.5% | 69.0% |
| **Shown, now** | 1.6% | 1.7% | 6.0% | 13.5% | 20.6% |
| The model's own count, `repnet-seed43` | 0.8% | 1.7% | 12.3% | 29.0% | 59.5% |
| The model's own count, `repnet-slow` | 1.2% | 2.1% | 4.4% | 9.9% | 15.1% |

Shown counts off by more than one at 5 s a rep, by exercise, all six people:

| | Before | Now |
|---|---|---|
| Shoulder press | 100% | 23.8% |
| Rows | 97.9% | 6.3% |
| Push-ups | 89.6% | 2.1% |
| Lunges | 83.3% | 27.1% |
| Squats | 58.3% | 27.1% |
| Triceps extensions | 29.2% | 0% |
| Sit-ups | 6.3% | 0% |
| Jumping jacks | 2.4% | 14.3% |
| Lateral raises | 0% | 0% |

What it costs:

- At the sets' own pace, 4 recordings instead of 2 are off by more than one, all of them
  push-ups.
- Slowed jumping jacks are counted two too many more often.
- Two slow arm movements in a row, 5 s each, now count as 2 reps, because a slow set starts
  the same way. One still counts as none.

These are slowed recordings. People who really move slowly may also change the movement,
pause or tremble, so this still has to be tried on a watch.

### When to trust a count: a second counter (2026-12-27)

None of the rules above notices when the model itself counts wrong: at 6 s a rep, the gate opened
in all 57 recordings that `repnet-slow` gets wrong. `services/repnet-replay/two_counters.py`
compares the model with a simple counter that finds how often the signal repeats itself
(autocorrelation). It is told where the set begins and ends. This is a study and not part of the
app.

| 414 recordings, no curls | Own pace | 3 s | 4 s | 5 s | 6 s |
|---|---|---|---|---|---|
| Simple counter, off by more than one | 8.2% | 6.0% | 8.0% | 8.0% | 9.2% |
| `repnet-seed43`, off by more than one | 0.7% | 1.3% | 9.7% | 24.6% | 59.7% |
| Both within one rep of each other | 92.0% | 92.1% | 83.3% | 74.9% | 42.8% |
| Of those, off by more than one | 0.0% | 0.0% | 0.3% | 5.2% | 9.6% |
| As many sets by the model's own confidence | 0.5% | 0.6% | 5.5% | 6.8% | 66.1% |
| `repnet-slow`, off by more than one | 0.7% | 1.6% | 4.1% | 8.7% | 13.8% |
| Both within one rep of each other | 92.0% | 92.1% | 87.9% | 85.0% | 84.1% |
| Of those, off by more than one | 0.0% | 0.0% | 0.3% | 0.6% | 3.4% |
| As many sets by the model's own confidence | 0.5% | 1.4% | 3.6% | 4.8% | 5.7% |

- Showing a count only when both agree catches most wrong counts, and it needs no knowledge of
  the exercise. The model's own confidence is a poorer guide, above all for a model that has
  never seen slow reps.
- The simple counter cannot replace the model. At normal pace it is wrong more often, mostly in
  lunges, where it takes two steps for one rep.
- Both read the same wrist. If the wrist does not move, as on a leg press, neither can tell.

### Logs from a real watch

Debug builds log what is needed to replay a set offline
(`hdc shell "hilog -x -T RepTrace"`, and `-T AutoReps`):

- `RepTrace start <exercise key> <minAcc> <minGyr>` when a set starts counting.
- `RepTrace <first sample> <v,v,v,...>` after each run: the 20 Hz model input since the
  last line, six values a sample (acc x, y, z in m/s², gyro x, y, z in rad/s).
- `AutoReps Reps <count> (reference <count>, <real>) gate <signal> [set]`: the gate's
  signal, and `set` while a set counts.

## Replaying sets offline

`services/repnet-replay/` runs the shipped `RepCounter.ets` (copied at run time, so it can't
drift) on the shipped model (`model/imu_repnet.onnx` there), with ONNX Runtime. Install with
`bun install` there. `IMU_REPNET_ONNX` replaces the model with another ONNX file, such as the
bundle's.

- **MM-Fit:** `python fetch_mmfit.py <dir>`, then `python prep_mmfit.py <dir> <segments>`,
  then `bun replay.mjs <segments> <workouts...>` (one workout takes about 6 minutes, so
  run workouts in parallel processes), then `python report.py <segments>`. Results match
  the tables above for the same model and rules.
- **A change to the rules or the model:** `python model_outputs.py <segments>
  model/imu_repnet.onnx <out> <workouts...>` saves the model's outputs for sets at five paces
  and for rests, about 10 minutes for the eight test and unseen workouts on a laptop. Then
  `bun replay_rules.mjs <out> --exercises` replays `RepCounter.ets` on them in seconds, so a
  rule can be changed and tried again at once; `--gate 0` keeps the gate shut.
  `python two_counters.py <out>` compares the model with the simple counter. Choose on
  workouts 1–4, 6–8 and 14–19, and report on 0, 5, 9–13 and 20.
- **A set from the watch:** `hdc shell "hilog -x -T RepTrace" > hilog.txt`, then
  `bun replay_trace.mjs hilog.txt`. It prints the shown count over time, and the
  `RepTrace: done` lines that the watch logs when a set is saved (debug builds). Match those
  to your own count of the set by timestamp.

## Model file

The `.ms` file (SHA-256 `a59620f2…8cc7`) is `services/repnet-replay/model/imu_repnet.onnx`
(SHA-256 `62580b7c…469d`) converted as the
[OpenHarmony conversion guide](https://gitcode.com/openharmony/docs/blob/master/en/application-dev/ai/mindspore/mindspore-lite-converter-guidelines.md)
describes. Use the converter that matches the watch's inference engine, which is
MindSpore Lite 2.7.0 on HarmonyOS 6.1.1. A newer converter's model still runs, but the
engine logs a version warning. The converter runs on Linux x86-64 (WSL works):

```bash
curl -LO https://ms-release.obs.cn-north-4.myhuaweicloud.com/2.7.0/MindSporeLite/lite/release/linux/x86_64/mindspore-lite-2.7.0-linux-x64.tar.gz
echo "8bb1097100c9fec12675670ba2d4264a2cd6da3a9be093eb56631d00fc0c455b  mindspore-lite-2.7.0-linux-x64.tar.gz" | sha256sum -c
tar -xzf mindspore-lite-2.7.0-linux-x64.tar.gz
export LD_LIBRARY_PATH=$PWD/mindspore-lite-2.7.0-linux-x64/tools/converter/lib:$LD_LIBRARY_PATH
./mindspore-lite-2.7.0-linux-x64/tools/converter/converter/converter_lite \
  --fmk=ONNX --modelFile=imu_repnet.onnx --outputFile=imu_repnet
chmod u+w imu_repnet.ms   # written read-only; hvigor cannot replace a read-only copy
cp imu_repnet.ms <repo>/apps/watch/entry/src/main/resources/rawfile/repnet/
```

The same steps turn the bundle's own ONNX file into the `.ms` file shipped before, byte for
byte. On 30 MM-Fit windows, MindSpore Lite's `benchmark` tool puts the converted model within
0.005% of the ONNX file.

`finetune_slow.py` writes the ONNX file, its constants and the device test's vectors. A
retrained model brings new constants (`theta`, `offset`, floors, `gate`) in its
`imu_repnet.json`. Copy them into `RepCounter.ets`, and its test vectors into
`apps/watch/entry/src/ohosTest/resources/rawfile/repnet/`. Its periodicity may open
the gate differently, so replay MM-Fit again, at its pace and slowed down, before keeping
the 2.5 s confirmation, the 2.5 reps that find a set and the profiles.

## Tests

- **Local unit tests** (`apps/watch/entry/src/test/RepCounter.test.ets`) compare
  preprocessing and counting with values from the reference algorithm. They also test
  the gate, its confirmation and backfill, sets found by their reps, a weak rhythm that
  must count nothing, a set that resumes within 10 s and one that must confirm again
  after 12 s, the motion thresholds, the Done set count, which exercises have a profile,
  and the resampler. For slow sets, they test one that only fills the window, the wait for
  one rep, a first rep the model was unsure of, and reps that move the wrist little in 2 s.
- **Device test** (`apps/watch/entry/src/ohosTest/ets/test/RepNet.test.ets`): runs the
  shipped model on MindSpore Lite.
  - It checks 4 test windows, within 1e-4.
  - It checks one squat set, whose reference count must match all 34 counts after each
    0.5 s chunk and end at 10.
  - It then adds 10 s of slow sway. The shown and recorded counts must follow the
    replayed rules hop by hop: the first 2 reps show at chunk 8, the count holds at 10,
    and a tap right as the last rep ends records 10 while the screen shows 9.
  - One 0.4 rad forearm tilt on a still wrist, over 1.5 s or 5 s, must show and record
    nothing, though the reference count reaches 1.
- **Emulator results** (HarmonyOS 6.1.1 wearable), with `repnet-seed43`. `repnet-slow` has the
  same layers and size, but the device test has not been run with it yet:
  - The largest window error is 2.5e-5.
  - A window takes about 70–150 ms. That timing is from an x86 emulator, not a watch.
  - Each model call holds the UI thread for under 6 ms, because inference runs on
    MindSpore Lite's own thread.
  - The emulator has no IMU, so live counting needs a physical watch.

## Limits

- **From the model's handout:**
  - It was trained only on MM-Fit (10 exercises, mostly 10-rep sets), so accuracy on
    other exercises is unmeasured.
  - Alternating-arm exercises count only the watch arm's reps.
- **Slow reps:** on recordings slowed to 5 s a rep, the shown count is still off by more
  than one in 11% of sets, most often in lunges, squats and shoulder presses (see above).
- **From the display rules:**
  - A set's first reps show together, once it is found: 2.5 s or one rep after the gate
    opens, or once 2.5 reps are in. After that, each rep shows about 0.5 s after it ends,
    though **Done set** records it sooner.
  - A set of one rep counts nothing, and a set of two often does not; −/+ still sets it.
  - Rhythmic movement that is not a set, such as walking or several fidgets in a row,
    can still count, most often for Base exercises. On MM-Fit, 6.8% of rests would
    record a false rep.
- **Untested:** `repnet-slow` and its rules on a real watch, including the one whose set
  counted 0 (they were chosen from replays, not from its sensor data; the logs above are for
  that), reps that people really do slowly, the profiles of
  exercises with no MM-Fit match, counting with the screen off, and battery use at
  100 Hz.
