"""Run meal detection on one image or a folder.

python cli.py --image meal.jpg [--out result.json] [--draw annotated.jpg]
python cli.py --dir test_images/ [--out results/] [--draw samples/]   # --out / --draw are folders in --dir mode
"""
import argparse
import json
import sys
from pathlib import Path

import cv2

from meal_detector import MealDetector

HERE = Path(__file__).parent
EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}
COLORS = {"food": (60, 180, 75), "drink": (0, 130, 255)}  # BGR


def draw(img, result):
    img = img.copy()
    for d in result["detections"]:
        x1, y1, x2, y2 = map(int, d["bbox_xyxy"])
        color = COLORS[d["category"]]
        text = f"{d['class_id']} {d['label'].split(' (')[0]} {d['score']:.2f}"
        cv2.rectangle(img, (x1, y1), (x2, y2), color, max(2, img.shape[1] // 400))
        scale = max(0.5, img.shape[1] / 1200)
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, 1)
        cv2.rectangle(img, (x1, max(y1 - th - 6, 0)), (x1 + tw + 4, max(y1, th + 6)), color, -1)
        cv2.putText(img, text, (x1 + 2, max(y1 - 4, th + 2)), cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255), 1, cv2.LINE_AA)
    return img


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--image", type=Path)
    src.add_argument("--dir", type=Path)
    ap.add_argument("--out", type=Path, help="JSON file (--image) or folder (--dir); default: print to stdout")
    ap.add_argument("--draw", type=Path, help="annotated image file (--image) or folder (--dir)")
    ap.add_argument("--food-model", type=Path, default=HERE / "food_model.onnx")
    ap.add_argument("--drink-model", type=Path, default=HERE / "drink_model.onnx")
    ap.add_argument("--food-conf", type=float, default=0.35)
    ap.add_argument("--drink-conf", type=float, default=0.40)
    ap.add_argument("--iou", type=float, default=0.7)
    a = ap.parse_args()

    det = MealDetector(a.food_model, a.drink_model, a.food_conf, a.drink_conf, a.iou)
    images = [a.image] if a.image else sorted(p for p in a.dir.iterdir() if p.suffix.lower() in EXTS)
    folder = a.dir is not None
    for d in (a.out, a.draw):
        if folder and d:
            d.mkdir(parents=True, exist_ok=True)

    failed = 0
    for p in images:
        img = cv2.imread(str(p))
        if img is None:
            print(f"{p}: cannot read image", file=sys.stderr)
            failed += 1
            continue
        res = {"image": p.name, **det.detect(img)}
        text = json.dumps(res, ensure_ascii=False, indent=2)
        if a.out:
            (a.out / f"{p.stem}.json" if folder else a.out).write_text(text)
        if a.draw:
            cv2.imwrite(str(a.draw / f"{p.stem}.jpg" if folder else a.draw), draw(img, res))
        if not a.out:
            print(text)
        if folder:
            found = ", ".join(f"{d['label'].split(' (')[0]} {d['score']:.2f}" for d in res["detections"]) or "nothing"
            print(f"{p.name}: {found} ({res['inference_ms']} ms)", file=sys.stderr)
    det.close()
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
