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
    "finely diced",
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


_UNICODE_FRACTIONS = {
    "¼": 0.25,
    "½": 0.5,
    "¾": 0.75,
    "⅓": 1 / 3,
    "⅔": 2 / 3,
    "⅛": 0.125,
    "⅜": 0.375,
    "⅝": 0.625,
    "⅞": 0.875,
}

_EXTRA_UNIT_ALIASES = {
    **dict.fromkeys(("stalk", "stalks"), "stalk"),
    **dict.fromkeys(("sprig", "sprigs"), "sprig"),
    **dict.fromkeys(("slice", "slices"), "slice"),
    **dict.fromkeys(("carton", "cartons"), "carton"),
    **dict.fromkeys(("container", "containers"), "container"),
    **dict.fromkeys(("tub", "tubs"), "tub"),
    **dict.fromkeys(("pinch", "pinches"), "pinch"),
    **dict.fromkeys(("dash", "dashes"), "dash"),
}

_SIZE_PREFIX_WORDS = {
    "large",
    "medium",
    "small",
    "jumbo",
    "extra",
    "fresh",
    "ripe",
    "organic",
}

_PROTECTED_NUMERIC_NAMES = re.compile(
    r"^(?:\d+(?:\.\d+)?\s*%|80/20|90/10|93/7)(?=\s)|^\s*half\s+and\s+half\b"
)


def _leading_quantity(text: str) -> tuple[float, int] | None:
    range_match = re.match(r"(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)(?=\s)", text)
    if range_match:
        return float(range_match.group(2)), range_match.end()
    mixed = re.match(r"(\d+)\s+(\d+)/(\d+)(?=\s)", text)
    if mixed:
        if int(mixed.group(3)) == 0:
            return None
        return int(mixed.group(1)) + int(mixed.group(2)) / int(mixed.group(3)), mixed.end()
    fraction = re.match(r"(\d+)/(\d+)(?=\s)", text)
    if fraction:
        if int(fraction.group(2)) == 0:
            return None
        if f"{fraction.group(1)}/{fraction.group(2)}" not in {"80/20", "90/10", "93/7"}:
            return int(fraction.group(1)) / int(fraction.group(2)), fraction.end()
    mixed_unicode = re.match(r"(\d+)\s*([¼½¾⅓⅔⅛⅜⅝⅞])(?=\s)", text)
    if mixed_unicode:
        return int(mixed_unicode.group(1)) + _UNICODE_FRACTIONS[
            mixed_unicode.group(2)
        ], mixed_unicode.end()
    unicode_fraction = re.match(r"([¼½¾⅓⅔⅛⅜⅝⅞])(?=\s)", text)
    if unicode_fraction:
        return _UNICODE_FRACTIONS[unicode_fraction.group(1)], unicode_fraction.end()
    number = re.match(r"(\d+(?:\.\d+)?)(?=\s)", text)
    if number:
        return float(number.group(1)), number.end()
    return None


def _unit_token(text: str) -> tuple[str | None, int]:
    match = re.match(r"([A-Za-z]+)\b", text)
    if not match:
        return None, 0
    token = match.group(1).lower()
    canonical = UNIT_ALIASES.get(token) or _EXTRA_UNIT_ALIASES.get(token)
    if canonical is None:
        return None, 0
    end = match.end()
    if end < len(text) and text[end] == ".":
        end += 1
    connector = re.match(r"\s+of\b", text[end:])
    if connector:
        end += connector.end()
    return canonical, end


def extract_embedded_quantity(
    name: str, quantity: float | None = None, unit: str | None = None
) -> tuple[str, float | None, str | None]:
    """Rescue quantities/units baked into ingredient names without touching
    identity numbers such as 2% milk, 80/20 beef, or half and half."""
    original = " ".join(name.strip().split())
    if not original or _PROTECTED_NUMERIC_NAMES.search(original.lower()):
        return name, quantity, unit
    parsed = _leading_quantity(original)
    if parsed is None:
        return name, quantity, unit
    embedded_quantity, consumed = parsed
    leading_quantity = embedded_quantity
    rest = original[consumed:].lstrip(" -–—")
    embedded_unit: str | None = None

    package = re.match(r"\((\d+(?:\.\d+)?)\s*([A-Za-z]+)\)\s*", rest, re.IGNORECASE)
    if package:
        package_unit = normalize_unit(package.group(2))
        embedded_quantity *= float(package.group(1))
        embedded_unit = package_unit
        rest = rest[package.end() :].lstrip()
        container_token, container_end = _unit_token(rest)
        if container_token in {"can", "jar", "carton", "container", "tub", "box", "bag", "pack"}:
            if quantity is not None and (unit is None or not unit.strip()):
                embedded_unit = container_token
            elif quantity is None and normalize_unit(unit) == container_token:
                embedded_quantity = leading_quantity
            rest = rest[container_end:].lstrip()
    else:
        while True:
            size_match = re.match(r"([A-Za-z]+)\b", rest)
            if not size_match or size_match.group(1).lower() not in _SIZE_PREFIX_WORDS:
                break
            rest = rest[size_match.end() :].lstrip()
        embedded_unit, unit_end = _unit_token(rest)
        if embedded_unit is not None:
            rest = rest[unit_end:].lstrip()
        else:
            embedded_unit = "count"

    clean_name = rest.strip(" -–—,")
    if not clean_name:
        return name, quantity, unit
    return (
        clean_name,
        quantity if quantity is not None else embedded_quantity,
        unit if unit is not None and unit.strip() else embedded_unit,
    )


