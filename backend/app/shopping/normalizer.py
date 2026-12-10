"""Pantry on-hand matching for shopping list auto-check.

Matches recipe ingredient canonical names against a household's active
``always_on_hand`` pantry staples, normalizing common cooking modifiers
("extra virgin olive oil" -> "olive oil", "kosher salt" -> "salt") without
blind substring matching ("oil" must never match "boiled egg").

Match rule: a hit requires the *raw* canonical of one side to align with a
raw or modifier-stripped key of the other. Comparing two stripped forms
against each other is deliberately rejected, so distinct varieties that share
a stripped base ("dark chocolate chips" vs. "white chocolate chips" both
strip to "chocolate chips") never false-match.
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


def _aliases(canonical: str) -> list[str]:
    """Raw canonical plus slash-separated alternatives ("crackers / pretzels"
    covers recipes calling for either "crackers" or "pretzels")."""
    normalized = _canonicalize(canonical)
    aliases = [normalized]
    pieces = [piece.strip() for piece in normalized.split("/") if piece.strip()]
    for piece in pieces:
        if piece not in aliases:
            aliases.append(piece)
    # Compressed slash names like "vegetable / canola oil" imply "vegetable oil":
    # reattach a single-word first part to the trailing noun of a multi-word part.
    if len(pieces) > 1:
        singles = [piece for piece in pieces if " " not in piece]
        multiples = [piece for piece in pieces if " " in piece]
        for single in singles:
            for multi in multiples:
                trailing = multi.split()[-1]
                if trailing != single:
                    reattached = f"{single} {trailing}"
                    if reattached not in aliases:
                        aliases.append(reattached)
    return aliases


def _keys_and_raws(canonical: str) -> tuple[set[str], set[str]]:
    """(all match keys, raw canonical forms) for one name.

    Keys include modifier-stripped variants; raws are only the exact
    canonical alias forms.
    """
    raws: set[str] = set()
    keys: set[str] = set()
    for alias in _aliases(canonical):
        raws.add(alias)
        keys.add(alias)
        stripped = _strip_modifiers(alias)
        if stripped:
            keys.add(stripped)
    return keys, raws


def matches_pantry_on_hand(ingredient_canonical: str, pantry_canonicals: set[str]) -> bool:
    """True when a recipe ingredient matches an always-on-hand pantry staple.

    A match requires the raw canonical of one side to align with a key of the
    other, so "olive oil" never matches "boiled egg" and distinct varieties
    sharing a stripped base never match each other.
    """
    if not pantry_canonicals:
        return False
    pantry_keys: set[str] = set()
    pantry_raws: set[str] = set()
    for name in pantry_canonicals:
        keys, raws = _keys_and_raws(name)
        pantry_keys.update(keys)
        pantry_raws.update(raws)
    ingredient_keys, ingredient_raws = _keys_and_raws(ingredient_canonical)
    return bool((ingredient_keys & pantry_raws) or (ingredient_raws & pantry_keys))
