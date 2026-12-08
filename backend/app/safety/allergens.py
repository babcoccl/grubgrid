"""Deterministic FDA Top-9 allergen detection and household safety assessment.

This module is intentionally pure Python: it has no database, network, or LLM
dependencies so every rule is fast and exhaustively testable offline.
"""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, Field

TOP9_ALLERGENS = [
    "peanuts",
    "tree nuts",
    "milk",
    "eggs",
    "wheat",
    "soy",
    "fish",
    "shellfish",
    "sesame",
]

ALLERGEN_ALIASES = {
    "peanut": "peanuts",
    "peanuts": "peanuts",
    "tree nut": "tree nuts",
    "tree nuts": "tree nuts",
    "nuts": "tree nuts",
    "almonds": "tree nuts",
    "walnuts": "tree nuts",
    "pecans": "tree nuts",
    "cashews": "tree nuts",
    "pistachios": "tree nuts",
    "hazelnuts": "tree nuts",
    "pine nuts": "tree nuts",
    "milk": "milk",
    "dairy": "milk",
    "lactose": "milk",
    "casein": "milk",
    "whey": "milk",
    "egg": "eggs",
    "eggs": "eggs",
    "wheat": "wheat",
    "gluten": "wheat",
    "celiac": "wheat",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "soybeans": "soy",
    "fish": "fish",
    "finfish": "fish",
    "shellfish": "shellfish",
    "crustacean": "shellfish",
    "crustaceans": "shellfish",
    "mollusk": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "sesame": "sesame",
    "sesame seed": "sesame",
    "sesame seeds": "sesame",
}


class AllergenHit(BaseModel):
    allergen: str
    ingredient: str
    reason: str
    severity: Literal["confirmed", "warning"]


class PersonAllergenProfile(BaseModel):
    person_id: str
    person_name: str
    role: Literal["adult", "kid"] = "kid"
    allergies: list[str] = Field(default_factory=list)
    dislikes: list[str] = Field(default_factory=list)
    likes: list[str] = Field(default_factory=list)
    block_household_plan: bool = False


class PersonAllergenAlert(BaseModel):
    person_id: str
    person_name: str
    role: Literal["adult", "kid"]
    status: Literal["warning", "allergen_alert"]
    matched_allergens: list[str]
    hits: list[AllergenHit]
    block_household_plan: bool = False


class AllergenAssessment(BaseModel):
    status: Literal["safe", "warning", "blocked_allergen"]
    hits: list[AllergenHit]
    detected_top9: list[str]
    person_alerts: list[PersonAllergenAlert] = Field(default_factory=list)


@dataclass(frozen=True)
class _Rule:
    allergen: str
    term: str
    reason: str


def _normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.lower())
    chars: list[str] = []
    for char in decomposed:
        category = unicodedata.category(char)
        if category.startswith("M"):
            if ord(char) > 0x036F and ord(char) != 0x0651:
                chars.append(char)
        elif char.isalnum():
            chars.append(char)
        else:
            chars.append(" ")
    return re.sub(r"\s+", " ", "".join(chars)).strip()


def _singular_words(value: str) -> str:
    words: list[str] = []
    for word in value.split():
        singular = word
        if len(word) > 4 and word.endswith("ies"):
            singular = f"{word[:-3]}y"
        elif len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
            singular = word[:-1]
        words.append(singular)
    return " ".join(words)


def _text_variants(value: str) -> set[str]:
    normalized = _normalize(value)
    if not normalized:
        return set()
    return {normalized, _singular_words(normalized)}


def _phrase_regex(term: str, *, plural: bool = True) -> re.Pattern[str]:
    normalized = _normalize(term)
    words = r"\s+".join(re.escape(word) for word in normalized.split())
    suffix = r"(?:es|s)?" if plural else ""
    return re.compile(rf"{words}{suffix}")


def _is_word_char(char: str) -> bool:
    return char == "_" or char.isalnum() or unicodedata.category(char).startswith("M")


def _has_word_boundaries(text: str, start: int, end: int) -> bool:
    return (start == 0 or not _is_word_char(text[start - 1])) and (
        end == len(text) or not _is_word_char(text[end])
    )


