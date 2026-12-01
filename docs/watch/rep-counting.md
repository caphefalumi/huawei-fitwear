# Watch rep counting

During a set of reps, the watch counts them with IMU-RepNet, a model trained on wrist
IMU data (checkpoint `repnet-seed43` of the `imu-repnet-v1` bundle). The set screen
shows `· auto` while it counts. Timed sets, rest, pauses, the form screen and exercises
whose reps the wrist cannot see do not count. Code:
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
- Counted reps are added to the set, so −/+ and the crown still correct it. Reaching
  the target vibrates once.

## What the screen shows

The screen shows `count`, not `referenceCount`. The reference count scores any rhythm
as reps: one small arm movement reaches a rep, and on MM-Fit it recorded false reps in
97% of the rests between sets. It also goes up and down after the wrist stops, because
every newer window re-scores the last seconds. `count` counts only inside stretches the
bundle's set gate accepts, as the bundle's own continuous-session evaluation does:

- **Nothing counts until the gate opens.** The gate opens when the mean periodicity of a
  window's newest 2 s reaches 0.8. Reps then count from 4 s before it opened.
- **The stretch must last.** Its reps show once the gate has stayed open 2.5 s. A
  stretch that closes sooner adds nothing, so one or two arm movements never count. A
  set's first reps appear together.
- When the gate closes (newest 2 s below 0.6), the stretch ends 1 s before the last
  window that saw the set going on, and the count holds. If the set goes on, the next
  stretch adds to it once it has lasted 2.5 s.
- It leaves out the newest 1 s, which is still being re-scored.
- It never goes down.
- A 0.1 s step adds nothing unless the wrist moved like the exercise's reps in the 2 s
  ending with it. See the next section.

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
- Base is the stillness floor: a still wrist measures under 0.15 m/s² and 0.02 rad/s.
  Presses, push-ups and lunges move the wrist too little for a higher floor. MM-Fit's
  curls alternate arms, so the watch arm rests half the set, and any floor above Base
  dropped reps. Exercises with no close MM-Fit match also get Base.
- Not counted from the wrist, so reps stay on −/+ and the crown, and the set screen
  shows no `· auto`:
  - Leg press, seated leg curl, leg extension, hip abduction machine and cable glute
    kickback: the machine holds the hands still.
  - Calf raises and hanging leg raises: the reps barely move the wrist.
  - Dead bugs, bird dogs and Russian twists: they alternate sides.
  - Plank: it is timed.
  - Exercises added to the phone's catalog later, until they get a profile.

## What Done set records

**Done set** records `finalCount()`, so a tap right after the last rep keeps it:

- While a stretch the gate has kept open 2.5 s is going on, it records the count
  without only the newest 0.5 s, never less than the screen shows.
- Otherwise it records what the screen shows.

## On the phone

The watch sends the set on its screen to the phone on every change, as a `reps` message:
`{ t: "reps", live: { id, pos, reps, auto } }`. `auto` is true while the wrist is being
counted. The message is separate from the session merge. It goes from the watch to the
phone only, and older apps on either side ignore it.

The phone's workout screen shows that count for the same session and set:

- A set starts at 0 on the watch. Unless the watch counts from the wrist, the phone keeps
  the target it filled in until the watch's count changes.
- Once a count is changed on the phone, the watch no longer overwrites it. The phone
  offers **Use watch count** instead.
- **Done set** on the phone records the count it shows. Done set on the watch records
  `finalCount()`, as above.
- The count is dropped when the link drops, so a stale count never stays on screen.

Code: `publishReps` in `HomePage.ets`, and `followWatch` in the phone's
`session-screen.tsx`.

## How the rules were chosen

The shipped ONNX model was replayed on MM-Fit's smartwatch data (21 workouts, both
wrists) through a Python copy of `RepCounter`. With the previous rules, that copy gives
the device test's expected counts hop for hop. Two kinds of scenario:

- **Sets:** the counter starts 1 s or 5 s before the labelled start, so it also sees
  the end of the rest. **Done set** is tapped 0.5, 2 or 5 s after the labelled end.
  Alternating curls are scored against half the labelled reps, as the watch sees one
  arm.
- **Rests:** the set screen stays on between two sets, from 3 s after one to 2 s
  before the next (at most 60 s), with the next exercise's profile. People walk, sit
  and handle weights there. Any rep **Done set** would record is a false rep.

The thresholds and the confirmation time were chosen on MM-Fit's train and validation
workouts. The table is from the test and unseen-subject workouts, which played no part
in choosing them.

| Measure (test + unseen workouts) | Previous rules | Now |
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

## Model file

The `.ms` file (SHA-256 `5cdb429c…83dc`) is the bundle's `imu_repnet.onnx` (SHA-256
`fe8f1f09…f35b`) converted as the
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

A retrained model brings new constants (`theta`, `offset`, floors, `gate`) in its
`imu_repnet.json`. Copy them into `RepCounter.ets`, and copy its test vectors into
`apps/watch/entry/src/ohosTest/resources/rawfile/repnet/`. Its periodicity may open
the gate differently, so replay MM-Fit again before keeping the 2.5 s confirmation and
the profiles.

## Tests

- **Local unit tests** (`apps/watch/entry/src/test/RepCounter.test.ets`) compare
  preprocessing and counting with values from the reference algorithm. They also test
  the gate, its confirmation and backfill, the motion thresholds, the Done set count,
  which exercises have a profile, and the resampler.
- **Device test** (`apps/watch/entry/src/ohosTest/ets/test/RepNet.test.ets`): runs the
  shipped model on MindSpore Lite.
  - It checks the bundle's 4 test windows, within 1e-4.
  - It checks the bundle's squat set, whose reference count must match all 34 counts
    after each 0.5 s chunk and end at 10.
  - It then adds 10 s of slow sway. The shown and recorded counts must follow the
    replayed rules hop by hop: the first 2 reps show at chunk 8, the count holds at 10,
    and a tap right as the last rep ends records 10 while the screen shows 9.
  - One 0.4 rad forearm tilt on a still wrist must show and record nothing, though the
    reference count reaches 1.
- **Emulator results** (HarmonyOS 6.1.1 wearable):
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
- **From the display rules:**
  - A set's first reps show together, once the gate has been open 2.5 s. After that,
    each rep shows about 0.5 s after it ends, though **Done set** records it sooner.
  - A set too short or uneven to keep the gate open 2.5 s counts nothing; −/+ and the
    crown still set it.
  - Rhythmic movement that is not a set, such as walking or several fidgets in a row,
    can still count once it has gone on 2.5 s, most often for Base exercises. On MM-Fit,
    5.9% of rests would still record a false rep.
- **Untested:** the profiles of exercises with no MM-Fit match, counts per exercise on
  this watch, counting with the screen off, and battery use at 100 Hz all need a
  physical watch.
