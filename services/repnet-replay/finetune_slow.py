"""Fine-tune IMU-RepNet on slow reps and export it. This made the shipped model, repnet-slow.

usage: python finetune_slow.py <bundle_dir> <out_dir> [--weights <fine-tuned.pt>]
  <bundle_dir>  the imu-repnet v1 bundle (model/ and reproduce/), with MM-Fit in
                reproduce/data/mm-fit
  --weights     skip training and only blend and export these weights

Needs numpy, torch, onnx, onnxruntime, pyyaml and scipy. 1,500 steps take about 30 minutes on a
laptop CPU. Only the training and validation workouts are read.

Why: the bundle's repnet-seed43 miscounts slow sets (docs/watch/rep-counting.md). Its training
stretched windows by at most 1.43x and left the signal as it was, so it never saw what a slow rep
looks like on a wrist. What this changes:
- Windows are slowed to up to 7.5 s a rep the way a wrist slows down (slow.py). Rests are slowed
  as well, so that slow does not come to mean "in a set".
- Some looped sets hold still between reps, as people do.
- Noise is added before normalizing: slowing a recording also slows its noise, but the noise of a
  watch stays the same during a real slow rep.
- The period classes reach 8 s instead of 6.4 s, where a 6 s rep sat at the edge.
- The exported weights are 75% the fine-tuned network and 25% the one it started from. The
  fine-tuned network alone counted lunges at normal pace worse than before; the blend does not.
"""

import argparse
import copy
import hashlib
import json
import math
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
from slow import gravity

ap = argparse.ArgumentParser()
ap.add_argument("bundle", type=Path)
ap.add_argument("out", type=Path)
ap.add_argument("--weights", type=Path)
ap.add_argument("--steps", type=int, default=1500)
ap.add_argument("--batch", type=int, default=64)
ap.add_argument("--lr", type=float, default=4e-4)
ap.add_argument("--seed", type=int, default=43)
ap.add_argument("--threads", type=int, default=8)
ap.add_argument("--val-every", type=int, default=250)
args = ap.parse_args()
REPRODUCE = args.bundle / "reproduce"
sys.path[:0] = [str(REPRODUCE / "src"), str(REPRODUCE / "scripts"), str(args.bundle / "model")]

from repcount.config import load_repnet_config  # noqa: E402
from repcount.data.mmfit import session_imu  # noqa: E402
from repcount.repnet.data import (  # noqa: E402
    SetInfo,
    WindowSampler,
    block_average,
    build_sessions,
    resample_to,
)
from repcount.repnet.infer import (  # noqa: E402
    ReplayOutput,
    build_window,
    forward_windows,
    infer_spec,
    running_counts,
)
from repcount.repnet.model import period_bins  # noqa: E402
from repcount.repnet.train import batch_loss, build_model  # noqa: E402

PERIODS_S = [0.4, 8.0]
SLOWEST_S = 7.5  # the slowest rep in training
SLOW_SHARE = 0.55  # windows slowed towards SLOWEST_S
HOLD_SHARE, HOLD_S = 0.35, (0.2, 1.6)  # looped slow sets that hold still between reps
NOISE_ACC, NOISE_GYR = 0.08, 0.02  # the most noise added to a window, m/s² and rad/s
EMA = 0.997
BLEND = 0.75
GATE_ON = 0.9  # chosen for this model on the tuning workouts, see rep-counting.md
PACES = (None, 3.0, 4.0, 5.0, 6.0)  # None is a set's own pace


@dataclass
class Parts:
    """A session at the input rate, split into gravity and movement."""

    x: np.ndarray  # (N, 6) as recorded
    g: np.ndarray  # (N, 6): gravity in the first three columns, zeros in the others
    density: np.ndarray
    ignore: np.ndarray

    def cut(self, a, b, n):
        """Samples a..b as n rows, as if the movement had taken n / (b - a) times as long."""
        f = n / max(b - a, 1)
        move = resample_to(self.x[a:b] - self.g[a:b], n)
        move[:, :3] /= f * f
        move[:, 3:] /= f
        return resample_to(self.g[a:b], n) + move


def split(workouts, cfg):
    sessions, sets = build_sessions(workouts, cfg)
    fs, root = cfg["data"]["fs"], Path(cfg["paths"]["root"])
    raws = [session_imu(root, w, d, fs) for w in workouts for d in cfg["data"]["devices"]]
    raws = [r[1] for r in raws if r is not None]
    assert len(raws) == len(sessions)
    parts = []
    for s, raw in zip(sessions, raws):
        g = np.zeros((len(s.x), 6))
        g[:, :3] = block_average(gravity(raw), 5)[: len(s.x)]
        parts.append(Parts(s.x.astype(np.float64), g, s.density.astype(np.float64), s.ignore))
    return parts, sets


