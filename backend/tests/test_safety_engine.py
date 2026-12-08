import asyncio
import os
import sys
from pathlib import Path

from sqlalchemy import make_url, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import get_settings
from app.safety.allergens import assess_meal_safety, detect_meal_allergens

BACKEND_DIR = Path(__file__).resolve().parents[1]


def detected_allergens(*ingredients: str) -> set[str]:
    metadata = detect_meal_allergens("", list(ingredients), [], [])
    return {source["allergen"] for source in metadata["detected_sources"]}


def assess(
    ingredient: str,
    allergies: list[str],
    *,
    title: str = "Dinner",
    ingredients: list[str] | None = None,
):
    return assess_meal_safety(
        title=title,
        ingredients=[ingredient] if ingredients is None else ingredients,
        components=[],
        llm_allergen_flags=[],
        household_allergies=allergies,
    )


def test_hidden_sources_map_to_canonical_top9_allergens() -> None:
    assert detected_allergens("soy sauce") == {"wheat", "soy"}
    assert detected_allergens("basil pesto") == {"tree nuts", "milk"}
    assert detected_allergens("worcestershire sauce") == {"fish"}
    assert detected_allergens("caesar dressing") == {"fish"}
    assert detected_allergens("hummus") == {"sesame"}
    assert detected_allergens("tahini") == {"sesame"}
    assert detected_allergens("mayonnaise") == {"eggs"}


def test_false_positive_compound_ingredient_guards() -> None:
    assert detected_allergens("butternut squash") == set()
    assert detected_allergens("peanut butter") == {"peanuts"}
    assert detected_allergens("almond milk") == {"tree nuts"}
    assert detected_allergens("oat milk") == set()
    assert detected_allergens("coconut cream") == set()
    assert detected_allergens("rice flour") == set()
    assert detected_allergens("almond flour") == {"tree nuts"}
    assert detected_allergens("mixed nuts") == {"tree nuts"}


def test_food_name_compounds_do_not_false_trigger_allergens() -> None:
    assert detected_allergens("oyster mushrooms") == set()
    assert detected_allergens("butter lettuce") == set()
    assert detected_allergens("rice flours") == set()
    assert detected_allergens("peanut butters") == {"peanuts"}


def test_allergen_scoped_negations_clear_only_the_matching_allergen() -> None:
    assert detected_allergens("gluten-free soy sauce") == {"soy"}
    assert detected_allergens("dairy-free cheese") == set()
    assert detected_allergens("peanut-free sunflower butter") == set()
    assert detected_allergens("vegan mayonnaise") == set()
    assert detected_allergens("free of peanuts pad thai") == set()
    assert detected_allergens("peanut-free pad thai") == set()


def test_free_claims_do_not_hide_explicit_allergens_elsewhere_in_text() -> None:
    assert detected_allergens("Chicken with peanut-free sauce and crushed peanuts") == {"peanuts"}
    assert detected_allergens("gluten-free soy sauce and bread") == {"wheat", "soy"}
    assert detected_allergens("gluten-free soy sauce") == {"soy"}
    assert detected_allergens("non-vegan mayonnaise") == {"eggs"}
    assert detected_allergens("vegan mayonnaise") == set()


def test_free_claims_cover_multiword_food_objects() -> None:
    assert detected_allergens("dairy-free cream cheese") == set()
    assert detected_allergens("gluten-free brown rice pasta") == set()
    assert detected_allergens("gluten-free soy sauce and bread") == {"wheat", "soy"}


def test_parenthesized_free_from_claim_scopes_to_preceding_food() -> None:
    assert detected_allergens("soy sauce (free from gluten)") == {"soy"}
    assert detected_allergens("soy sauce, free from gluten") == {"soy"}
    assert detected_allergens("bread, soy sauce free from gluten") == {"wheat", "soy"}
    assert detected_allergens("bread, soy sauce (free from gluten)") == {"wheat", "soy"}
    assert detected_allergens("gluten-free soy sauce, bread") == {"wheat", "soy"}


def test_free_claims_do_not_cross_coordinated_ingredients() -> None:
    assert detected_allergens("Dairy-free pancakes & butter") == {"milk"}
    assert detected_allergens("Dairy-free pancakes + butter") == {"milk"}
    assert detected_allergens("bread and soy sauce (free from gluten)") == {"wheat", "soy"}