def canonical_allergen(value: str) -> str:
    normalized = _normalize(value)
    singular = _singular_words(normalized)
    return ALLERGEN_ALIASES.get(normalized, ALLERGEN_ALIASES.get(singular, normalized))


def _add_rules(allergen: str, terms: list[str], reason: str) -> None:
    for term in terms:
        _RULES.append(_Rule(allergen=allergen, term=term, reason=reason))


_RULES: list[_Rule] = []
_add_rules(
    "tree nuts",
    ["pesto"],
    "pesto usually contains pine nuts or another tree nut",
)
_add_rules("milk", ["pesto"], "pesto usually contains parmesan or another milk cheese")
_add_rules(
    "wheat",
    ["soy sauce"],
    "traditional soy sauce is brewed with wheat",
)
_add_rules("soy", ["soy sauce"], "soy sauce is made from soybeans")
_add_rules("wheat", ["teriyaki"], "teriyaki sauce usually contains soy sauce brewed with wheat")
_add_rules("soy", ["teriyaki"], "teriyaki sauce usually contains soy sauce")
_add_rules("wheat", ["hoisin"], "hoisin sauce often contains wheat")
_add_rules("soy", ["hoisin"], "hoisin sauce is made with soybeans")
_add_rules("fish", ["worcestershire"], "worcestershire sauce usually contains anchovies")
_add_rules("fish", ["caesar dressing"], "caesar dressing usually contains anchovies")
_add_rules("sesame", ["hummus"], "hummus usually contains tahini (sesame)")
_add_rules("eggs", ["mayonnaise", "mayo", "aioli"], "mayonnaise-style sauces contain egg")
_add_rules(
    "peanuts",
    ["peanut butter", "peanut oil", "peanut", "groundnut", "satay", "arachis"],
    "contains peanut or a peanut-derived ingredient",
)
_add_rules(
    "tree nuts",
    [
        "mixed nuts",
        "mixed nut",
        "tree nuts",
        "tree nut",
        "almond milk",
        "almond flour",
        "cashew cream",
        "almond",
        "walnut",
        "pecan",
        "cashew",
        "pistachio",
        "hazelnut",
        "filbert",
        "macadamia",
        "brazil nut",
        "pine nut",
        "marzipan",
        "praline",
        "gianduja",
        "nutella",
    ],
    "contains a tree nut or tree-nut-derived ingredient",
)
_add_rules(
    "milk",
    [
        "half and half",
        "half-and-half",
        "sour cream",
        "ice cream",
        "monterey jack",
        "buttermilk",
        "mozzarella",
        "mascarpone",
        "provolone",
        "parmesan",
        "cheddar",
        "ricotta",
        "alfredo",
        "bechamel",
        "béchamel",
        "cheese",
        "butter",
        "cream",
        "yogurt",
        "casein",
        "whey",
        "ghee",
        "feta",
        "brie",
        "gouda",
        "queso",
        "ranch",
        "milk",
    ],
    "contains milk or a milk-derived ingredient",
)
_add_rules(
    "eggs",
    [
        "egg noodles",
        "egg noodle",
        "egg yolk",
        "egg white",
        "meringue",
        "hollandaise",
        "carbonara",
        "custard",
        "brioche",
        "eggs",
        "egg",
    ],
    "contains egg or an egg-derived ingredient",
)
_add_rules(
    "wheat",
    [
        "all purpose flour",
        "all-purpose flour",
        "bread flour",
        "white flour",
        "whole wheat",
        "flour tortilla",
        "bread crumbs",
        "breadcrumbs",
        "fettuccine",
        "spaghetti",
        "macaroni",
        "lasagna",
        "semolina",
        "couscous",
        "crackers",
        "croutons",
        "bulgur",
        "seitan",
        "panko",
        "pasta",
        "penne",
        "ramen",
        "udon",
        "farro",
        "roux",
        "bread",
        "flour",
        "wheat",
    ],
    "contains wheat or a wheat-derived ingredient",
)
_add_rules(
    "soy",
    [
        "textured vegetable protein",
        "soy milk",
        "soybean",
        "edamame",
        "tempeh",
        "tamari",
        "tofu",
        "miso",
        "tvp",
        "soya",
        "soy",
    ],
    "contains soy or a soy-derived ingredient",
)
_add_rules(
    "fish",
    [
        "fish sauce",
        "anchovies",
        "anchovy",
        "mackerel",
        "sardine",
        "haddock",
        "halibut",
        "tilapia",
        "snapper",
        "bonito",
        "salmon",
        "trout",
        "dashi",
        "tuna",
        "mahi",
        "cod",
        "fish",
    ],
    "contains fish or a fish-derived ingredient",
)
_add_rules(
    "shellfish",
    [
        "shellfish",
        "calamari",
        "crawfish",
        "crayfish",
        "scallop",
        "lobster",
        "mussel",
        "oyster",
        "shrimp",
        "prawn",
        "squid",
        "clam",
        "crab",
    ],
    "contains shellfish or a shellfish-derived ingredient",
)
_add_rules(
    "sesame",
    ["sesame oil", "sesame seed", "tahini", "halvah", "gomashio", "za'atar", "furikake", "sesame"],
    "contains sesame or a sesame-derived ingredient",
)