class SlowSampler(WindowSampler):
    """The bundle's window sampler, with reps slowed the way a wrist slows down."""

    def _finalize(self, x, density, ignore, rng):
        acc = rng.normal(0, rng.uniform(0, NOISE_ACC), (len(x), 3))
        gyr = rng.normal(0, rng.uniform(0, NOISE_GYR), (len(x), 3))
        return super()._finalize(x + np.concatenate([acc, gyr], axis=1), density, ignore, rng)

    def _factor(self, rng, own_s):
        """How many times slower than recorded; below 1 is faster."""
        lo, hi = self.t["augment"]["time_warp"]
        if rng.random() < SLOW_SHARE and own_s < SLOWEST_S:
            return math.exp(rng.uniform(0.0, math.log(SLOWEST_S / own_s)))
        return 1.0 / rng.uniform(lo, hi)

    def _real(self, rng, rest):
        first = 0
        if rest:
            ses = self.sessions[rng.integers(len(self.sessions))]
            f = self._factor(rng, 2.0)
            span = max(int(round(self.w / f)), self.spt)
            end = int(rng.integers(min(span, len(ses.x) - 1), len(ses.x) + 1))
        else:
            s = self._pick_set(rng, self.by_exercise, self.exercises)
            ses = self.sessions[s.session]
            f = self._factor(rng, (s.stop - s.start) / self.fs / s.reps)
            span = max(int(round(self.w / f)), self.spt)
            context, tail = (int(self.t[k] * self.fs) for k in ("min_context_s", "tail_s"))
            lo, hi = min(s.start + context, s.stop), min(s.stop + tail, len(ses.x))
            end = int(rng.integers(lo, hi + 1))
            if rng.random() < self.t["pad_prob"]:
                jitter = int(self.t["pad_jitter_s"] * self.fs)
                first = max(s.start + int(rng.integers(-jitter, jitter + 1)), 0)
        a = max(end - span, first, 0)
        n = max(min(int(round((end - a) * f)), self.w) // self.spt * self.spt, self.spt)
        density = resample_to(ses.density[a:end], n) * (end - a) / n
        ignore = resample_to(ses.ignore[a:end].astype(np.float64), n) > 0.5
        return self._finalize(ses.cut(a, end, n), density, ignore, rng)

    def _synthetic(self, rng):
        sy = self.t["synthetic"]
        s = self._pick_set(rng, self.ev_by_exercise, self.ev_exercises)
        ses = self.sessions[s.session]
        e = np.round(s.events).astype(int)
        e = e[(e >= 0) & (e < len(ses.x))]
        segs = [(int(p), int(q)) for p, q in zip(e[:-1], e[1:]) if q - p >= 4]
        if not segs:
            return self._real(rng, rest=False)
        own = float(np.median([q - p for p, q in segs])) / self.fs
        slowed = rng.random() < SLOW_SHARE and own < SLOWEST_S
        if slowed:
            f = math.exp(rng.uniform(0.0, math.log(SLOWEST_S / own)))
        else:
            f = 1.0 / rng.uniform(*sy["tempo"])
        hold = slowed and rng.random() < HOLD_SHARE
        # Only the reps that reach the window's end matter, so a long slow set needs few.
        reps = int(rng.integers(sy["reps"][0], sy["reps"][1] + 1))
        reps = min(reps, int(self.w / self.fs / (own * f)) + 4)
        if rng.random() < sy["loop_one_prob"]:
            picks = [segs[rng.integers(len(segs))]] * reps
        else:
            picks = [segs[i] for i in rng.integers(len(segs), size=reps)]
        shortest = self.r["model"]["period_range_s"][0]
        parts, densities = [], []
        last = ses.x[picks[0][0]]
        for p, q in picks:
            pace = f / (1.0 + float(rng.uniform(-sy["jitter"], sy["jitter"])))
            n = int(np.clip(round((q - p) * pace), shortest * self.fs, SLOWEST_S * self.fs))
            seg = ses.cut(p, q + 1, n + 1)
            seg = seg - np.linspace(0.0, 1.0, n + 1)[:, None] * (seg[-1] - seg[0])  # close the loop
            seg = seg + (last - seg[0])
            still = 0
            if hold:
                longest = max(SLOWEST_S - n / self.fs, 0.0)
                still = int(min(rng.uniform(*HOLD_S), longest) * self.fs)
            pose = np.concatenate([seg[-1:, :3], np.zeros((1, 3))], axis=1)
            parts += [seg[1:], np.repeat(pose, still, axis=0)]
            last = seg[-1]
            densities.append(np.full(n + still, self.fs / (n + still)))
        x, d = np.concatenate(parts), np.concatenate(densities)
        before, after = (int(rng.uniform(*sy["rest_s"]) * self.fs) for _ in range(2))
        pre, post = ses.x[max(s.start - before, 0) : s.start], ses.x[s.stop : s.stop + after]
        if len(pre):
            x = np.concatenate([pre + (x[0] - pre[-1]), x])
            d = np.concatenate([np.zeros(len(pre)), d])
        if len(post):
            x = np.concatenate([x, post + (x[-1] - post[0])])
            d = np.concatenate([d, np.zeros(len(post))])
        lo = min(int(self.t["min_context_s"] * self.fs), len(x))
        end = int(rng.integers(lo, len(x) + 1))
        n = max((end - max(end - self.w, 0)) // self.spt * self.spt, self.spt)
        return self._finalize(x[end - n : end], d[end - n : end], np.zeros(n, dtype=bool), rng)


def val_sets(sessions, sets, every, fs):
    """(pace, reps, samples) of every n-th validation set, at its own pace and slowed."""
    out = []
    for s in sets[::every]:
        n = s.stop - s.start
        for pace in PACES:
            f = 1.0 if pace is None else pace / (n / fs / s.reps)
            if f >= 1:
                x = sessions[s.session].cut(s.start, s.stop, int(round(n * f)))
                out.append((pace, s.reps, x.astype(np.float32)))
    return out


def score(model, sets, cfg, hop_s=2.0):
    """Per pace, the share of sets off by more than one rep and the mean error, on whole sets."""
    spec = infer_spec(cfg)
    hop = int(hop_s * cfg["repnet"]["input_fs"])
    windows, spans, ends_all = [], [], []
    for _, _, x in sets:
        marks = np.r_[np.arange(hop, len(x), hop), len(x)]
        ends = np.unique(marks - marks % spec.spt)
        ends = ends[ends > 0]
        spans.append((len(windows), len(windows) + len(ends)))
        ends_all.append(ends)
        windows += [build_window(x, int(e), spec) for e in ends]
    p, rate = forward_windows(model, np.stack(windows), "cpu", batch=64)
    errors = {}
    for (pace, reps, _), (a, b), ends in zip(sets, spans, ends_all):
        replayed = ReplayOutput(ends, np.ones(len(ends), dtype=bool), p[a:b], rate[a:b])
        count = running_counts(replayed, spec, 0.0)[-1]
        errors.setdefault(pace, []).append(count - reps)
    text = []
    for pace, e in errors.items():
        off = np.mean(np.abs(np.floor(np.array(e) + 0.5)) > 1)
        text.append(f"{pace or 'own'} {100 * off:.0f}%/{np.mean(np.abs(e)):.2f}")
    return " ".join(text)


def starting_network(cfg):
    """repnet-seed43 with its period classes spread to 8 s, keeping what it knows of each."""
    old = period_bins(cfg["repnet"]["model"])
    cfg["repnet"]["model"] = {**cfg["repnet"]["model"], "period_range_s": PERIODS_S}
    new = period_bins(cfg["repnet"]["model"])
    path = REPRODUCE / "results" / "repnet-v1" / "models" / "repnet-seed43.pt"
    saved = torch.load(path, map_location="cpu")
    model = build_model(cfg, True)
    model.load_state_dict({k: v for k, v in saved.items() if k != "rate_per_bin"}, strict=False)
    pos = np.interp(np.log(new), np.log(old), np.arange(len(old)))
    lo = np.clip(np.floor(pos).astype(int), 0, len(old) - 2)
    m = np.zeros((len(new), len(old)), dtype=np.float32)
    m[np.arange(len(new)), lo] = 1 - (pos - lo)
    m[np.arange(len(new)), lo + 1] += pos - lo
    m = torch.from_numpy(m)
    with torch.no_grad():
        model.period_head.weight.copy_(m @ model.period_head.weight)
        model.period_head.bias.copy_(m @ model.period_head.bias)
    return model, new


def train(model, bins, cfg):
    """Fine-tunes the model and returns the moving average of its weights."""
    splits, fs = cfg["data"]["splits"], cfg["repnet"]["input_fs"]
    quick = val_sets(*split(splits["val"], cfg), every=4, fs=fs)
    print("validation, share off by >1 / mean error per pace. before:", score(model, quick, cfg))
    for layer in model.transformer.layers:
        layer.self_attn.dropout = 0.0  # slow on a CPU; the other dropouts stay
    ema = copy.deepcopy(model)
    sampler = SlowSampler(*split(splits["train"], cfg), cfg, synthetic_frac=0.35)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    bins = torch.tensor(bins, dtype=torch.float32)
    spec, t = infer_spec(cfg), cfg["repnet"]["train"]
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=t["weight_decay"])
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt,
        lambda i: min(1.0, (i + 1) / 60) * 0.5 * (1 + math.cos(math.pi * i / args.steps)),
    )
    began, total = time.time(), {}
    for step in range(1, args.steps + 1):
        model.train()
        batch = sampler.batch(rng, args.batch)
        batch = {k: torch.from_numpy(np.ascontiguousarray(v)) for k, v in batch.items()}
        loss, parts = batch_loss(model, batch, bins, cfg, spec)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), t["grad_clip"])
        opt.step()
        sched.step()
        with torch.no_grad():
            decay = min(EMA, step / (step + 20))
            for a, b in zip(ema.parameters(), model.parameters()):
                a.lerp_(b, 1 - decay)
        for k, v in parts.items():
            total[k] = total.get(k, 0.0) + v
        if step % 50 == 0:
            losses = " ".join(f"{k} {v / 50:.3f}" for k, v in total.items())
            print(f"[{time.time() - began:.0f}s] step {step} {losses}", flush=True)
            total = {}
        if step % args.val_every == 0 or step == args.steps:
            print(f"step {step} validation:", score(ema, quick, cfg), flush=True)
            torch.save(ema.state_dict(), args.out / f"fine-tuned-step{step}.pt")
    return ema.state_dict()