def test_unicode_hyphens_do_not_reverse_free_or_vegan_claims() -> None:
    assert detected_allergens("non‑vegan mayonnaise") == {"eggs"}
    assert detected_allergens("non–vegan mayonnaise") == {"eggs"}
    assert detected_allergens("gluten‑free soy sauce") == {"soy"}


def test_em_dash_free_range_is_not_an_allergen_free_claim() -> None:
    assert detected_allergens("Eggs—free-range, large") == {"eggs"}


def test_numeric_ratios_do_not_end_allergen_free_object_scope() -> None:
    assert detected_allergens("gluten-free 1:1 baking flour") == set()
    assert detected_allergens("gluten-free 2 1/2 cups flour") == set()
    assert detected_allergens("gluten-free 1 : 1 baking flour") == set()
    assert detected_allergens("Vegan mayo for 2: 1 egg") == {"eggs"}
    assert detected_allergens("Vegan mayo for 2 : 1 egg") == {"eggs"}


def test_word_endings_do_not_invalidate_vegan_claims() -> None:
    assert detected_allergens("Mushrooms in Pinot—vegan butter") == set()


def test_hyphenated_compounds_do_not_end_free_claim_scope() -> None:
    assert detected_allergens("dairy-free half-and-half") == set()
    assert detected_allergens("dairy-free half and half") == set()
    assert detected_allergens("Dairy-free pancakes-and-butter") == {"milk"}


def test_plural_allergen_names_stay_inside_free_claim_scope() -> None:
    assert detected_allergens("egg-free aiolis") == set()


def test_decomposed_accents_do_not_break_free_claim_scope() -> None:
    assert detected_allergens("vegan béchamel") == set()


def test_combined_llm_allergen_flags_map_each_top9_allergen() -> None:
    metadata = detect_meal_allergens("Dinner", ["rice"], [], ["milk and eggs"])
    assert metadata["detected_top9"] == ["milk", "eggs"]
    assert {source["allergen"] for source in metadata["detected_sources"]} == {"milk", "eggs"}


def test_negative_llm_allergen_flags_are_not_confirmed_sources() -> None:
    metadata = detect_meal_allergens("Dinner", ["rice"], [], ["dairy-free"])
    assert metadata["detected_top9"] == []
    assert metadata["detected_sources"] == []