# Longest/most-specific phrases first; first hit wins for an allergen+ingredient pair.
_RULES.sort(key=lambda rule: len(_normalize(rule.term)), reverse=True)

_SAFE_COMPOUNDS: dict[str, list[str]] = {
    "milk": [
        "peanut butter",
        "almond butter",
        "cashew butter",
        "sunflower butter",
        "apple butter",
        "cocoa butter",
        "coconut butter",
        "coconut milk",
        "oat milk",
        "rice milk",
        "almond milk",
        "soy milk",
        "cashew milk",
        "hemp milk",
        "pea milk",
        "coconut cream",
        "cream of tartar",
        "butternut squash",
        "butter lettuce",
        "butterhead lettuce",
    ],
    "wheat": [
        "gluten free flour",
        "almond flour",
        "rice flour",
        "coconut flour",
        "corn flour",
        "oat flour",
        "chickpea flour",
        "tapioca flour",
    ],
    "tree nuts": ["butternut squash"],
    "shellfish": ["oyster mushroom"],
}

_NEGATION_CLEARS: list[tuple[str, set[str]]] = [
    ("tree nut", {"tree nuts"}),
    ("peanut", {"peanuts"}),
    ("nut", {"peanuts", "tree nuts"}),
    ("gluten", {"wheat"}),
    ("wheat", {"wheat"}),
    ("dairy", {"milk"}),
    ("milk", {"milk"}),
    ("egg", {"eggs"}),
    ("soy", {"soy"}),
    ("sesame", {"sesame"}),
    ("fish", {"fish"}),
    ("shellfish", {"shellfish"}),
]

_VEGAN_CLEARS = {"milk", "eggs", "fish", "shellfish"}

_AMBIGUOUS_TERMS = [
    "mixed nuts",
    "seasoning packet",
    "curry paste",
    "store bought",
    "store-bought",
    "seasoning",
    "marinade",
    "dressing",
    "bouillon",
    "premade",
    "breaded",
    "battered",
    "sausage",
    "tortilla",
    "noodles",
    "frozen",
    "gravy",
    "sauce",
    "broth",
    "stock",
    "deli",
    "mix",
]


def _term_spans(term: str, text: str) -> list[tuple[int, int]]:
    return [
        (match.start(), match.end())
        for match in _phrase_regex(term).finditer(text)
        if _has_word_boundaries(text, match.start(), match.end())
    ]


def _within_safe_compound(allergen: str, text: str, span: tuple[int, int]) -> bool:
    for phrase in _SAFE_COMPOUNDS.get(allergen, []):
        for compound_span in _term_spans(phrase, text):
            if span[0] >= compound_span[0] and span[1] <= compound_span[1]:
                return True
    return False


_SCOPE_STOP_WORDS = {"and", "or", "with", "without", "plus", "on", "in"}


def _allergen_rule_terms(allergen: str) -> set[str]:
    terms: set[str] = set()
    for rule in _RULES:
        if rule.allergen != allergen:
            continue
        normalized = _normalize(rule.term)
        variants = {normalized, _singular_words(normalized)}
        terms.update(variants)
        terms.update(f"{variant}s" for variant in variants)
        terms.update(f"{variant}es" for variant in variants)
    return terms


