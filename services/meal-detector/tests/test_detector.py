import os
import threading
from pathlib import Path

import cv2
import numpy as np
import pytest

from meal_detector import DRINK_LABELS, MealDetector, decode_image
from meal_detector.detector import letterbox, merge, scale_boxes

ROOT = Path(__file__).resolve().parents[1]
FOOD = Path(os.environ.get("FOOD_MODEL", ROOT / "food_model.onnx"))
DRINK = Path(os.environ.get("DRINK_MODEL", ROOT / "drink_model.onnx"))
IMAGES = sorted((ROOT / "test_images").glob("*.jpg"))
KEYS = {"class_id", "label", "score", "bbox_xyxy", "source", "category"}


@pytest.fixture(scope="module")
def det():
    if not (FOOD.exists() and DRINK.exists()):
        pytest.skip("ONNX models not found (set FOOD_MODEL / DRINK_MODEL)")
    d = MealDetector(FOOD, DRINK)
    yield d
    d.close()


@pytest.fixture(scope="module")
def results(det):
    assert IMAGES, "no test_images/*.jpg"
    return {p.name: det.detect(cv2.imread(str(p))) for p in IMAGES}


def test_labels(det):
    assert len(det.labels) == det.n_food + 6
    assert det.labels[det.n_food:] == DRINK_LABELS


def test_schema(det, results):
    for r in results.values():
        assert set(r) == {"image_width", "image_height", "detections", "model_versions", "inference_ms"}
        assert set(r["model_versions"]) == {"food_model", "drink_model"} and all(len(v) == 64 for v in r["model_versions"].values())
        for d in r["detections"]:
            assert set(d) == KEYS
            assert isinstance(d["class_id"], int) and isinstance(d["score"], float) and len(d["bbox_xyxy"]) == 4
            assert d["label"] == det.labels[d["class_id"]]
    assert any(r["detections"] for r in results.values()), "nothing detected on any test image"


def test_boxes_inside_image(results):
    for r in results.values():
        for d in r["detections"]:
            x1, y1, x2, y2 = d["bbox_xyxy"]
            assert 0 <= x1 <= x2 <= r["image_width"] and 0 <= y1 <= y2 <= r["image_height"]


def test_id_ranges_and_thresholds(det, results):
    for r in results.values():
        for d in r["detections"]:
            if d["category"] == "food":
                assert d["source"] == "food_model" and 0 <= d["class_id"] < det.n_food and d["score"] > det.food_conf
            else:
                assert d["source"] == "drink_model" and det.n_food <= d["class_id"] < det.n_food + 6
                assert d["score"] > det.drink_conf


def test_drink_images_find_their_drink(results):
    for name, r in results.items():
        if name.startswith("drink_"):
            want = name.split("_", 2)[2].rsplit(".", 1)[0]
            assert want in [d["label"] for d in r["detections"]], name


def test_overlap_rule():
    drink = np.array([[100, 100, 200, 300, 0.9, 58]], np.float32)
    food = np.array([[102, 105, 200, 300, 0.8, 3],    # IoU ~0.96 -> dropped
                     [100, 100, 200, 220, 0.8, 4],    # IoU 0.6 -> kept
                     [400, 400, 500, 500, 0.8, 5]],   # no overlap -> kept
                    np.float32)
    f, d = merge(food, drink, 0.7)
    assert f[:, 5].tolist() == [4, 5] and len(d) == 1
    f, _ = merge(food, drink[:0], 0.7)
    assert len(f) == 3


@pytest.mark.parametrize("h,w", [(480, 1000), (1000, 480), (333, 777), (640, 640), (100, 3000)])
def test_letterbox_round_trip(h, w):
    img = np.full((h, w, 3), 255, np.uint8)
    box = np.array([[w * 0.2, h * 0.3, w * 0.7, h * 0.9]])
    x1, y1, x2, y2 = box[0].astype(int)
    img[y1:y2, x1:x2] = 0
    t = letterbox(img, 640)
    assert t.shape == (1, 3, 640, 640) and t.dtype == np.float32
    g = t[0, 0]
    assert np.isclose(g[g != 0][0], 114 / 255) or (h == w)  # grey padding unless nothing to pad
    ys, xs = np.nonzero(g < 0.2)  # the black rectangle in letterbox space
    found = np.array([[xs.min(), ys.min(), xs.max() + 1, ys.max() + 1]], np.float32)
    back = scale_boxes(found, 640, (h, w))[0]
    tol = max(w, h) / 640 + 1  # one letterbox pixel in original pixels
    assert np.abs(back - [x1, y1, x2, y2]).max() <= tol


def test_empty_and_corrupt_input(det):
    for bad in (np.zeros((0, 0, 3), np.uint8), np.zeros((10, 10, 3), np.float32), "x"):
        with pytest.raises(ValueError):
            det.detect(bad)
    with pytest.raises(ValueError):
        decode_image(b"not an image")
    with pytest.raises(ValueError):
        decode_image(b"")
    r = det.detect(np.full((480, 640, 3), 255, np.uint8))  # blank image: empty list, not an error
    assert r["detections"] == []
    assert det.detect(np.full((50, 60), 128, np.uint8))["image_width"] == 60  # greyscale accepted


def test_thread_safety(det, results):
    imgs = {p.name: cv2.imread(str(p)) for p in IMAGES}
    out, errors = {}, []

    def work(names):
        try:
            for n in names:
                out[(threading.get_ident(), n)] = det.detect(imgs[n])["detections"]
        except Exception as e:  # noqa: BLE001
            errors.append(e)

    threads = [threading.Thread(target=work, args=(list(imgs),)) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors
    for (_, n), dets in out.items():
        assert dets == results[n]["detections"]
