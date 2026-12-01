"""Latency benchmark: python bench.py [--runs 42] [--threads 0]

Single-model rows = letterbox + one session.run + threshold (no merge); "both" = full MealDetector.detect().
"""
import argparse
import platform
import time
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from meal_detector import MealDetector
from meal_detector.detector import letterbox

HERE = Path(__file__).parent
ap = argparse.ArgumentParser()
ap.add_argument("--runs", type=int, default=42)
ap.add_argument("--threads", type=int, default=0, help="onnxruntime intra-op threads per session (0 = default)")
a = ap.parse_args()

t = time.perf_counter()
det = MealDetector(HERE / "food_model.onnx", HERE / "drink_model.onnx", intra_op_threads=a.threads)
load_ms = (time.perf_counter() - t) * 1000
imgs = [cv2.imread(str(p)) for p in sorted((HERE / "test_images").glob("*.jpg"))]

cases = {
    "food only": lambda im: det._run(det.food, letterbox(im, det.food_size), det.food_conf),
    "drink only": lambda im: det._run(det.drink, letterbox(im, det.drink_size), det.drink_conf),
    "both (concurrent, full detect)": det.detect,
}
print(f"{platform.machine()} {platform.processor() or ''} | {platform.platform()} | onnxruntime {ort.__version__} "
      f"{det.food.get_providers()[0]} | intra-op threads {a.threads or 'default'}")
print(f"model load (both sessions + checksums): {load_ms:.0f} ms")
print(f"{'case':<32}{'mean ms':>9}{'p95 ms':>9}{'runs':>6}")
for name, fn in cases.items():
    for i in range(3):  # warm-up
        fn(imgs[i % len(imgs)])
    ms = []
    for i in range(a.runs):
        t = time.perf_counter()
        fn(imgs[i % len(imgs)])
        ms.append((time.perf_counter() - t) * 1000)
    print(f"{name:<32}{np.mean(ms):>9.1f}{np.percentile(ms, 95):>9.1f}{len(ms):>6}")
det.close()
