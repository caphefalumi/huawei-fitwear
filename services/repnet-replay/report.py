"""Summarise replay.mjs results: count error, raw model error, always-10 baseline, and per-exercise accuracy.

usage:
  python report.py <segments_dir>             # full replay report + always-10 baseline
  python report.py --baseline <segments_dir>  # always-10 baseline directly from wXX.json (no ONNX run needed)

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
SCENARIOS = ["pace", "slow", "slow2x", "weak"]
HALVED = {"bicep_curls"}


def load_results(segments_dir, workouts):
    rows = []
    for w in workouts:
        path = f"{segments_dir}/res_w{w:02d}.json"
        if not os.path.exists(path):
            print(f"  (missing {os.path.basename(path)}, skipped)")
            continue
        rows += json.load(open(path))
    return rows


def load_segments(segments_dir, workouts):
    rows = []
    for w in workouts:
        path = f"{segments_dir}/w{w:02d}.json"
        if not os.path.exists(path):
            print(f"  (missing {os.path.basename(path)}, skipped)")
            continue
        rows += json.load(open(path))
    return rows


def constant_baseline(entries):
    """Evaluate trivial 'always guess 10' baselines (raw 10, and 5 for halved alternating curls)."""
    if not entries:
        return
    reps = np.array([r["reps"] for r in entries], float)
    pred_10 = np.full_like(reps, 10.0)
    pred_aware = np.array([5.0 if r["ex"] in HALVED else 10.0 for r in entries], float)
    for label, pred in [("always-10", pred_10), ("always-10 (5 curls)", pred_aware)]:
        err = np.abs(pred - reps)
        exact = 100 * (err == 0).mean()
        within1 = 100 * (err <= 1.0).mean()
        print(
            f"  baseline {label:19} n={len(reps):4d} MAE {err.mean():.3f} "
            f"exact {exact:5.1f}% within+-1 {within1:5.1f}%"
        )


def overall(rows):
    pace = [r for r in rows if r["name"] == "pace"]
    constant_baseline(pace)
    for scenario in SCENARIOS:
        sel = [r for r in rows if r["name"] == scenario]
        if not sel:
            continue
        err = np.array([r["done"] - r["reps"] for r in sel], float)
        within1 = 100 * (np.abs(err) <= 1.0).mean()
        exact = 100 * (err == 0).mean()
        jumps = np.array([r["jumps"] for r in sel], float)
        extra = np.array([r["extra"] for r in sel], float)
        ref_str = ""
        if all("refDone" in r and r["refDone"] is not None for r in sel):
            ref_err = np.array([r["refDone"] - r["reps"] for r in sel], float)
            ref_mean = np.array([r["refDone"] for r in sel], float).mean()
            gt_mean = np.array([r["reps"] for r in sel], float).mean()
            ref_str = f" | refMAE {np.abs(ref_err).mean():.3f} (refMean {ref_mean:.2f} vs gt {gt_mean:.2f})"
        print(
            f"  {scenario:6} n={len(sel):4d} MAE {np.abs(err).mean():.3f} "
            f"exact {exact:5.1f}% +-1 {within1:5.1f}% "
            f"high {100 * (err > 0).mean():5.1f}% low {100 * (err < 0).mean():5.1f}% "
            f"jumps {jumps.mean():.3f} extra {100 * (extra > 0).mean():5.1f}%{ref_str}"
        )


def per_exercise(rows):
    for scenario in ("pace", "slow", "slow2x"):
        sel_all = [r for r in rows if r["name"] == scenario]
        if not sel_all:
            continue
        print(f"  {scenario}")
        print(f"    {'exercise':26} {'sets':>4} {'error':>6} {'exact':>6} {'high':>5} {'low':>5}")
        for ex in sorted({r["ex"] for r in sel_all}):
            sel = [r for r in sel_all if r["ex"] == ex]
            err = np.array([r["done"] - r["reps"] for r in sel], float)
            print(
                f"    {ex:26} {len(sel):4d} {np.abs(err).mean():6.2f} "
                f"{100 * (err == 0).mean():5.0f}% {100 * (err > 0).mean():4.0f}% "
                f"{100 * (err < 0).mean():4.0f}%"
            )


def main():
    baseline_only = "--baseline" in sys.argv
    args = [a for a in sys.argv[1:] if a != "--baseline"]
    segments_dir = args[0]
    for split, workouts in SPLITS.items():
        print(split)
        if baseline_only:
            constant_baseline(load_segments(segments_dir, workouts))
        else:
            rows = load_results(segments_dir, workouts)
            overall(rows)
            per_exercise(rows)


if __name__ == "__main__":
    main()
