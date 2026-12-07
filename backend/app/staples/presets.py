from app.staples.schemas import StaplePresetOut


def _p(
    display_name: str,
    quantity: float,
    unit: str,
    category: str,
    group: str,
    cadence: str,
) -> StaplePresetOut:
    return StaplePresetOut(
        display_name=display_name,
        default_quantity=quantity,
        default_unit=unit,
        category=category,
        staple_group=group,
        cadence=cadence,
    )


STARTER_PACK: list[StaplePresetOut] = [
    # school_lunch
    _p("Sandwich bread", 1, "loaf", "bakery", "school_lunch", "weekly"),
    _p("Peanut butter", 1, "jar", "pantry", "school_lunch", "biweekly"),
    _p("Jelly / jam", 1, "jar", "pantry", "school_lunch", "biweekly"),
    _p("Cheese sticks", 1, "pack", "dairy", "school_lunch", "weekly"),
    _p("Cucumbers", 2, "count", "produce", "school_lunch", "weekly"),
    _p("Apples", 1, "bag", "produce", "school_lunch", "weekly"),
    _p("Baby carrots", 1, "bag", "produce", "school_lunch", "weekly"),
    _p("Crackers / pretzels", 1, "box", "pantry", "school_lunch", "weekly"),
    _p("Deli turkey / ham", 1, "pack", "meat", "school_lunch", "weekly"),
    # breakfast
    _p("Milk", 1, "gallon", "dairy", "breakfast", "weekly"),
    _p("Eggs", 1, "dozen", "dairy", "breakfast", "weekly"),
    _p("Bananas", 1, "bunch", "produce", "breakfast", "weekly"),
    _p("Yogurt", 1, "tub", "dairy", "breakfast", "weekly"),
    _p("Rolled oats", 1, "container", "pantry", "breakfast", "biweekly"),
    _p("Cereal", 1, "box", "pantry", "breakfast", "weekly"),
    _p("Frozen waffles", 1, "box", "frozen", "breakfast", "biweekly"),
    # pantry_core
    _p("Butter", 1, "lb", "dairy", "pantry_core", "biweekly"),
    _p("Olive oil", 1, "bottle", "pantry", "pantry_core", "as_needed"),
    _p("Garlic", 1, "head", "produce", "pantry_core", "weekly"),
    _p("Yellow onions", 1, "bag", "produce", "pantry_core", "biweekly"),
    _p("Pasta", 2, "box", "pantry", "pantry_core", "biweekly"),
    _p("Marinara sauce", 1, "jar", "pantry", "pantry_core", "biweekly"),
    _p("Rice", 1, "bag", "pantry", "pantry_core", "as_needed"),
    _p("Frozen broccoli / mixed veggies", 2, "bag", "frozen", "pantry_core", "weekly"),
    # household
    _p("Paper towels", 1, "pack", "household", "household", "as_needed"),
    _p("Lunch baggies / snack bags", 1, "box", "household", "household", "as_needed"),
]