def _object_scope_end(text: str, end: int, allergen: str) -> int:
    rest = text[end:]
    leading_space = len(rest) - len(rest.lstrip())
    stripped = rest.lstrip()
    terms = _allergen_rule_terms(allergen)
    for term in terms:
        if " and " in term:
            compounded = term.replace(" ", "_")
            for variant in {term, term.replace(" ", "-")}:
                stripped = re.sub(rf"(?<!\w){re.escape(variant)}(?!\w)", compounded, stripped)
    tokens: list[re.Match[str]] = []
    previous_end = 0
    previous_word = ""
    for match in re.finditer(r"[\w\u0300-\u036f]+", stripped):
        separator = stripped[previous_end : match.start()]
        ratio_mark = separator.strip() in {":", "/"}
        compact_or_spaced = separator in {":", "/"} or (
            len(separator) > 2 and separator[0].isspace() and separator[-1].isspace()
        )
        numeric_ratio = (
            ratio_mark
            and compact_or_spaced
            and all(token.group(0).isdigit() for token in tokens)
            and previous_word.isdigit()
            and match.group(0).isdigit()
        )
        if not numeric_ratio and any(
            not char.isspace() and char not in "-'’" for char in separator
        ):
            break
        if match.group(0) in _SCOPE_STOP_WORDS or len(tokens) >= 5:
            break
        tokens.append(match)
        previous_end = match.end()
        previous_word = match.group(0)
    if not tokens:
        return end

    words = [match.group(0) for match in tokens]
    best_token_count = 0
    for end_index in range(1, len(words) + 1):
        for start_index in range(max(0, end_index - 4), end_index):
            phrase = _normalize(" ".join(words[start_index:end_index]))
            if phrase in terms or _singular_words(phrase) in terms:
                best_token_count = max(best_token_count, end_index)
    if not best_token_count:
        return end
    return end + leading_space + tokens[best_token_count - 1].end()


def _trailing_scope_start(text: str, start: int) -> int:
    prefix = text[:start].rstrip()
    if prefix.endswith("("):
        prefix = prefix[:-1].rstrip()
    if prefix.endswith((",", ";")):
        prefix = prefix[:-1].rstrip()
    boundary = max(prefix.rfind(","), prefix.rfind(";"))
    conjunctions = list(re.finditer(r"(?<!\w)(?:and|or|with|without|plus)(?!\w)|[&+/]", prefix))
    if conjunctions and conjunctions[-1].start() > boundary:
        scope_start = conjunctions[-1].end()
    elif boundary == -1:
        return 0
    else:
        scope_start = boundary + 1
    while scope_start < len(text) and text[scope_start].isspace():
        scope_start += 1
    return scope_start


def _negation_spans(text: str, allergen: str) -> list[tuple[int, int]]:
    spans: list[tuple[int, int]] = []
    for phrase, allergens in _NEGATION_CLEARS:
        if allergen not in allergens:
            continue
        words = r"\s+".join(re.escape(word) for word in phrase.split())
        prefix = rf"(?<!\w){words}(?:es|s)?(?:\s+|-)free(?!\w)"
        for match in re.finditer(prefix, text):
            spans.append((match.start(), _object_scope_end(text, match.end(), allergen)))
        freeform = rf"(?<!\w)free\s+(?:of|from)\s+{words}(?:es|s)?(?!\w)"
        for match in re.finditer(freeform, text):
            if not text[: match.start()].strip():
                spans.append((match.start(), _object_scope_end(text, match.end(), allergen)))
            else:
                spans.append((_trailing_scope_start(text, match.start()), match.end()))
    if allergen in _VEGAN_CLEARS:
        vegan = r"(?<!\w)vegan(?!\w)"
        negated = r"(?<!\w)(?:non|not)\s*[-–—]?\s*$"
        for match in re.finditer(vegan, text):
            if re.search(negated, text[: match.start()]):
                continue
            spans.append((match.start(), _object_scope_end(text, match.end(), allergen)))
    return spans


