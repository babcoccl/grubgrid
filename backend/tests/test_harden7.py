import uuid

from app.meals.enrichment import (
    MealEnrichmentResult,
    _enrichment_user_prompt,
    _normalize_enrichment_result,
)
from app.shopping.aggregator import (
    IngredientInput,
    aggregate_items,
    extract_embedded_quantity,
    grocery_merge_key,
)


def test_extract_embedded_quantity_forms_and_protections() -> None:
    assert extract_embedded_quantity("1 large Yellow onion") == ("Yellow onion", 1.0, "count")
    assert extract_embedded_quantity("1-2 tbsp olive oil") == ("olive oil", 2.0, "tbsp")
    assert extract_embedded_quantity("1 to 2 tbsp olive oil") == ("olive oil", 2.0, "tbsp")
    assert extract_embedded_quantity("1/2 cup sour cream") == ("sour cream", 0.5, "cup")
    assert extract_embedded_quantity("1 1/2 cups rice") == ("rice", 1.5, "cup")
    assert extract_embedded_quantity("½ cup sour cream") == ("sour cream", 0.5, "cup")
    assert extract_embedded_quantity("1 (14.5 oz) can diced tomatoes") == (
        "diced tomatoes",
        14.5,
        "oz",
    )
    assert extract_embedded_quantity("2 (15 oz) cans black beans") == ("black beans", 30.0, "oz")
    assert extract_embedded_quantity("2 (15 oz) cans black beans", 2.0, None) == (
        "black beans",
        2.0,
        "can",
    )
    assert extract_embedded_quantity("2 (15 oz) cans black beans", None, "can") == (
        "black beans",
        2.0,
        "can",
    )
    assert extract_embedded_quantity("2 lbs of ground beef") == ("ground beef", 2.0, "lb")
    assert extract_embedded_quantity("2 lbs. ground beef") == ("ground beef", 2.0, "lb")
    assert extract_embedded_quantity("500 g bread flour") == ("bread flour", 500.0, "g")
    assert extract_embedded_quantity("750 ml milk") == ("milk", 750.0, "ml")
    assert extract_embedded_quantity("2 bell peppers") == ("bell peppers", 2.0, "count")
    assert extract_embedded_quantity("1 large Yellow onion", 1.0, None) == (
        "Yellow onion",
        1.0,
        "count",
    )

    for protected in ("2% milk", "2 % milk", "80/20 ground beef", "half and half"):
        assert extract_embedded_quantity(protected) == (protected, None, None)


def test_zero_denominator_fractions_are_left_unquantified() -> None:
    assert extract_embedded_quantity("1/0 cup flour") == ("1/0 cup flour", None, None)
    assert extract_embedded_quantity("1 1/0 cups flour") == ("1 1/0 cups flour", None, None)


def test_grocery_merge_key_embedded_quantities_and_varieties() -> None:
    assert (
        grocery_merge_key("Yellow onions") == grocery_merge_key("1 large Yellow onion") == "onion"
    )
    assert grocery_merge_key("3 cloves garlic") == grocery_merge_key("Garlic") == "garlic"
    assert (
        grocery_merge_key("2 lbs boneless skinless chicken breasts")
        == grocery_merge_key("Chicken breast")
        == "chicken breast"
    )
    assert grocery_merge_key("red onion") != grocery_merge_key("yellow onion")
    assert grocery_merge_key("finely diced yellow onion") == grocery_merge_key("onion")
    assert grocery_merge_key("green onion") != grocery_merge_key("onion")
    assert grocery_merge_key("sweet potato") != grocery_merge_key("potato")
    assert grocery_merge_key("500 g bread flour") == grocery_merge_key("bread flour")
    assert grocery_merge_key("2% milk") != grocery_merge_key("almond milk")


def test_embedded_yellow_onions_merge_into_one_quantified_row() -> None:
    items = aggregate_items(
        [
            IngredientInput(
                "yellow onions", "Yellow onions", 2.0, "count", "produce", "meal", uuid.uuid4()
            ),
            IngredientInput(
                "1 large yellow onion",
                "1 large Yellow onion",
                None,
                None,
                "produce",
                "meal",
                uuid.uuid4(),
            ),
        ]
    )
    assert len(items) == 1
    assert items[0].display_name == "Yellow onion"
    assert items[0].quantity == 3.0
    assert items[0].unit == "count"
    assert items[0].quantity_display == "3 count"


