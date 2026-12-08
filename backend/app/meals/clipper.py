import re
from html import unescape
from typing import Any
from urllib.parse import urlparse

from app.meals.schemas import MealClipRequest

MAX_CLIPPED_RAW_INPUT = 8000
_DURATION_RE = re.compile(
    r"^P(?:(?P<weeks>\d+(?:\.\d+)?)W)?(?:(?P<days>\d+(?:\.\d+)?)D)?"
    r"(?:T(?:(?P<hours>\d+(?:\.\d+)?)H)?(?:(?P<minutes>\d+(?:\.\d+)?)M)?"
    r"(?:(?P<seconds>\d+(?:\.\d+)?)S)?)?$",
    re.IGNORECASE,
)


def _clean(value: object) -> str:
    return " ".join(unescape(str(value)).split()).strip()


def parse_iso8601_minutes(value: object) -> int | None:
    if not isinstance(value, str):
        return None
    match = _DURATION_RE.fullmatch(value.strip())
    if match is None:
        return None
    parts = {key: float(raw) for key, raw in match.groupdict().items() if raw is not None}
    if not parts:
        return None
    minutes = (
        parts.get("weeks", 0.0) * 7 * 24 * 60
        + parts.get("days", 0.0) * 24 * 60
        + parts.get("hours", 0.0) * 60
        + parts.get("minutes", 0.0)
        + parts.get("seconds", 0.0) / 60
    )
    return max(1, round(minutes)) if minutes > 0 else None


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        cleaned = _clean(value)
        return [cleaned] if cleaned else []
    if isinstance(value, list | tuple):
        out: list[str] = []
        for item in value:
            out.extend(_strings(item))
        return out
    if isinstance(value, dict):
        for key in ("text", "name", "itemListElement"):
            found = _strings(value.get(key))
            if found:
                return found
    return []


def _instruction_strings(value: Any) -> list[str]:
    if isinstance(value, str):
        cleaned = _clean(value)
        return [cleaned] if cleaned else []
    if isinstance(value, list | tuple):
        out: list[str] = []
        for item in value:
            out.extend(_instruction_strings(item))
        return out
    if isinstance(value, dict):
        text = _clean(value.get("text", ""))
        if text:
            return [text]
        nested = _instruction_strings(value.get("itemListElement"))
        if nested:
            section = _clean(value.get("name", ""))
            return ([section] if section else []) + nested
        name = _clean(value.get("name", ""))
        return [name] if name else []
    return []


def _first_text(value: Any) -> str | None:
    values = _strings(value)
    return values[0] if values else None


def _url_slug_title(source_url: str) -> str:
    try:
        parsed = urlparse(source_url)
        slug = parsed.path.rstrip("/").split("/")[-1]
    except ValueError:
        slug = ""
    return (slug.replace("-", " ").replace("_", " ").strip().title() or "Clipped Recipe")[:200]


def _find_recipe_node(value: Any) -> dict[str, Any] | None:
    if isinstance(value, list | tuple):
        for item in value:
            found = _find_recipe_node(item)
            if found is not None:
                return found
    if not isinstance(value, dict):
        return None
    raw_type = value.get("@type")
    types = raw_type if isinstance(raw_type, list) else [raw_type]
    if any(isinstance(item, str) and item.lower() == "recipe" for item in types):
        return value
    return _find_recipe_node(value.get("@graph"))


def parse_clipped_metadata(raw_input: str) -> tuple[str | None, int | None, int | None]:
    if not raw_input.startswith("Clipped recipe:"):
        return None, None, None
    first_line = raw_input.splitlines()[0]
    title = first_line.removeprefix("Clipped recipe:").strip() or None

    def minutes(label: str) -> int | None:
        match = re.search(rf"^{re.escape(label)}: (\d+) minutes$", raw_input, re.MULTILINE)
        return int(match.group(1)) if match else None

    return title, minutes("Prep time"), minutes("Cook time")


def format_clipped_recipe(data: MealClipRequest) -> tuple[str, str, int | None, int | None]:
    recipe = _find_recipe_node(data.json_ld_recipe) or data.json_ld_recipe or {}
    title = (
        _first_text(recipe.get("name"))
        or (_clean(data.page_title) if data.page_title else "")
        or _url_slug_title(data.source_url)
    )[:200]
    prep_minutes = parse_iso8601_minutes(recipe.get("prepTime"))
    cook_minutes = parse_iso8601_minutes(recipe.get("cookTime"))

    ingredients = _strings(recipe.get("recipeIngredient")) if recipe else []
    instructions = _instruction_strings(recipe.get("recipeInstructions")) if recipe else []
    sections = [f"Clipped recipe: {title}", f"Source: {data.source_url}"]
    if prep_minutes is not None:
        sections.append(f"Prep time: {prep_minutes} minutes")
    if cook_minutes is not None:
        sections.append(f"Cook time: {cook_minutes} minutes")
    if ingredients:
        sections.append("Ingredients:\n" + "\n".join(f"- {item}" for item in ingredients))
    if instructions:
        sections.append(
            "Instructions:\n"
            + "\n".join(f"{index}. {step}" for index, step in enumerate(instructions, 1))
        )
    if data.extracted_text and (not ingredients or not instructions):
        fallback = _clean(data.extracted_text)
        if fallback:
            sections.append(f"Extracted page text:\n{fallback}")
    raw_input = "\n\n".join(sections)
    if len(raw_input) > MAX_CLIPPED_RAW_INPUT:
        raw_input = raw_input[: MAX_CLIPPED_RAW_INPUT - 1].rstrip() + "…"
    return title, raw_input, prep_minutes, cook_minutes
