from typing import Literal

from app.staples.schemas import StaplePresetOut


def _p(
    display_name: str,
    quantity: float,
    unit: str,
    category: str,
    group: str,
    cadence: str,
    stock_mode: Literal["buy_regularly", "always_on_hand"] = "buy_regularly",
) -> StaplePresetOut:
    return StaplePresetOut(
        display_name=display_name,
        default_quantity=quantity,
        default_unit=unit,
        category=category,
        staple_group=group,
        cadence=cadence,
        stock_mode=stock_mode,
    )


def _pantry(
    display_name: str,
    quantity: float,
    unit: str,
    category: str,
    group: str,
) -> StaplePresetOut:
    return _p(
        display_name,
        quantity,
        unit,
        category,
        group,
        "as_needed",
        stock_mode="always_on_hand",
    )


STARTER_PACK: list[StaplePresetOut] = [
    # ---- buy_regularly: school_lunch ----
    _p("Sandwich bread", 1, "loaf", "bakery", "school_lunch", "weekly"),
    _p("Peanut butter", 1, "jar", "pantry", "school_lunch", "biweekly"),
    _p("Jelly / jam", 1, "jar", "pantry", "school_lunch", "biweekly"),
    _p("Cheese sticks", 1, "pack", "dairy", "school_lunch", "weekly"),
    _p("Cucumbers", 2, "count", "produce", "school_lunch", "weekly"),
    _p("Apples", 1, "bag", "produce", "school_lunch", "weekly"),
    _p("Baby carrots", 1, "bag", "produce", "school_lunch", "weekly"),
    _p("Crackers / pretzels", 1, "box", "pantry", "school_lunch", "weekly"),
    _p("Deli turkey / ham", 1, "pack", "meat", "school_lunch", "weekly"),
    # ---- buy_regularly: breakfast ----
    _p("Milk", 1, "gallon", "dairy", "breakfast", "weekly"),
    _p("Eggs", 1, "dozen", "dairy", "breakfast", "weekly"),
    _p("Bananas", 1, "bunch", "produce", "breakfast", "weekly"),
    _p("Yogurt", 1, "tub", "dairy", "breakfast", "weekly"),
    _p("Rolled oats", 1, "container", "pantry", "breakfast", "biweekly"),
    _p("Cereal", 1, "box", "pantry", "breakfast", "weekly"),
    _p("Frozen waffles", 1, "box", "frozen", "breakfast", "biweekly"),
    # ---- buy_regularly: pantry_core ----
    _p("Butter", 1, "lb", "dairy", "pantry_core", "biweekly"),
    _p("Garlic", 1, "head", "produce", "pantry_core", "weekly"),
    _p("Yellow onions", 1, "bag", "produce", "pantry_core", "biweekly"),
    _p("Pasta", 2, "box", "pantry", "pantry_core", "biweekly"),
    _p("Marinara sauce", 1, "jar", "pantry", "pantry_core", "biweekly"),
    _p("Frozen broccoli / mixed veggies", 2, "bag", "frozen", "pantry_core", "weekly"),
    # ---- buy_regularly: household ----
    _p("Paper towels", 1, "pack", "household", "household", "as_needed"),
    _p("Lunch baggies / snack bags", 1, "box", "household", "household", "as_needed"),
    # ---- always_on_hand: oils_vinegars ----
    _pantry("Olive oil", 1, "bottle", "pantry", "oils_vinegars"),
    _pantry("Vegetable / canola oil", 1, "bottle", "pantry", "oils_vinegars"),
    _pantry("Sesame oil", 1, "bottle", "pantry", "oils_vinegars"),
    _pantry("Cooking spray", 1, "can", "pantry", "oils_vinegars"),
    _pantry("Balsamic vinegar", 1, "bottle", "pantry", "oils_vinegars"),
    _pantry("Apple cider vinegar", 1, "bottle", "pantry", "oils_vinegars"),
    _pantry("Rice vinegar", 1, "bottle", "pantry", "oils_vinegars"),
    # ---- always_on_hand: spices ----
    _pantry("Salt", 1, "container", "pantry", "spices"),
    _pantry("Black pepper", 1, "container", "pantry", "spices"),
    _pantry("Garlic powder", 1, "container", "pantry", "spices"),
    _pantry("Onion powder", 1, "container", "pantry", "spices"),
    _pantry("Paprika", 1, "container", "pantry", "spices"),
    _pantry("Smoked paprika", 1, "container", "pantry", "spices"),
    _pantry("Cumin", 1, "container", "pantry", "spices"),
    _pantry("Chili powder", 1, "container", "pantry", "spices"),
    _pantry("Italian seasoning", 1, "container", "pantry", "spices"),
    _pantry("Dried oregano", 1, "container", "pantry", "spices"),
    _pantry("Dried basil", 1, "container", "pantry", "spices"),
    _pantry("Dried thyme", 1, "container", "pantry", "spices"),
    _pantry("Red pepper flakes", 1, "container", "pantry", "spices"),
    _pantry("Cinnamon", 1, "container", "pantry", "spices"),
    _pantry("Taco seasoning", 1, "packet", "pantry", "spices"),
    # ---- always_on_hand: condiments ----
    _pantry("Soy sauce", 1, "bottle", "pantry", "condiments"),
    _pantry("Worcestershire sauce", 1, "bottle", "pantry", "condiments"),
    _pantry("Ketchup", 1, "bottle", "pantry", "condiments"),
    _pantry("Yellow mustard", 1, "bottle", "pantry", "condiments"),
    _pantry("Dijon mustard", 1, "bottle", "pantry", "condiments"),
    _pantry("Mayonnaise", 1, "jar", "pantry", "condiments"),
    _pantry("Hot sauce", 1, "bottle", "pantry", "condiments"),
    _pantry("BBQ sauce", 1, "bottle", "pantry", "condiments"),
    _pantry("Honey", 1, "jar", "pantry", "condiments"),
    _pantry("Maple syrup", 1, "bottle", "pantry", "condiments"),
    # ---- always_on_hand: baking_dry ----
    _pantry("All-purpose flour", 1, "bag", "pantry", "baking_dry"),
    _pantry("Sugar", 1, "bag", "pantry", "baking_dry"),
    _pantry("Brown sugar", 1, "bag", "pantry", "baking_dry"),
    _pantry("Baking powder", 1, "container", "pantry", "baking_dry"),
    _pantry("Baking soda", 1, "box", "pantry", "baking_dry"),
    _pantry("Cornstarch", 1, "box", "pantry", "baking_dry"),
    _pantry("Breadcrumbs / panko", 1, "container", "pantry", "baking_dry"),
    _pantry("White rice", 1, "bag", "pantry", "baking_dry"),
    _pantry("Chicken broth", 1, "carton", "pantry", "baking_dry"),
    _pantry("Tomato paste", 1, "can", "pantry", "baking_dry"),
]
