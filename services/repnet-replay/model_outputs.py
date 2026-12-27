"""Run a model over MM-Fit the way the watch does and save every output, for replay_rules.mjs.

The model takes minutes and the counting rules take seconds, so saving the outputs once lets a
change to RepCounter.ets be tried again and again.

usage: python model_outputs.py <segments_dir> <imu_repnet.onnx> <out_prefix> <workouts...>
         [--paces own 3 4 5 6] [--no-rests] [--procs 12]
e.g.   python model_outputs.py data/segments model/imu_repnet.onnx data/tune 14 15 19

Each labelled set runs at its own pace and slowed to 3, 4, 5 and 6 s a rep (slow.py); a set that is
already slower than that is left out. It starts 3 s before the labelled start and goes on after the
end. Each rest runs as recorded, from 3 s after a set to 2 s before the next, at most 60 s.
Writes <out_prefix>.json, one entry per recording, and <out_prefix>.bin, float32: its 20 Hz
samples, then 128 periodicities and 128 rates for each 0.5 s step.
"""

import argparse
import json
from multiprocessing import Pool

import numpy as np
import onnxruntime as ort
from slow import slow

HOP, BLOCK, WINDOW = 50, 5, 256
FLOOR_ACC, FLOOR_GYR = 0.2, 0.05
session = None


def start(onnx):
    global session
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    session = ort.InferenceSession(onnx, options, providers=["CPUExecutionProvider"])


def outputs(rows):
    """The model's input samples and its outputs after every 0.5 s, as in RepCounter.ets."""
    x = rows[: len(rows) // BLOCK * BLOCK].reshape(-1, BLOCK, 6).mean(1).astype(np.float32)
    out = []
    for i in range(HOP, len(rows) + 1, HOP):
        end = i // BLOCK
        v = x[max(end - WINDOW, 0) : end].astype(np.float64)
        v = v - v.mean(0)
        v[:, :3] /= max(v[:, :3].std(), FLOOR_ACC)
        v[:, 3:] /= max(v[:, 3:].std(), FLOOR_GYR)
        window = np.zeros((WINDOW, 6), np.float32)
        window[WINDOW - len(v) :] = v
        periodicity, rate, _ = session.run(None, {"imu_window": window.T[None]})
        out.append(np.concatenate([periodicity[0], rate[0]]))
    return x, np.array(out, np.float32)


def replay(job):
    folder, workout, s, pace = job
    raw = np.fromfile(f"{folder}/{s['file']}", "<f4").reshape(-1, 6).astype(np.float64)
    entry = dict(w=workout, ex=s["ex"], p=s["p"], pace=pace)
    if "reps" not in s:
        return dict(entry, kind="rest", reps=0), *outputs(raw[s["from"] : s["to"]])
    own = (s["end"] - s["begin"]) / 100 / s["reps"]
    f = 1.0 if pace is None else pace / own
    if f < 1:
        return None
    begin, end = (round((s[k] - s["start"]) * f) for k in ("begin", "end"))
    rows = slow(raw[s["start"] : min(s["end"] + 700, s["rest"], len(raw))], f)[: end + 550]
    return dict(entry, kind="set", reps=s["reps"], begin=begin, end=end), *outputs(rows)


def rests(segments):
    for file in sorted({s["file"] for s in segments}):
        sets = sorted((s for s in segments if s["file"] == file), key=lambda s: s["begin"])
        for a, b in zip(sets, sets[1:]):
            first, last = a["end"] + 300, min(b["begin"] - 200, a["end"] + 6300)
            if last - first >= 500:
                yield {"file": file, "from": first, "to": last, "ex": b["ex"], "p": b["p"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("segments")
    ap.add_argument("onnx")
    ap.add_argument("out")
    ap.add_argument("workouts", type=int, nargs="+")
    ap.add_argument("--paces", nargs="*", default=["own", "3", "4", "5", "6"])
    ap.add_argument("--no-rests", action="store_true")
    ap.add_argument("--procs", type=int, default=12)
    args = ap.parse_args()
    paces = [None if p == "own" else float(p) for p in args.paces]
    jobs = []
    for w in args.workouts:
        segments = json.load(open(f"{args.segments}/w{w:02d}.json"))
        jobs += [(args.segments, w, s, p) for s in segments for p in paces]
        if not args.no_rests:
            jobs += [(args.segments, w, s, None) for s in rests(segments)]
    entries, at = [], 0
    with Pool(args.procs, start, (args.onnx,)) as pool, open(args.out + ".bin", "wb") as f:
        for result in pool.imap(replay, jobs, chunksize=2):
            if result is None:
                continue
            entry, x, out = result
            entries.append(dict(entry, at=at, n=len(x), k=len(out)))
            f.write(x.astype("<f4").tobytes() + out.astype("<f4").tobytes())
            at += x.size + out.size
    json.dump(entries, open(args.out + ".json", "w"))
    print(f"{args.out}: {len(entries)} recordings, {sum(e['k'] for e in entries)} windows")


if __name__ == "__main__":
    main()
