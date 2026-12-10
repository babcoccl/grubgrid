import re
from collections.abc import Iterable

_AHEAD_OF_TIME_CUES = re.compile(
    r"\b(?:night before|day before|morning|overnight|hours ahead|earlier in the day|"
    r"ahead of time|in advance|slow cooker|crock-pot|crockpot|thaw|defrost|marinate|brine)\b",
    re.IGNORECASE,
)
_ACTIVE_COOKING_PATTERNS = [
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"\bpreheat\b",
        r"\bheat\s+(?:a\s+|the\s+)?(?:large\s+|medium\s+|heavy\s+)?(?:skillet|pan|pot|oil|oven|grill)\b",
        r"\bbring\b.*\bto\s+(?:a\s+)?boil\b",
        r"\bpat\b.*\bdry\b",
        r"\bline\s+(?:a\s+|the\s+)?(?:large\s+|rimmed\s+)?baking sheet\b",
        r"\bgrease\s+(?:a\s+|the\s+)?pan\b",
        r"\bcook\s+(?:pasta|rice|noodles)\s+according to\b",
        r"\bseason\b.*\bright before\b",
    )
]


def is_active_cooking_text(value: str | None) -> bool:
    if not value or not value.strip():
        return False
    text = " ".join(value.split())
    if _AHEAD_OF_TIME_CUES.search(text):
        return False
    return any(pattern.search(text) for pattern in _ACTIVE_COOKING_PATTERNS)


_ESSENTIAL_AHEAD_METHOD_CUES = re.compile(
    r"\b(?:slow cooker|crock-pot|crockpot|marinate|brine|thaw|defrost|overnight|night before)\b",
    re.IGNORECASE,
)


def sanitize_pre_prep_notes(
    value: str | None,
    *,
    total_minutes: int | None = None,
    cooking_methods: Iterable[str] | None = None,
) -> str | None:
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    sentences = [
        sentence.strip()
        for line in text.splitlines()
        for sentence in re.split(r"(?<=[.!?])\s+", line.strip())
    ]
    kept = [sentence for sentence in sentences if sentence and not is_active_cooking_text(sentence)]
    note = " ".join(kept) or None
    if note is None or total_minutes is None or total_minutes >= 30:
        return note
    methods = {str(item).strip().lower().replace(" ", "_") for item in cooking_methods or []}
    if "slow_cooker" in methods or _ESSENTIAL_AHEAD_METHOD_CUES.search(note):
        return note
    return None
