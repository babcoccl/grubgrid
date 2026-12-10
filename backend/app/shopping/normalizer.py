"""Pantry on-hand matching for shopping list auto-check.

Matches recipe ingredient canonical names against a household's active
``always_on_hand`` pantry staples, normalizing common cooking modifiers
("extra virgin olive oil" -> "olive oil", "kosher salt" -> "salt") without
blind substring matching ("oil" must never match "boiled egg").
"""

_MODIFIER_TOKENS = {
    "extra",
    "virgin",
    "kosher",
    "sea",
    "table",
    "fine",
    "coarse",
    "freshly",
    "ground",
    "cracked",
    "unsalted",
    "salted",
    "all",
    "purpose",
    "unbleached",
    "granulated",
    "white",
    "light",
    "dark",
    "low",
    "sodium",
    "reduced",
    "dried",
    "whole",
    "pure",
    "organic",
    "regular",
    "plain",
    "warm",
    "cold",
}

# Multi-word modifier phrases stripped before token-level stripping. Longest
# first so "freshly ground" wins over "ground".
_MODIFIER_PHRASES = [
    "extra virgin",
    "freshly ground",
    "low sodium",
    "reduced sodium",
    "all-purpose",
    "all purpose",
]


def _canonicalize(text: str) -> str:
    return " ".join(text.strip().lower().replace("-", " ").split())


def _strip_modifiers(canonical: str) -> str:
    text = _canonicalize(canonical)
    changed = True
    while changed:
        changed = False
        for phrase in _MODIFIER_PHRASES:
            normalized_phrase = _canonicalize(phrase)
            if text.startswith(normalized_phrase + " "):
                text = text[len(normalized_phrase) + 1 :]
                changed = True
    tokens = [token for token in text.split() if token not in _MODIFIER_TOKENS]
    return " ".join(tokens) if tokens else text


def _match_keys(canonical: str) -> set[str]:
    """Raw canonical plus modifier-stripped variant(s) for one name."""
    normalized = _canonicalize(canonical)
    keys = {normalized}
    stripped = _strip_modifiers(normalized)
    if stripped:
        keys.add(stripped)
    return keys


def matches_pantry_on_hand(ingredient_canonical: str, pantry_canonicals: set[str]) -> bool:
    """True when a recipe ingredient matches an always-on-hand pantry staple.

    Both sides are compared raw and modifier-stripped; a match requires the
    full canonical name to align, so "olive oil" never matches "boiled egg".
    """
    if not pantry_canonicals:
        return False
    pantry_keys: set[str] = set()
    for name in pantry_canonicals:
        pantry_keys.update(_match_keys(name))
    return bool(_match_keys(ingredient_canonical) & pantry_keys)
