import re
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

# Multi-word recipe qualifiers safe to strip (word-boundary matched, longest first).
_STRIP_PHRASES = [
    "at room temperature",
    "room temperature",
    "extra large",
    "extra virgin",
    "boneless skinless",
    "skinless boneless",
    "all purpose",
    "finely chopped",
    "freshly ground",
    "freshly grated",
    "thinly sliced",
    "roughly chopped",
    "cut into",
    "for serving",
    "to taste",
    "as needed",
]

# Single-word non-differentiating size/prep/freshness modifiers.
_STRIP_WORDS = {
    "large",
    "medium",
    "small",
    "jumbo",
    "fresh",
    "organic",
    "raw",
    "boneless",
    "skinless",
    "unsalted",
    "salted",
    "pure",
    "ripe",
    "chopped",
    "diced",
    "minced",
    "sliced",
    "shredded",
    "grated",
    "crushed",
    "cubed",
    "peeled",
    "seeded",
    "trimmed",
    "halved",
    "quartered",
    "beaten",
    "melted",
    "softened",
    "divided",
    "optional",
    "plain",
    "lean",
}

_IRREGULAR_SINGULARS = {
    "tomatoes": "tomato",
    "potatoes": "potato",
    "loaves": "loaf",
    "halves": "half",
    "leaves": "leaf",
    "berries": "berry",
    "cherries": "cherry",
    "strawberries": "strawberry",
    "blueberries": "blueberry",
    "raspberries": "raspberry",
    "blackberries": "blackberry",
    "cranberries": "cranberry",
    "tortillas": "tortilla",
    "chiles": "chili",
    "chilies": "chili",
    "cloves": "clove",
    "bunches": "bunch",
    "peaches": "peach",
    "radishes": "radish",
    "anchovies": "anchovy",
}

# Words where a trailing "s" is part of the noun itself — never singularize.
_PROTECTED_WORDS = {
    "hummus",
    "asparagus",
    "couscous",
    "molasses",
    "oats",
    "grits",
    "greens",
    "peas",
    "beans",
    "lentils",
    "chips",
    "fries",
    "noodles",
    "macaroni",
    "spaghetti",
    "swiss",
    "tahini",
    "salsa",
    "pesto",
    "tofu",
}


def _singularize_word(word: str) -> str:
    if word in _PROTECTED_WORDS:
        return word
    if word in _IRREGULAR_SINGULARS:
        return _IRREGULAR_SINGULARS[word]
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 4 and word.endswith(("ches", "shes", "xes", "zes")):
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def grocery_merge_key(name: str) -> str:
    """Deterministic grocery dedupe key: merges singular/plural and safe recipe
    modifiers while protecting differentiating varieties (sweet/baby potato,
    red/green onion, whole/almond milk)."""
    text = name.lower()
    text = re.sub(r"[()\-/,'.]", " ", text)
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    for phrase in _STRIP_PHRASES:
        text = re.sub(rf"\b{re.escape(phrase)}\b", " ", text)
    words = [word for word in text.split() if word]
    kept = [word for word in words if word not in _STRIP_WORDS]
    if not kept:
        kept = words
    result = " ".join(_singularize_word(word) for word in kept)
    result = re.sub(r"\s+", " ", result).strip()
    if result == "yellow onion":
        result = "onion"
    if not result:
        return " ".join(name.strip().lower().split())
    return result


UNIT_ALIASES = {
    **dict.fromkeys(("lb", "lbs", "pound", "pounds"), "lb"),
    **dict.fromkeys(("oz", "ounce", "ounces"), "oz"),
    **dict.fromkeys(("cup", "cups"), "cup"),
    **dict.fromkeys(("tbsp", "tablespoon", "tablespoons"), "tbsp"),
    **dict.fromkeys(("tsp", "teaspoon", "teaspoons"), "tsp"),
    **dict.fromkeys(("clove", "cloves"), "clove"),
    **dict.fromkeys(("pack", "packs", "pkg", "package", "packages"), "pack"),
    **dict.fromkeys(("bag", "bags"), "bag"),
    **dict.fromkeys(("box", "boxes"), "box"),
    **dict.fromkeys(("can", "cans"), "can"),
    **dict.fromkeys(("jar", "jars"), "jar"),
    **dict.fromkeys(("loaf", "loaves"), "loaf"),
    **dict.fromkeys(("dozen", "doz"), "dozen"),
    **dict.fromkeys(("gallon", "gallons", "gal"), "gallon"),
    **dict.fromkeys(("bunch", "bunches"), "bunch"),
    **dict.fromkeys(("head", "heads"), "head"),
    **dict.fromkeys(("bottle", "bottles"), "bottle"),
    **dict.fromkeys(
        ("count", "ct", "ea", "each", "whole", "piece", "pieces", "pc", "pcs"), "count"
    ),
}


def normalize_unit(unit: str | None) -> str | None:
    if unit is None or not unit.strip():
        return None
    cleaned = unit.strip().lower()
    return UNIT_ALIASES.get(cleaned, cleaned)


