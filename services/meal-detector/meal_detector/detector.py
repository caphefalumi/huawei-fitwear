"""Two-model meal detection: one preprocessed tensor -> food model || drink model -> merge -> JSON-ready dict."""
import hashlib
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
import onnxruntime as ort

from .labels import build_labels

PAD_VALUE = 114  # Ultralytics letterbox grey


def letterbox(img, size):
    """BGR HxWx3 uint8 -> float32 [1, 3, size, size] RGB in [0, 1]. Same arithmetic as Ultralytics LetterBox(auto=False)."""
    h, w = img.shape[:2]
    r = min(size / h, size / w)
    new_w, new_h = max(round(w * r), 1), max(round(h * r), 1)
    if (w, h) != (new_w, new_h):
        img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    dw, dh = (size - new_w) / 2, (size - new_h) / 2
    top, bottom, left, right = round(dh - 0.1), round(dh + 0.1), round(dw - 0.1), round(dw + 0.1)
    img = cv2.copyMakeBorder(img, top, bottom, left, right, cv2.BORDER_CONSTANT, value=(PAD_VALUE,) * 3)
    return np.ascontiguousarray(img[..., ::-1].transpose(2, 0, 1)[None], dtype=np.float32) / 255


def scale_boxes(boxes, size, orig_hw):
    """Undo letterbox: xyxy in size x size space -> original image pixels, clipped. Mirrors Ultralytics scale_boxes."""
    h, w = orig_hw
    r = min(size / h, size / w)
    new_h, new_w = max(round(h * r), 1), max(round(w * r), 1)
    pad_x, pad_y = round((size - new_w) / 2 - 0.1), round((size - new_h) / 2 - 0.1)
    boxes = boxes.astype(np.float32).copy()
    boxes[:, [0, 2]] = ((boxes[:, [0, 2]] - pad_x) / (new_w / w)).clip(0, w)
    boxes[:, [1, 3]] = ((boxes[:, [1, 3]] - pad_y) / (new_h / h)).clip(0, h)
    return boxes


def box_iou(a, b):
    """[N, 4] x [M, 4] xyxy -> [N, M] IoU."""
    lt = np.maximum(a[:, None, :2], b[None, :, :2])
    rb = np.minimum(a[:, None, 2:], b[None, :, 2:])
    inter = np.prod((rb - lt).clip(0), axis=2)
    area = lambda x: np.prod(x[:, 2:] - x[:, :2], axis=1)
    return inter / (area(a)[:, None] + area(b)[None, :] - inter + 1e-9)


def merge(food, drink, iou_thr):
    """Drop food boxes that overlap any drink box with IoU > iou_thr. Inputs [N, 6] rows; returns (food, drink)."""
    if len(food) and len(drink):
        food = food[(box_iou(food[:, :4], drink[:, :4]) <= iou_thr).all(1)]
    return food, drink


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def decode_image(data: bytes) -> np.ndarray:
    """Encoded image bytes (JPEG/PNG/WebP/BMP/TIFF...) -> BGR array. Raises ValueError on empty or undecodable input."""
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data else None
    if img is None:
        raise ValueError("could not decode image bytes")
    return img


class MealDetector:
    """Load once, call detect() from any number of threads (onnxruntime sessions are thread-safe for run())."""

    def __init__(self, food_path, drink_path, food_conf=0.35, drink_conf=0.40, iou_thr=0.7, providers=None,
                 intra_op_threads=0):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = intra_op_threads  # 0 = onnxruntime default (all physical cores)
        providers = providers or ["CPUExecutionProvider"]
        self.food = ort.InferenceSession(str(food_path), opts, providers=providers)
        self.drink = ort.InferenceSession(str(drink_path), opts, providers=providers)
        self.labels, self.n_food = build_labels(self.food, self.drink)
        self.food_conf, self.drink_conf, self.iou_thr = food_conf, drink_conf, iou_thr
        self.food_size, self.drink_size = self._imgsz(self.food), self._imgsz(self.drink)
        self.model_versions = {"food_model": sha256(food_path), "drink_model": sha256(drink_path)}
        self._pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="meal-detector")

    @staticmethod
    def _imgsz(sess):
        shape = sess.get_inputs()[0].shape  # [1, 3, H, W]
        if not all(isinstance(d, int) for d in shape) or shape[2] != shape[3]:
            raise ValueError(f"expected a static square input, got {shape}")
        return shape[2]

    @staticmethod
    def _run(sess, tensor, conf):
        """One model on a letterboxed tensor -> [N, 6] x1, y1, x2, y2, score, class in letterbox pixels."""
        inp = sess.get_inputs()[0]
        x = tensor.astype(np.float16) if inp.type == "tensor(float16)" else tensor
        out = sess.run(None, {inp.name: x})[0][0].astype(np.float32)  # [300, 6], NMS-free
        return out[out[:, 4] > conf]  # '>' like Ultralytics

    def detect(self, image: np.ndarray) -> dict:
        if not isinstance(image, np.ndarray) or image.size == 0 or image.dtype != np.uint8:
            raise ValueError("image must be a non-empty uint8 numpy array (BGR)")
        if image.ndim == 2:
            image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
        elif image.ndim == 3 and image.shape[2] == 4:
            image = cv2.cvtColor(image, cv2.COLOR_BGRA2BGR)
        elif image.ndim != 3 or image.shape[2] != 3:
            raise ValueError(f"unsupported image shape {image.shape}")

        t0 = time.perf_counter()
        hw = image.shape[:2]
        tensors = {s: letterbox(image, s) for s in {self.food_size, self.drink_size}}  # one pass when sizes match
        food_job = self._pool.submit(self._run, self.food, tensors[self.food_size], self.food_conf)
        drink_job = self._pool.submit(self._run, self.drink, tensors[self.drink_size], self.drink_conf)
        food, drink = food_job.result(), drink_job.result()
        food[:, :4] = scale_boxes(food[:, :4], self.food_size, hw)
        drink[:, :4] = scale_boxes(drink[:, :4], self.drink_size, hw)
        drink[:, 5] += self.n_food  # drink ids 0-5 -> n_food..n_food+5
        food, drink = merge(food, drink, self.iou_thr)  # in original pixels, so it works even if the two sizes differ

        dets = [self._row(r, "food_model", "food") for r in food] + [self._row(r, "drink_model", "drink") for r in drink]
        dets.sort(key=lambda d: -d["score"])
        return {"image_width": hw[1], "image_height": hw[0], "detections": dets,
                "model_versions": self.model_versions, "inference_ms": round((time.perf_counter() - t0) * 1000, 1)}

    def _row(self, r, source, category):
        c = int(r[5])
        return {"class_id": c, "label": self.labels[c], "score": round(float(r[4]), 4),
                "bbox_xyxy": [round(float(v), 1) for v in r[:4]], "source": source, "category": category}

    def close(self):
        self._pool.shutdown(wait=True)
