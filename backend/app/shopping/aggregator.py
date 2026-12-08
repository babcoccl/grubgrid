from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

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
    **dict.fromkeys(("count", "ct", "ea", "each"), "count"),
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
    source_meal_ids: list[Any] = field(default_factory=list)
    source_routine_titles: list[str] = field(default_factory=list)
    default_store_id: Any = None
    preferred_product_url: str | None = None


def aggregate_items(entries: list[IngredientInput]) -> list[AggregatedItem]:
    grouped: dict[str, list[IngredientInput]] = defaultdict(list)
    for entry in entries:
        grouped[entry.canonical_name.strip().lower()].append(entry)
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
            if any(value.quantity is None for value in values):
                parts.append("as needed")
            quantity_display = " + ".join(parts) or None
        meal_ids = list(
            dict.fromkeys(value.meal_id for value in values if value.meal_id is not None)
        )
        explicit_store = next(
            (value.default_store_id for value in values if value.default_store_id), None
        )
        preferred = next(
            (value.preferred_product_url for value in values if value.preferred_product_url), None
        )
        routine_titles = list(
            dict.fromkeys(value.routine_title for value in values if value.routine_title)
        )
        if any(value.source_type == "meal" for value in values):
            source_type = "meal"
        elif any(value.source_type == "routine" for value in values):
            source_type = "routine"
        else:
            source_type = "staple"
        result.append(
            AggregatedItem(
                canonical_name=canonical,
                display_name=next((v.display_name for v in values if v.display_name), canonical),
                quantity=quantity,
                unit=unit,
                quantity_display=quantity_display,
                category=next((v.category for v in values if v.category), "other"),
                source_type=source_type,
                source_meal_ids=meal_ids,
                source_routine_titles=routine_titles,
                default_store_id=explicit_store,
                preferred_product_url=preferred,
            )
        )
    return result