def format_number(value: Decimal | float | int) -> str:
    text = format(Decimal(str(value)), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


@dataclass
class IngredientInput:
    canonical_name: str
    display_name: str
    quantity: float | None = None
    unit: str | None = None
    category: str = "other"
    source_type: str = "meal"
    meal_id: Any = None
    default_store_id: Any = None
    preferred_product_url: str | None = None
    routine_title: str | None = None


@dataclass
class AggregatedItem:
    canonical_name: str
    display_name: str
    quantity: float | None
    unit: str | None
    quantity_display: str | None
    category: str
    source_type: str
    purely_meal_sourced: bool = True
    source_meal_ids: list[Any] = field(default_factory=list)
    source_routine_titles: list[str] = field(default_factory=list)
    default_store_id: Any = None
    preferred_product_url: str | None = None


def _representative(values: list[IngredientInput]) -> IngredientInput:
    def rank(value: IngredientInput) -> tuple[int, int]:
        priority = {"staple": 0, "routine": 1}.get(value.source_type, 2)
        return (priority, len(value.display_name.strip()))

    return min(values, key=rank)


def _split_compound_seasonings(entries: list[IngredientInput]) -> list[IngredientInput]:
    compounds = {
        "salt and pepper",
        "salt & pepper",
        "salt and black pepper",
        "salt & black pepper",
        "kosher salt and black pepper",
    }
    expanded: list[IngredientInput] = []
    for entry in entries:
        base = " ".join((entry.canonical_name or entry.display_name).strip().lower().split())
        if base not in compounds:
            expanded.append(entry)
            continue
        for display_name, canonical_name in (("Salt", "salt"), ("Black pepper", "black pepper")):
            expanded.append(
                IngredientInput(
                    canonical_name=canonical_name,
                    display_name=display_name,
                    quantity=entry.quantity,
                    unit=entry.unit,
                    category="pantry",
                    source_type=entry.source_type,
                    meal_id=entry.meal_id,
                    default_store_id=entry.default_store_id,
                    routine_title=entry.routine_title,
                )
            )
    return expanded


def aggregate_items(entries: list[IngredientInput]) -> list[AggregatedItem]:
    grouped: dict[str, list[IngredientInput]] = defaultdict(list)
    for entry in _split_compound_seasonings(entries):
        merge_key = grocery_merge_key(entry.canonical_name or entry.display_name)
        grouped[merge_key].append(entry)
    result: list[AggregatedItem] = []
    for canonical, values in grouped.items():
        buckets: dict[str | None, Decimal] = defaultdict(Decimal)
        quantified = False
        for value in values:
            bucket_unit = normalize_unit(value.unit)
            if value.quantity is not None:
                quantified = True
                buckets[bucket_unit] += Decimal(str(value.quantity))
            else:
                buckets[bucket_unit] += Decimal(0)
        if buckets.get("dozen") and buckets.get("count"):
            buckets["count"] += buckets.pop("dozen") * 12
        nonempty_units = [unit for unit, amount in buckets.items() if amount != 0]
        has_unquantified = any(value.quantity is None for value in values)
        all_same = len(set(buckets)) <= 1 and not has_unquantified
        quantity: float | None
        unit: str | None
        quantity_display: str | None
        if not quantified:
            quantity = unit = quantity_display = None
        elif all_same and len(nonempty_units) <= 1:
            unit = next(iter(buckets), None)
            quantity = float(buckets[unit])
            quantity_display = f"{format_number(buckets[unit])}{f' {unit}' if unit else ''}"
        else:
            quantity = unit = None
            parts = [
                f"{format_number(amount)}{f' {bucket}' if bucket else ''}"
                for bucket, amount in buckets.items()
                if amount != 0
            ]
            has_quantified_staple = any(
                value.quantity is not None and value.source_type in {"staple", "routine"}
                for value in values
            )
            if any(value.quantity is None for value in values) and not has_quantified_staple:
                parts.append("as needed")
            quantity_display = " + ".join(parts) or None
        meal_ids = list(
            dict.fromkeys(value.meal_id for value in values if value.meal_id is not None)
        )

        def _first_by_priority(attr: str, values: list[IngredientInput] = values) -> Any:
            ordered = sorted(
                values,
                key=lambda v: {"staple": 0, "routine": 1}.get(v.source_type, 2),
            )
            return next((getattr(v, attr) for v in ordered if getattr(v, attr)), None)

        explicit_store = _first_by_priority("default_store_id")
        preferred = _first_by_priority("preferred_product_url")
        routine_titles = list(
            dict.fromkeys(value.routine_title for value in values if value.routine_title)
        )
        if any(value.source_type == "meal" for value in values):
            source_type = "meal"
        elif any(value.source_type == "routine" for value in values):
            source_type = "routine"
        else:
            source_type = "staple"
        rep = _representative(values)
        result.append(
            AggregatedItem(
                canonical_name=(rep.canonical_name or canonical).strip().lower() or canonical,
                display_name=(rep.display_name or canonical).strip(),
                quantity=quantity,
                unit=unit,
                quantity_display=quantity_display,
                category=next((v.category for v in values if v.category), "other"),
                source_type=source_type,
                purely_meal_sourced=all(value.source_type == "meal" for value in values),
                source_meal_ids=meal_ids,
                source_routine_titles=routine_titles,
                default_store_id=explicit_store,
                preferred_product_url=preferred,
            )
        )
    return result
