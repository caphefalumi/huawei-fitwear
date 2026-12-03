"""Summarise replay.mjs results: count error, false reps after Done, and per-exercise accuracy.

usage: python report.py <segments_dir>

Splits follow docs/watch/rep-counting.md: train+val tunes the rules, test+unseen reports them.
"""

import json
import os
import sys

import numpy as np

SPLITS = {
    "train+val": [1, 2, 3, 4, 6, 7, 8, 14, 15, 16, 17, 18, 19],
    "test+unseen": [0, 5, 9, 10, 11, 12, 13, 20],
}
SCENARIOS = ["pace", "slow", "weak"]


def load(segments_dir, workouts):
    rows = []
    for w in workouts:
        path = f"{segments_dir}/res_w{w:02d}.json"
        if not os.path.exists(path):
            print(f"  (missing {os.path.basename(path)}, skipped)")
            continue
        rows += json.load(open(path))
    return rows


def overall(rows):
    for scenario in SCENARIOS:
        sel = [r for r in rows if r["name"] == scenario]
        err = np.array([r["done"] - r["reps"] for r in sel], float)
        jumps = np.array([r["jumps"] for r in sel], float)
        extra = np.array([r["extra"] for r in sel], float)
        print(
            f"  {scenario:5} n={len(sel):4d} count error {np.abs(err).mean():.3f} "
            f"high {100 * (err > 0).mean():5.1f}% low {100 * (err < 0).mean():5.1f}% "
            f"jumps/set {jumps.mean():.3f} rest with extra reps {100 * (extra > 0).mean():5.1f}%"
        )


def per_exercise(rows):
    for scenario in ("pace", "slow"):
        print(f"  {scenario}")
        print(f"    {'exercise':26} {'sets':>4} {'error':>6} {'exact':>6} {'high':>5} {'low':>5}")
        sel_all = [r for r in rows if r["name"] == scenario]
        for ex in sorted({r["ex"] for r in sel_all}):
            sel = [r for r in sel_all if r["ex"] == ex]
            err = np.array([r["done"] - r["reps"] for r in sel], float)
            print(
                f"    {ex:26} {len(sel):4d} {np.abs(err).mean():6.2f} "
                f"{100 * (err == 0).mean():5.0f}% {100 * (err > 0).mean():4.0f}% "
                f"{100 * (err < 0).mean():4.0f}%"
            )


def main():
    segments_dir = sys.argv[1]
    for split, workouts in SPLITS.items():
        print(split)
        rows = load(segments_dir, workouts)
        overall(rows)
        per_exercise(rows)


if __name__ == "__main__":
    main()