def test_custom_allergen_blocks_with_singular_plural_matching() -> None:
    result = assess_meal_safety(
        title="Fresh strawberry salad",
        ingredients=["sliced strawberries"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["strawberries"],
    )
    assert result.status == "blocked_allergen"
    assert result.hits[0].allergen == "strawberries"
    assert "custom household allergen" in result.hits[0].reason


def test_non_latin_custom_allergen_matches_exact_ingredient_text() -> None:
    result = assess_meal_safety(
        title="Dinner",
        ingredients=["そば"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["そば"],
    )
    assert result.status == "blocked_allergen"
    assert result.hits[0].ingredient == "そば"


def test_non_latin_combining_marks_distinguish_custom_allergens() -> None:
    oil = assess_meal_safety(
        title="Dinner",
        ingredients=["तेल"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["तिल"],
    )
    assert oil.status == "safe"

    sesame = assess_meal_safety(
        title="Dinner",
        ingredients=["तिल"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["तिल"],
    )
    assert sesame.status == "blocked_allergen"


def test_arabic_optional_marks_do_not_hide_custom_allergens() -> None:
    result = assess_meal_safety(
        title="Dinner",
        ingredients=["سمّاق"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["سماق"],
    )
    assert result.status == "blocked_allergen"


def test_arabic_vowel_marks_are_optional_when_one_spelling_omits_them() -> None:
    for allergy, ingredient in (("سَمَك", "سمك"), ("سمك", "سَمَك")):
        result = assess_meal_safety(
            title="Dinner",
            ingredients=[ingredient],
            components=[],
            llm_allergen_flags=[],
            household_allergies=[allergy],
        )
        assert result.status == "blocked_allergen"


def test_arabic_vowel_marks_still_distinguish_custom_allergens() -> None:
    thickness = assess_meal_safety(
        title="Dinner",
        ingredients=["سُمْك"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["سَمَك"],
    )
    assert thickness.status == "safe"

    fish = assess_meal_safety(
        title="Dinner",
        ingredients=["سَمَك"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["سَمَك"],
    )
    assert fish.status == "blocked_allergen"


def test_non_latin_custom_allergen_does_not_match_inside_longer_words() -> None:
    cabbage = assess_meal_safety(
        title="Dinner",
        ingredients=["양배추"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["배"],
    )
    assert cabbage.status == "safe"

    pear = assess_meal_safety(
        title="Dinner",
        ingredients=["배"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["배"],
    )
    assert pear.status == "blocked_allergen"


def test_packaged_items_warn_only_when_household_has_allergies() -> None:
    result = assess("taco seasoning", ["wheat"])
    assert result.status == "warning"
    assert "verify the label" in result.hits[0].reason

    no_allergies = assess("taco seasoning", [])
    assert no_allergies.status == "safe"
    assert no_allergies.hits == []

    unrelated = assess("corn tortilla", ["milk"])
    assert unrelated.status == "safe"

    wheat = assess("corn tortilla", ["wheat"])
    assert wheat.status == "warning"
    assert "corn or flour" in wheat.hits[0].reason


def test_store_bought_noodles_keep_packaged_warning_for_unrelated_allergies() -> None:
    result = assess("store-bought rice noodles", ["soy"])
    assert result.status == "warning"
    assert result.hits[0].ingredient == "store-bought rice noodles"


def test_zero_ingredients_warns_when_allergies_are_configured() -> None:
    result = assess_meal_safety(
        title="Beef tacos",
        ingredients=[],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["milk"],
    )
    assert result.status == "warning"
    assert "No ingredient list yet" in result.hits[0].reason


def test_confirmed_conflict_dominates_ambiguous_warning() -> None:
    result = assess("soy sauce", ["wheat"])
    assert result.status == "blocked_allergen"
    assert {hit.allergen for hit in result.hits} == {"wheat"}


def test_allergy_aliases_normalize_to_top9_and_detected_top9_is_informational() -> None:
    result = assess("cheddar cheese", ["dairy"])
    assert result.status == "blocked_allergen"
    assert result.detected_top9 == ["milk"]

    no_allergies = assess("cheddar cheese", [])
    assert no_allergies.status == "safe"
    assert no_allergies.detected_top9 == ["milk"]
    assert no_allergies.hits == []

    unrelated = assess("corn tortilla", ["milk"])
    assert unrelated.status == "safe"

    wheat = assess("corn tortilla", ["wheat"])
    assert wheat.status == "warning"
    assert "corn or flour" in wheat.hits[0].reason


def test_ambiguous_title_text_does_not_override_a_clear_ingredient_list() -> None:
    result = assess("rice", ["wheat"], title="Saucy taco night")
    assert result.status == "safe"


def test_custom_allergen_reports_each_matching_ingredient() -> None:
    result = assess_meal_safety(
        title="Dinner",
        ingredients=["sliced strawberries", "strawberry jam"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=["strawberries"],
    )
    assert result.status == "blocked_allergen"
    assert [hit.ingredient for hit in result.hits] == ["sliced strawberries", "strawberry jam"]


def test_store_bought_component_marker_warns_for_packaged_food() -> None:
    result = assess_meal_safety(
        title="Rice bowls",
        ingredients=["chicken"],
        components=["frozen rice store-bought"],
        llm_allergen_flags=[],
        household_allergies=["wheat"],
    )
    assert result.status == "warning"
    assert result.hits[0].ingredient == "frozen rice store-bought"


async def test_alembic_0010_upgrade_downgrade_upgrade_cycle() -> None:
    settings_url = make_url(get_settings().database_url)
    database = "suppergrid_alembic_migration_test"
    migration_url = settings_url.set(database=database).render_as_string(hide_password=False)
    admin = create_async_engine(settings_url, isolation_level="AUTOCOMMIT")
    try:
        async with admin.connect() as conn:
            await conn.execute(text(f'DROP DATABASE IF EXISTS "{database}"'))
            await conn.execute(text(f'CREATE DATABASE "{database}"'))
    finally:
        await admin.dispose()

    env = os.environ.copy()
    env["DATABASE_URL"] = migration_url
    backend_dir = BACKEND_DIR
    try:
        for args in (("upgrade", "head"), ("downgrade", "-1"), ("upgrade", "head")):
            process = await asyncio.create_subprocess_exec(
                sys.executable,
                "-m",
                "alembic",
                *args,
                cwd=backend_dir,
                env=env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await process.communicate()
            assert process.returncode == 0, (
                f"alembic {' '.join(args)} failed\n{stdout.decode()}\n{stderr.decode()}"
            )
    finally:
        admin = create_async_engine(settings_url, isolation_level="AUTOCOMMIT")
        try:
            async with admin.connect() as conn:
                await conn.execute(text(f'DROP DATABASE IF EXISTS "{database}"'))
        finally:
            await admin.dispose()