def _mask_spans(text: str, spans: list[tuple[int, int]]) -> str:
    if not spans:
        return text
    chars = list(text)
    for start, end in sorted(spans):
        for index in range(start, min(end, len(chars))):
            chars[index] = " "
    return re.sub(r"\s+", " ", "".join(chars)).strip()


def _negation_text(value: str) -> str:
    return "".join("-" if char in {"‐", "‑"} else char for char in value.lower())


def _unnegated_variants(ingredient: str, allergen: str) -> set[str]:
    text = _negation_text(ingredient)
    masked = _mask_spans(text, _negation_spans(text, allergen))
    return _text_variants(masked)


def _unique_texts(values: list[str]) -> list[str]:
    seen: set[str] = set()
    output: list[str] = []
    for value in values:
        cleaned = " ".join(str(value).split())
        key = _normalize(cleaned)
        if cleaned and key not in seen:
            seen.add(key)
            output.append(cleaned)
    return output


def _detect_confirmed_sources(texts: list[str]) -> list[dict[str, str]]:
    sources: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for ingredient in texts:
        variants_by_allergen = {
            allergen: _unnegated_variants(ingredient, allergen) for allergen in TOP9_ALLERGENS
        }
        for rule in _RULES:
            if (rule.allergen, _normalize(ingredient)) in seen:
                continue
            matched = False
            for variant in variants_by_allergen[rule.allergen]:
                for span in _term_spans(rule.term, variant):
                    if not _within_safe_compound(rule.allergen, variant, span):
                        matched = True
                        break
                if matched:
                    break
            if matched:
                seen.add((rule.allergen, _normalize(ingredient)))
                sources.append(
                    {
                        "allergen": rule.allergen,
                        "ingredient": ingredient,
                        "reason": rule.reason,
                    }
                )
    return sources


def _ambiguous_items(texts: list[str]) -> list[str]:
    ambiguous: list[str] = []
    for ingredient in texts:
        variants = _text_variants(ingredient)
        if any(_term_spans(term, variant) for term in _AMBIGUOUS_TERMS for variant in variants):
            ambiguous.append(ingredient)
    return ambiguous


def canonical_allergens_in_flag(value: str) -> list[str]:
    variants_by_allergen = {
        allergen: _unnegated_variants(value, allergen) for allergen in TOP9_ALLERGENS
    }
    found: set[str] = set()
    for alias, canonical in sorted(
        ALLERGEN_ALIASES.items(), key=lambda item: len(item[0]), reverse=True
    ):
        if canonical in TOP9_ALLERGENS and any(
            _term_spans(alias, variant) for variant in variants_by_allergen[canonical]
        ):
            found.add(canonical)
    if found:
        return [allergen for allergen in TOP9_ALLERGENS if allergen in found]
    canonical = canonical_allergen(value)
    return [canonical] if canonical in TOP9_ALLERGENS else []


def detect_meal_allergens(
    title: str,
    ingredients: list[str],
    components: list[str],
    llm_allergen_flags: list[str],
) -> dict[str, Any]:
    """Detect canonical Top-9 allergens and ambiguous packaged items in a meal."""
    texts = _unique_texts([title, *ingredients, *components])
    sources = _detect_confirmed_sources(texts)
    detected = {source["allergen"] for source in sources}
    for flag in llm_allergen_flags:
        for canonical in canonical_allergens_in_flag(str(flag)):
            if canonical not in detected:
                detected.add(canonical)
                sources.append(
                    {
                        "allergen": canonical,
                        "ingredient": "Reported allergen flags",
                        "reason": f"{flag} was reported during meal enrichment",
                    }
                )
    ordered = [allergen for allergen in TOP9_ALLERGENS if allergen in detected]
    ambiguous_texts = _unique_texts([*ingredients, *components])
    return {
        "detected_top9": ordered,
        "detected_sources": sources,
        "ambiguous_ingredients": _ambiguous_items(ambiguous_texts),
    }


def _has_arabic_vowel_marks(value: str) -> bool:
    return any(
        0x064B <= ord(char) <= 0x065F and ord(char) != 0x0651 or ord(char) == 0x0670
        for char in value
    )