def grocery_merge_key(name: str) -> str:
    """Deterministic grocery dedupe key: merges singular/plural and safe recipe
    modifiers while protecting differentiating varieties (sweet/baby potato,
    red/green onion, whole/almond milk)."""
    text = extract_embedded_quantity(name)[0].lower()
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
    **dict.fromkeys(("g", "gram", "grams"), "g"),
    **dict.fromkeys(("kg", "kilogram", "kilograms"), "kg"),
    **dict.fromkeys(("ml", "milliliter", "milliliters"), "ml"),
    **dict.fromkeys(("l", "liter", "liters"), "l"),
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
    def rank(value: IngredientInput) -> tuple[int, int, int, int]:
        display = value.display_name.strip()
        words = set(re.findall(r"[a-z]+", display.lower()))
        prep_modifiers = len(words & _STRIP_WORDS) + sum(
            1 for phrase in _STRIP_PHRASES if phrase in display.lower()
        )
        priority = {"staple": 0, "routine": 1}.get(value.source_type, 2)
        return (1 if re.match(r"\d", display) else 0, prep_modifiers, priority, len(display))

    return min(values, key=rank)


def _extracted_entry(entry: IngredientInput) -> IngredientInput:
    clean_display, quantity, unit = extract_embedded_quantity(
        entry.display_name, entry.quantity, entry.unit
    )
    clean_canonical = extract_embedded_quantity(entry.canonical_name)[0].strip().lower()
    return IngredientInput(
        canonical_name=clean_canonical or clean_display.lower(),
        display_name=clean_display,
        quantity=quantity,
        unit=unit,
        category=entry.category,
        source_type=entry.source_type,
        meal_id=entry.meal_id,
        default_store_id=entry.default_store_id,
        preferred_product_url=entry.preferred_product_url,
        routine_title=entry.routine_title,
    )


def _unified_quantities(values: list[IngredientInput]) -> dict[str | None, Decimal]:
    rows = [
        (normalize_unit(value.unit), Decimal(str(value.quantity)))
        for value in values
        if value.quantity is not None
    ]
    units = {unit for unit, _ in rows}

    def convert(row: tuple[str | None, Decimal]) -> tuple[str | None, Decimal]:
        unit, amount = row
        if unit is None and "count" in units:
            return "count", amount
        if unit == "oz" and "lb" in units:
            return "lb", amount / Decimal(16)
        if unit == "tsp" and "cup" in units:
            return "cup", amount / Decimal(48)
        if unit == "tsp" and "tbsp" in units:
            return "tbsp", amount / Decimal(3)
        if unit == "tbsp" and "cup" in units:
            return "cup", amount / Decimal(16)
        return row

    converted_units: set[str] = set()

    def tracked_convert(row: tuple[str | None, Decimal]) -> tuple[str | None, Decimal]:
        converted = convert(row)
        if converted != row and converted[0] in {"lb", "tbsp", "cup"}:
            converted_units.add(converted[0])
        return converted

    buckets: dict[str | None, Decimal] = defaultdict(Decimal)
    for unit, amount in map(tracked_convert, rows):
        buckets[unit] += amount
    for unit in converted_units:
        if unit in buckets:
            buckets[unit] = buckets[unit].quantize(Decimal("0.01"))
    return buckets


_PANTRY_AS_NEEDED = re.compile(
    r"\b(?:salt|pepper|oil|spice|spices|herb|herbs|cooking spray|condiment)\b", re.IGNORECASE
)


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
    prepared = [_extracted_entry(entry) for entry in entries]
    for entry in _split_compound_seasonings(prepared):
        merge_key = grocery_merge_key(entry.canonical_name or entry.display_name)
        grouped[merge_key].append(entry)
    result: list[AggregatedItem] = []
    for canonical, values in grouped.items():
        buckets = _unified_quantities(values)
        if buckets.get("dozen") and buckets.get("count"):
            buckets["count"] += buckets.pop("dozen") * 12
        quantified = bool(buckets)
        has_unquantified = any(value.quantity is None for value in values)
        all_same = len(buckets) == 1 and not has_unquantified
        meal_ids = list(
            dict.fromkeys(value.meal_id for value in values if value.meal_id is not None)
        )
        item_category = next((v.category for v in values if v.category), "other")
        quantity: float | None
        unit: str | None
        quantity_display: str | None
        if not quantified:
            quantity = unit = None
            pantry_or_seasoning = item_category == "pantry" or any(
                _PANTRY_AS_NEEDED.search(value.display_name) for value in values
            )
            if pantry_or_seasoning:
                quantity_display = "as needed"
            elif meal_ids:
                count = len(meal_ids)
                quantity_display = f"for {count} meal{'s' if count != 1 else ''}"
            else:
                quantity_display = None
        elif all_same:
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
            if has_unquantified and not has_quantified_staple:
                parts.append("as needed")
            quantity_display = " + ".join(parts) or None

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
