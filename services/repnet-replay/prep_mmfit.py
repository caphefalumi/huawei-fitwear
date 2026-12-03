"""Cut MM-Fit's smartwatch recordings into replay segments for replay.mjs.

usage: python prep_mmfit.py <mmfit_dir> <segments_dir>

For each workout wXX and wrist side it writes wXXl.bin / wXXr.bin (6 channels, acc x-z in m/s²
then gyro x-z in rad/s, on a 10 ms grid, float32) and wXX.json with one entry per labelled set:
the file, the first and last sample of the set and of its rest, the labelled reps, the
exercise's wrist profile and the exercise name. Sets shorter than 3 s are skipped.
"""

import csv
import json
import os
import sys

import numpy as np

# RepProfile (minAcc, minGyr) of the exercises whose profile was measured on MM-Fit; the rest use
# the Base floor (0.4, 0.1), as in apps/watch/entry/src/main/ets/features/reps/RepProfiles.ets.
PROFILES = {
    "squats": (0.56, 0.10),
    "dumbbell_rows": (0.74, 0.16),
    "tricep_extensions": (1.02, 0.29),
    "lateral_shoulder_raises": (0.90, 0.18),
}
BASE = (0.4, 0.1)
# Bicep curls alternate arms, so the watch arm does half the labelled reps.
HALVED = {"bicep_curls"}


def main():
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for w in range(21):
        name = f"w{w:02d}"
        labels = [row for row in csv.reader(open(f"{src}/{name}_labels.csv")) if row]
        segments = []
        for side in "lr":
            acc = np.load(f"{src}/{name}_sw_{side}_acc.npy")
            gyr = np.load(f"{src}/{name}_sw_{side}_gyr.npy")
            t0 = max(acc[0, 1], gyr[0, 1])
            t = np.arange(t0, min(acc[-1, 1], gyr[-1, 1]), 10.0)
            channels = [np.interp(t, s[:, 1], s[:, i]) for s in (acc, gyr) for i in (2, 3, 4)]
            np.stack(channels, 1).astype("<f4").tofile(f"{out}/{name}{side}.bin")
            # Labels are in frame numbers; map them to the 10 ms grid.
            frames = np.interp(t, acc[:, 1], acc[:, 0])
            for i, (start, end, reps, exercise) in enumerate(labels):
                a = int(np.searchsorted(frames, int(start)))
                b = int(np.searchsorted(frames, int(end)))
                if b - a < 300:
                    continue
                next_start = (
                    int(np.searchsorted(frames, int(labels[i + 1][0])))
                    if i + 1 < len(labels)
                    else len(t)
                )
                segments.append(
                    dict(
                        file=f"{name}{side}.bin",
                        start=max(a - 300, 0),
                        begin=a,
                        end=b,
                        rest=min(next_start - 200, b + 3000, len(t)),
                        reps=int(reps) / 2 if exercise in HALVED else int(reps),
                        p=PROFILES.get(exercise, BASE),
                        ex=exercise,
                    )
                )
        json.dump(segments, open(f"{out}/{name}.json", "w"))
        print(name, len(segments), "segments")


if __name__ == "__main__":
    main()