def _strip_arabic_vowel_marks(value: str) -> str:
    return "".join(
        char for char in value if not (0x064B <= ord(char) <= 0x065F or ord(char) == 0x0670)
    )


def _custom_match_variants(allergy: str, ingredient: str) -> tuple[set[str], set[str]]:
    allergy_variants = _text_variants(allergy)
    ingredient_variants = _text_variants(ingredient)
    if not (_has_arabic_vowel_marks(allergy) and _has_arabic_vowel_marks(ingredient)):
        allergy_variants.update(_text_variants(_strip_arabic_vowel_marks(allergy)))
        ingredient_variants.update(_text_variants(_strip_arabic_vowel_marks(ingredient)))
    return allergy_variants, ingredient_variants


def _custom_allergen_hits(allergy: str, texts: list[str]) -> list[AllergenHit]:
    if not _text_variants(allergy):
        return []
    hits: list[AllergenHit] = []
    for ingredient in texts:
        allergy_variants, ingredient_variants = _custom_match_variants(allergy, ingredient)
        if any(
            _term_spans(allergy_variant, variant)
            for allergy_variant in allergy_variants
            for variant in ingredient_variants
        ):
            hits.append(
                AllergenHit(
                    allergen=allergy,
                    ingredient=ingredient,
                    reason=f"contains custom household allergen '{allergy}'",
                    severity="confirmed",
                )
            )
    return hits


def _warning_reason(ingredient: str, household_allergies: list[str]) -> str:
    normalized = _normalize(ingredient)
    allergies = set(household_allergies)
    if "tortilla" in normalized and "wheat" in allergies:
        return "tortillas may be corn or flour — verify the label for wheat"
    if (
        re.search(r"(?<![a-z0-9])noodles?(?![a-z0-9])", normalized)
        and {"wheat", "eggs"} & allergies
    ):
        return "noodles may be rice, wheat, or egg noodles — verify the label"
    return "packaged or composite item — verify the label for hidden allergens"


def _has_independent_packaged_term(ingredient: str) -> bool:
    variants = _text_variants(ingredient)
    return any(
        term not in {"tortilla", "noodles"} and _term_spans(term, variant)
        for term in _AMBIGUOUS_TERMS
        for variant in variants
    )


def _ambiguous_relevant(ingredient: str, household_allergies: list[str]) -> bool:
    normalized = _normalize(ingredient)
    allergies = set(household_allergies)
    shape_specific = "tortilla" in normalized or re.search(
        r"(?<![a-z0-9])noodles?(?![a-z0-9])", normalized
    )
    if not shape_specific or _has_independent_packaged_term(ingredient):
        return True
    if "tortilla" in normalized:
        return "wheat" in allergies
    return bool({"wheat", "eggs"} & allergies)


def _evaluate_person(
    person: PersonAllergenProfile,
    metadata: dict[str, Any],
    texts: list[str],
    ingredients: list[str],
) -> PersonAllergenAlert | None:
    """Run the deterministic engine against one person's allergy list."""
    canonical_allergies = list(
        dict.fromkeys(canonical_allergen(item) for item in person.allergies if str(item).strip())
    )
    if not canonical_allergies:
        return None
    person_hits: list[AllergenHit] = []
    for allergy in canonical_allergies:
        if allergy in TOP9_ALLERGENS:
            for source in metadata["detected_sources"]:
                if source["allergen"] == allergy:
                    person_hits.append(
                        AllergenHit(
                            allergen=allergy,
                            ingredient=str(source["ingredient"]),
                            reason=str(source["reason"]),
                            severity="confirmed",
                        )
                    )
        else:
            person_hits.extend(_custom_allergen_hits(allergy, texts))
    confirmed = [hit for hit in person_hits if hit.severity == "confirmed"]
    if confirmed:
        return PersonAllergenAlert(
            person_id=person.person_id,
            person_name=person.person_name,
            role=person.role,
            status="allergen_alert",
            matched_allergens=sorted({hit.allergen for hit in confirmed}),
            hits=person_hits,
            block_household_plan=person.block_household_plan,
        )
    warnings: list[AllergenHit] = []
    if not ingredients:
        warnings.append(
            AllergenHit(
                allergen="unknown",
                ingredient="No ingredient list yet",
                reason="No ingredient list yet — verify ingredients against household allergies",
                severity="warning",
            )
        )
    else:
        for ingredient in metadata["ambiguous_ingredients"]:
            ingredient_text = str(ingredient)
            if not _ambiguous_relevant(ingredient_text, canonical_allergies):
                continue
            warnings.append(
                AllergenHit(
                    allergen="ambiguous",
                    ingredient=ingredient_text,
                    reason=_warning_reason(ingredient_text, canonical_allergies),
                    severity="warning",
                )
            )
    if warnings:
        return PersonAllergenAlert(
            person_id=person.person_id,
            person_name=person.person_name,
            role=person.role,
            status="warning",
            matched_allergens=canonical_allergies,
            hits=warnings,
            block_household_plan=person.block_household_plan,
        )
    return None