def test_embedded_garlic_cloves_merge_and_convert() -> None:
    items = aggregate_items(
        [
            IngredientInput(
                "3 cloves garlic", "3 cloves garlic", None, None, "produce", "meal", uuid.uuid4()
            ),
            IngredientInput("garlic", "Garlic", 2.0, "clove", "produce", "meal", uuid.uuid4()),
        ]
    )
    assert len(items) == 1
    assert items[0].quantity_display == "5 clove"


def test_unit_unification_weight_volume_and_count() -> None:
    beef = aggregate_items(
        [
            IngredientInput("beef", "Ground beef", 1.0, "lb", "meat", "meal", uuid.uuid4()),
            IngredientInput("beef", "Ground beef", 8.0, "oz", "meat", "meal", uuid.uuid4()),
        ]
    )[0]
    assert beef.quantity_display == "1.5 lb"

    rounded_beef = aggregate_items(
        [
            IngredientInput("beef", "Ground beef", 1.0, "lb", "meat", "meal", uuid.uuid4()),
            IngredientInput("beef", "Ground beef", 1.0, "oz", "meat", "meal", uuid.uuid4()),
        ]
    )[0]
    assert rounded_beef.quantity_display == "1.06 lb"

    oil = aggregate_items(
        [
            IngredientInput("oil", "Olive oil", 3.0, "tsp", "pantry", "meal", uuid.uuid4()),
            IngredientInput("oil", "Olive oil", 1.0, "tbsp", "pantry", "meal", uuid.uuid4()),
        ]
    )[0]
    assert oil.quantity_display == "2 tbsp"

    onions = aggregate_items(
        [
            IngredientInput("onion", "Yellow onion", 2.0, None, "produce", "meal", uuid.uuid4()),
            IngredientInput("onion", "Yellow onion", 1.0, "count", "produce", "meal", uuid.uuid4()),
        ]
    )[0]
    assert onions.quantity_display == "3 count"


def test_unquantified_fallbacks_are_honest() -> None:
    pantry = aggregate_items(
        [IngredientInput("salt", "Salt", None, None, "pantry", "meal", uuid.uuid4())]
    )[0]
    assert pantry.quantity_display == "as needed"

    meal_id = uuid.uuid4()
    grocery = aggregate_items(
        [IngredientInput("broccoli", "Broccoli", None, None, "produce", "meal", meal_id)]
    )[0]
    assert grocery.quantity_display == "for 1 meal"

    two_meals = aggregate_items(
        [
            IngredientInput("broccoli", "Broccoli", None, None, "produce", "meal", meal_id),
            IngredientInput("broccoli", "Broccoli", None, None, "produce", "meal", uuid.uuid4()),
        ]
    )[0]
    assert two_meals.quantity_display == "for 2 meals"


def test_enrichment_normalization_rescues_embedded_quantity() -> None:
    result = MealEnrichmentResult(
        title="Tacos",
        components=[
            {
                "role": "main",
                "name": "Tacos",
                "instructions": (
                    "1. Brown the beef in a skillet. 2. Warm tortillas. 3. Serve with toppings."
                ),
            }
        ],
        ingredients=[
            {
                "display_name": "1 large Yellow onion",
                "quantity": None,
                "unit": None,
                "category": "produce",
            }
        ],
    )
    normalized = _normalize_enrichment_result(result)
    ingredient = normalized.ingredients[0]
    assert ingredient.display_name == "Yellow onion"
    assert ingredient.quantity == 1.0
    assert ingredient.unit == "count"


def test_enrichment_prompt_requires_clean_names_and_quantities() -> None:
    prompt = _enrichment_user_prompt("Beef tacos", None)
    assert "put ONLY the clean grocery item name in `display_name`" in prompt
    assert "never put quantities, units, or sizes like '1 large'" in prompt
    assert (
        "Always include a realistic approximate numeric `quantity` and canonical `unit`" in prompt
    )
    ingredient_schema = MealEnrichmentResult.model_json_schema()["$defs"]["EnrichedIngredient"]
    assert {"quantity", "unit"}.issubset(ingredient_schema["required"])