def export(model, bins):
    """Writes the ONNX file, its constants and the reference files of the watch's device test."""
    import onnx
    import onnxruntime as ort
    from export_onnx import Deployable
    from reference_counter import RepCounter

    model.eval().requires_grad_(False)
    torch.backends.mha.set_fastpath_enabled(False)
    net = Deployable(model).eval()
    path, raw = args.out / "imu_repnet.onnx", args.out / "raw.onnx"
    names = ["periodicity", "rate", "period_probs"]
    torch.onnx.export(
        net,
        (torch.zeros(1, 6, 256),),
        str(raw),
        opset_version=17,
        dynamo=False,
        do_constant_folding=True,
        input_names=["imu_window"],
        output_names=names,
    )
    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    options.optimized_model_filepath = str(path)
    ort.InferenceSession(str(raw), options, providers=["CPUExecutionProvider"])
    raw.unlink()
    graph = onnx.load(str(path)).graph
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])

    vectors = json.loads((args.bundle / "model" / "test_vectors.json").read_text())
    worst = 0.0
    for case in vectors["cases"]:
        window = np.array(case["imu_window"], np.float32)
        out = session.run(None, {"imu_window": window})
        with torch.no_grad():
            ref = net(torch.from_numpy(window))
        worst = max([worst] + [float(np.abs(a - b.numpy()).max()) for a, b in zip(out, ref)])
        case["periodicity"] = np.round(out[0][0], 6).tolist()
        case["rate"] = np.round(out[1][0], 6).tolist()
    assert worst < 1e-4, "ONNX output differs from PyTorch"
    (args.out / "test_vectors.json").write_text(json.dumps(vectors))

    meta = json.loads((args.bundle / "model" / "imu_repnet.json").read_text())
    meta["model"] |= {
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "checkpoint": "repnet-slow.pt",
        "ops": sorted({n.op_type for n in graph.node}),
        "n_nodes": len(graph.node),
    }
    del meta["model"]["val_mae_reps"]
    meta["postprocessing"]["period_bins_s"] = [round(float(b), 6) for b in bins]
    meta["postprocessing"]["gate"]["on_thresh"] = GATE_ON
    meta["check"] = {"windows": len(vectors["cases"]), "max_abs_diff_vs_torch": worst}
    (args.out / "imu_repnet.json").write_text(json.dumps(meta, indent=2) + "\n")

    stream = json.loads((args.bundle / "model" / "stream_vectors.json").read_text())
    counter = RepCounter(args.out)
    stream["counts"] = [counter.update(np.array(chunk)) for chunk in stream["chunks"]]
    (args.out / "stream_vectors.json").write_text(json.dumps(stream))
    print(f"exported to {args.out}, largest difference from PyTorch {worst:.1e}")


def main():
    torch.set_num_threads(args.threads)
    torch.set_flush_denormal(True)
    args.out.mkdir(parents=True, exist_ok=True)
    cfg = load_repnet_config(str(REPRODUCE / "configs" / "repnet.yaml"))
    cfg["paths"]["root"] = REPRODUCE / "data" / "mm-fit"
    model, bins = starting_network(cfg)
    before = copy.deepcopy(model.state_dict())
    if args.weights:
        after = torch.load(args.weights, map_location="cpu")
    else:
        after = train(model, bins, cfg)
    blended = {k: torch.lerp(before[k], after[k], BLEND) for k in before}
    torch.save(blended, args.out / "repnet-slow.pt")
    model.load_state_dict(blended)
    export(model, bins)


if __name__ == "__main__":
    main()
