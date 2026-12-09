from app.routines.schemas import RoutinePresetItemOut, RoutinePresetOut

ROUTINE_PRESETS = [
    RoutinePresetOut(
        slug="weekday-cereal",
        period="breakfast",
        title="Weekday Cereal & Fruit",
        active_days=[1, 2, 3, 4, 5],
        items=[
            RoutinePresetItemOut(
                display_name="Breakfast cereal — Frosted Flakes",
                quantity=1,
                unit="box",
                category="pantry",
            ),
            RoutinePresetItemOut(display_name="Milk", quantity=1, unit="gallon", category="dairy"),
            RoutinePresetItemOut(
                display_name="Bananas", quantity=1, unit="bunch", category="produce"
            ),
        ],
    ),
    RoutinePresetOut(
        slug="weekend-breakfast",
        period="breakfast",
        title="Weekend Pancakes & Eggs",
        active_days=[0, 6],
        items=[
            RoutinePresetItemOut(
                display_name="Pancake mix", quantity=1, unit="box", category="pantry"
            ),
            RoutinePresetItemOut(display_name="Eggs", quantity=1, unit="dozen", category="dairy"),
            RoutinePresetItemOut(display_name="Bacon", quantity=1, unit="pack", category="meat"),
        ],
    ),
    RoutinePresetOut(
        slug="school-lunchbox",
        period="school_lunch",
        title="School Lunchbox",
        active_days=[1, 2, 3, 4, 5],
        items=[
            RoutinePresetItemOut(
                display_name="Sliced turkey", quantity=1, unit="lb", category="meat"
            ),
            RoutinePresetItemOut(
                display_name="Sandwich bread", quantity=1, unit="loaf", category="bakery"
            ),
            RoutinePresetItemOut(
                display_name="Apples",
                quantity=1,
                unit="count",
                category="produce",
                per_occurrence=True,
                item_role="snack",
            ),
            RoutinePresetItemOut(
                display_name="Pretzel snack packs",
                quantity=1,
                unit="pack",
                category="pantry",
                per_occurrence=True,
                item_role="snack",
            ),
            RoutinePresetItemOut(
                display_name="Yogurt tubes",
                quantity=1,
                unit="box",
                category="dairy",
                item_role="snack",
            ),
        ],
    ),
]