def assess_meal_safety(
    *,
    title: str,
    ingredients: list[str],
    components: list[str],
    llm_allergen_flags: list[str],
    household_allergies: list[str],
    people: Sequence[PersonAllergenProfile] = (),
) -> AllergenAssessment:
    """Assess a meal against current household allergies using deterministic rules.

    Two-tier enforcement: household-level allergies (and people with
    ``block_household_plan=True``) hard-block meals, while people with
    ``block_household_plan=False`` only emit bold per-person alerts without
    blocking the household from planning the meal.
    """
    metadata = detect_meal_allergens(title, ingredients, components, llm_allergen_flags)
    detected_top9 = [str(item) for item in metadata["detected_top9"]]

    blocking_allergies: list[str] = [str(item) for item in household_allergies]
    for person in people:
        if person.block_household_plan:
            blocking_allergies.extend(str(item) for item in person.allergies)
    canonical_allergies = list(
        dict.fromkeys(canonical_allergen(item) for item in blocking_allergies if str(item).strip())
    )

    person_alerts: list[PersonAllergenAlert] = []
    if people:
        person_texts = _unique_texts(
            [title, *ingredients, *components, *[str(flag) for flag in llm_allergen_flags]]
        )
        for person in people:
            if not person.allergies:
                continue
            alert = _evaluate_person(person, metadata, person_texts, ingredients)
            if alert is not None:
                person_alerts.append(alert)

    def _result(
        status: Literal["safe", "warning", "blocked_allergen"], hits: list[AllergenHit]
    ) -> AllergenAssessment:
        return AllergenAssessment(
            status=status, hits=hits, detected_top9=detected_top9, person_alerts=person_alerts
        )

    if not canonical_allergies:
        return _result("safe", [])

    texts = _unique_texts(
        [title, *ingredients, *components, *[str(flag) for flag in llm_allergen_flags]]
    )
    confirmed: list[AllergenHit] = []
    for allergy in canonical_allergies:
        if allergy in TOP9_ALLERGENS:
            for source in metadata["detected_sources"]:
                if source["allergen"] == allergy:
                    confirmed.append(
                        AllergenHit(
                            allergen=allergy,
                            ingredient=str(source["ingredient"]),
                            reason=str(source["reason"]),
                            severity="confirmed",
                        )
                    )
        else:
            confirmed.extend(_custom_allergen_hits(allergy, texts))

    if confirmed:
        return _result("blocked_allergen", confirmed)

    warnings: list[AllergenHit] = []
    if not ingredients:
        warnings.append(
            AllergenHit(
                allergen="unknown",
                ingredient="No ingredient list yet",
                reason="No ingredient list yet — verify ingredients against household allergies",
                severity="warning",
            )
        )
    else:
        for ingredient in metadata["ambiguous_ingredients"]:
            ingredient_text = str(ingredient)
            if not _ambiguous_relevant(ingredient_text, canonical_allergies):
                continue
            warnings.append(
                AllergenHit(
                    allergen="ambiguous",
                    ingredient=ingredient_text,
                    reason=_warning_reason(ingredient_text, canonical_allergies),
                    severity="warning",
                )
            )
    if warnings:
        return _result("warning", warnings)
    return _result("safe", [])
