/**
 * How each exercise's reps move the watch wrist, for counting them. Keys mirror
 * apps/mobile/src/features/workout/utils/catalog.ts; an exercise missing here is left to the
 * buttons and the crown. docs/watch/rep-counting.md has the measurements.
 */

/**
 * The least wrist motion a rep makes: the pooled std, over 2 s, of the accelerometer's or the
 * gyroscope's three axes. A 0.1 s step adds reps only if either reaches its threshold.
 */
export interface RepProfile {
  /** m/s², gravity included. */
  minAcc: number;
  /** rad/s. */
  minGyr: number;
}

// Half the 1st percentile of the motion measured during the MM-Fit exercise named, on its
// tuning workouts, and never below the stillness floor of BASE.
/** Stillness floor: a resting wrist measures under 0.15 m/s² and 0.02 rad/s. */
const BASE: RepProfile = { minAcc: 0.4, minGyr: 0.1 };
/** MM-Fit squats: the wrist rides up and down with the body. */
const SQUAT: RepProfile = { minAcc: 0.56, minGyr: 0.1 };
/** MM-Fit dumbbell rows. */
const ROW: RepProfile = { minAcc: 0.74, minGyr: 0.16 };
/** MM-Fit lateral shoulder raises: the wrist swings through a wide arc. */
const RAISE: RepProfile = { minAcc: 0.9, minGyr: 0.18 };
/** MM-Fit triceps extensions: the forearm sweeps around the elbow. */
const TRICEPS: RepProfile = { minAcc: 1.02, minGyr: 0.29 };

/**
 * Exercises whose reps move the watch arm in rhythm. BASE covers those whose reps move it
 * little (presses, push-ups, lunges) and those MM-Fit has no close match for. MM-Fit's curls
 * alternate arms, so the watch arm rests half the set; a threshold above BASE drops its reps.
 *
 * Left out, so counted by hand: machines that hold the hands still (leg press, leg curl, leg
 * extension, hip abduction, glute kickback), calf raises and hanging leg raises, whose reps
 * barely move the wrist, and dead bugs, bird dogs and Russian twists, which alternate sides.
 */
const PROFILES: Map<string, RepProfile> = new Map([
  ['bench-press', BASE],
  ['incline-dumbbell-press', BASE],
  ['dumbbell-press', BASE],
  ['machine-chest-press', BASE],
  ['seated-incline-press', BASE],
  ['cable-chest-fly', BASE],
  ['high-to-low-cable-fly', BASE],
  ['pec-deck', BASE],
  ['push-up', BASE],
  ['lat-pulldown', BASE],
  ['seated-cable-row', ROW],
  ['one-arm-dumbbell-row', ROW],
  ['machine-row', ROW],
  ['face-pull', ROW],
  ['chest-supported-row', ROW],
  ['barbell-squat', SQUAT],
  ['goblet-squat', SQUAT],
  ['romanian-deadlift', BASE],
  ['hip-thrust', BASE],
  ['bulgarian-split-squat', BASE],
  ['walking-lunge', BASE],
  ['shoulder-press', BASE],
  ['machine-shoulder-press', BASE],
  ['lateral-raise', RAISE],
  ['rear-delt-fly', RAISE],
  ['cable-curl', BASE],
  ['hammer-curl', BASE],
  ['incline-dumbbell-curl', BASE],
  ['triceps-pushdown', TRICEPS],
  ['overhead-rope-extension', TRICEPS],
  ['cable-crunch', BASE],
  ['pallof-press', BASE],
]);

/** How the exercise's reps move the wrist; undefined if the wrist cannot count them. */
export function repProfile(exerciseKey: string): RepProfile | undefined {
  return PROFILES.get(exerciseKey);
}
