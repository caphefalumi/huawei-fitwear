"""Class names. Food names come from the food ONNX metadata; drink names are fixed by the drink model's training."""
import ast

DRINK_LABELS = ["coke_can_330", "pepsi_can_330", "fanta_can_330",
                "coke_bottle_390", "pepsi_bottle_390", "fanta_bottle_390"]


def read_names(session):
    """Ultralytics stores names as the string "{0: 'a', 1: 'b', ...}" in the ONNX custom metadata."""
    meta = session.get_modelmeta().custom_metadata_map
    if "names" not in meta:
        raise ValueError("ONNX file has no 'names' metadata (not an Ultralytics export?)")
    names = ast.literal_eval(meta["names"])
    if not names or sorted(names) != list(range(len(names))):
        raise ValueError(f"'names' metadata must have ids 0..N-1, got {sorted(names)[:5]}...")
    return [names[i] for i in range(len(names))]


def build_labels(food_session, drink_session):
    """Merged label list: food ids 0..F-1, then the 6 drinks at F..F+5."""
    food = read_names(food_session)
    drink = read_names(drink_session)
    if drink != DRINK_LABELS:
        raise ValueError(f"drink model classes {drink} != expected {DRINK_LABELS}")
    return food + drink, len(food)
