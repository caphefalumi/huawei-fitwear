"""When can a count be trusted? Compare the network with a simple counter on the same recordings.

usage: python two_counters.py <out_prefix...>
  <out_prefix>  outputs saved by model_outputs.py for the test and unseen workouts, one per network

The simple counter finds how often the signal repeats itself (autocorrelation). It is told where the
set begins and ends, which the network is not. A count is wrong if it is off by more than one rep.
Two rules decide whether a count is shown:
- agreement: both counters are within one rep of each other;
- confidence: the network's mean periodicity in the set is among the highest, as many sets as
  agreement shows at the same speed.
Biceps curls are left out, because MM-Fit's alternate arms.
"""

import json
import math
import sys

import numpy as np

TOKENS, OFFSET = 128, 0.7
SHORTEST_S, LONGEST_S = 0.8, 12.5
# EDA.ipynb in github.com/KDMStromback/mm-fit: who did each test and unseen workout. People 0 and 1
# are also in training; the others are in neither training nor tuning.
PERSON = {0: 2, 5: 2, 9: 1, 10: 0, 11: 1, 12: 3, 13: 4, 20: 9}
IN_TRAINING = {0, 1}


def network_count(entry, outputs):
    """The network's own count 2 s after the set, and its mean periodicity inside it."""
    tokens = entry["n"] // 2
    p, rate, seen = np.zeros(tokens), np.zeros(tokens), np.zeros(tokens)
    for step in range(min(math.ceil((entry["end"] + 200) / 50), entry["k"])):
        end = (step + 1) * 5
        n = min(end, TOKENS)
        p[end - n : end] += outputs[step, TOKENS - n : TOKENS]
        rate[end - n : end] += outputs[step, 2 * TOKENS - n :]
        seen[end - n : end] += 1
    seen = np.maximum(seen, 1)
    count = math.floor((p / seen * rate / seen).sum() * 0.1 + OFFSET)
    return count, (p / seen)[entry["begin"] // 10 : entry["end"] // 10].mean()


def simple_count(x):
    """Reps in one set of 20 Hz samples: its length over the time after which it repeats."""
    x = x - x.mean(0)
    x[:, :3] /= max(x[:, :3].std(), 1e-6)
    x[:, 3:] /= max(x[:, 3:].std(), 1e-6)
    n = len(x)
    power = (np.abs(np.fft.rfft(x, 2 * n, axis=0)) ** 2).sum(1)
    similar = np.fft.irfft(power)[:n] / np.arange(n, 0, -1)
    lag = np.arange(int(SHORTEST_S * 20), min(int(LONGEST_S * 20), int(n * 0.6), n - 1))
    peaks = lag[(similar[lag] >= similar[lag - 1]) & (similar[lag] > similar[lag + 1])]
    if len(peaks) == 0:
        return 0
    period = peaks[similar[peaks] >= 0.85 * similar[peaks].max()][0]
    return round(n / period)


def load(prefix):
    values = np.memmap(prefix + ".bin", "<f4", "r")
    for entry in json.load(open(prefix + ".json")):
        if entry["kind"] != "set" or entry["ex"] == "bicep_curls":
            continue
        samples = values[entry["at"] :][: entry["n"] * 6].reshape(-1, 6)
        outputs = values[entry["at"] + entry["n"] * 6 :][: entry["k"] * 256].reshape(-1, 256)
        count, sure = network_count(entry, outputs)
        part = samples[round(entry["begin"] / 5) : round(entry["end"] / 5)]
        simple = simple_count(part.astype(np.float64))
        yield dict(
            entry,
            sure=sure,
            wrong=abs(count - entry["reps"]) > 1,
            simple_wrong=abs(simple - entry["reps"]) > 1,
            agree=abs(count - simple) <= 1,
        )


def percent(rows, key):
    return f"{100 * np.mean([r[key] for r in rows]):5.1f}%" if rows else "    -"


def main():
    for prefix in sys.argv[1:]:
        rows = list(load(prefix))
        print(f"\n{prefix}\n  s a rep   sets   wrong   new people   simple counter   shown if both agree,")
        print(" " * 58 + "wrong   by confidence")
        for pace in dict.fromkeys(r["pace"] for r in rows):
            sets = [r for r in rows if r["pace"] == pace]
            new = [r for r in sets if PERSON.get(r["w"], 0) not in IN_TRAINING]
            agree = [r for r in sets if r["agree"]]
            sure = sorted(sets, key=lambda r: -r["sure"])[: len(agree)]
            print(
                f"  {pace or 'own':>7}  {len(sets):5d}  {percent(sets, 'wrong')}  {percent(new, 'wrong'):>11}"
                f"  {percent(sets, 'simple_wrong'):>15}  {percent(sets, 'agree'):>12}"
                f"  {percent(agree, 'wrong')}  {percent(sure, 'wrong'):>10}"
            )
        slowest = [r for r in rows if r["pace"] == 6]
        print("  at 6 s a rep:      network   simple")
        for ex in sorted({r["ex"] for r in slowest}):
            sets = [r for r in slowest if r["ex"] == ex]
            print(f"  {ex:24} {percent(sets, 'wrong')}   {percent(sets, 'simple_wrong')}")


if __name__ == "__main__":
    main()
