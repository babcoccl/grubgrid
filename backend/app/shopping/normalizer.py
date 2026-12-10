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
    has_later_multiword = [
        any(" " in other for other in pieces[index + 1 :]) for index in range(len(pieces))
    ]
    for index, piece in enumerate(pieces):
        # "vegetable / canola oil" compresses "vegetable oil": the leading single
        # word is a modifier of the shared trailing noun, never a standalone item
        # (otherwise an unrelated "vegetable / chicken broth" would false-match).
        compressed_modifier = " " not in piece and has_later_multiword[index]
        if not compressed_modifier and piece not in aliases:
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


_ANTONYM_PAIRS = (("salted", "unsalted"),)


def _variety_conflict(a: str, b: str) -> bool:
    """True when the two canonicals carry opposing variety tokens (one says
    "salted", the other "unsalted"). A generic ingredient ("butter") never
    conflicts with a specific pantry variety ("salted butter"), and matching
    varieties never conflict."""
    tokens_a = set(_canonicalize(a).split())
    tokens_b = set(_canonicalize(b).split())
    for first, second in _ANTONYM_PAIRS:
        if (first in tokens_a and second in tokens_b) or (second in tokens_a and first in tokens_b):
            return True
    return False


def matches_pantry_on_hand(ingredient_canonical: str, pantry_canonicals: set[str]) -> bool:
    """True when a recipe ingredient matches an always-on-hand pantry staple.

    Either side's keys may intersect: a recipe modifier variant matches its
    base pantry staple ("kosher salt" -> "salt", "unbleached all-purpose
    flour" -> "all-purpose flour"), but full canonicals must align after
    stripping, so "oil" never matches "boiled egg" and variety-significant
    tokens (white/dark/light) are never stripped, keeping "dark chocolate
    chips" distinct from "white chocolate chips".
    """
    if not pantry_canonicals:
        return False
    ingredient_keys, _ingredient_raws = _keys_and_raws(ingredient_canonical)
    for name in pantry_canonicals:
        # Variety conflicts are judged per slash alternative, not the whole
        # label: "salted / unsalted butter" stocks both varieties, so neither
        # a "salted butter" nor an "unsalted butter" recipe line conflicts.
        for alias in _aliases(name):
            keys = {alias}
            stripped = _strip_modifiers(alias)
            if stripped:
                keys.add(stripped)
            if ingredient_keys & keys and not _variety_conflict(ingredient_canonical, alias):
                return True
    return False
