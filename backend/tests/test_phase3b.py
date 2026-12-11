from datetime import date
from types import SimpleNamespace

from httpx import AsyncClient

from app.households.models import Household
from app.meals.schemas import normalize_cooking_method
from app.planner.engine import DayScheduleConfig, PlannerContext, _search_queries
from tests.conftest import ClientFactory

PASSWORD = "correct-horse-battery"


async def register(client: AsyncClient, email: str) -> dict:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": email.split("@")[0],
            "household_name": "Phase 3B House",
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    patch = await client.patch(
        "/api/v1/households/current",
        json={"allergies": [], "confirm_allergies": True},
    )
    assert patch.status_code == 200, patch.text
    return body


def day_payload(day: int, slot_type: str, **overrides: object) -> dict:
    return {
        "day_of_week": day,
        "default_slot_type": slot_type,
        "max_active_minutes": None,
        "preferred_appliances": [],
        "allow_pre_prep": True,
        "schedule_label": None,
        **overrides,
    }


async def put_schedule(client: AsyncClient, days: list[dict]) -> list[dict]:
    response = await client.put("/api/v1/households/schedule", json={"days": days})
    assert response.status_code == 200, response.text
    return response.json()


async def add_meal(
    client: AsyncClient,
    title: str,
    *,
    prep_minutes: int = 10,
    cook_minutes: int = 20,
    cooking_methods: list[str] | None = None,
    pre_prep_notes: str | None = "Prep ingredients ahead.",
) -> dict:
    response = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "prep_minutes": prep_minutes,
            "cook_minutes": cook_minutes,
            "pre_prep_notes": pre_prep_notes,
            "tags": {
                "proteins": ["chicken"],
                "cuisines": ["american"],
                "cooking_methods": cooking_methods or [],
            },
            "components": [{"role": "main", "name": title}],
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def existing_slot(day: int, meal_id: str) -> dict:
    return {
        "day_of_week": day,
        "existing_meal_id": meal_id,
        "new_meal": None,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": "Family favorite",
        "matched_deal_ids": [],
    }


async def generate(client: AsyncClient, payload: dict | None = None) -> dict:
    body = {"new_meal_ratio": 0.0, **(payload or {})}
    response = await client.post("/api/v1/meal-plans/generate", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def test_appliance_catalog_household_update_and_schedule_crud_are_tenant_scoped(
    client_factory: ClientFactory,
) -> None:
    async with client_factory() as alpha, client_factory() as beta:
        alpha_session = await register(alpha, "alpha3b@example.com")
        await register(beta, "beta3b@example.com")

        catalog = await alpha.get("/api/v1/households/appliances/catalog")
        assert catalog.status_code == 200
        rows = catalog.json()
        assert {row["slug"] for row in rows} >= {
            "oven",
            "stovetop",
            "sheet_pan",
            "microwave",
            "air_fryer",
            "instant_pot",
            "slow_cooker",
            "grill",
            "smoker",
            "rice_cooker",
            "dutch_oven",
            "skillet_cast_iron",
        }
        assert all({"slug", "label", "category"} <= set(row) for row in rows)
        assert alpha_session["household"]["appliances"] == [
            "oven",
            "stovetop",
            "sheet_pan",
            "microwave",
        ]

        patch = await alpha.patch(
            "/api/v1/households/current",
            json={"appliances": ["oven", "Air Fryer", "sous vide", "air fryer"]},
        )
        assert patch.status_code == 200, patch.text
        assert patch.json()["appliances"] == ["oven", "air_fryer", "sous_vide"]
        invalid = await alpha.patch("/api/v1/households/current", json={"appliances": ["!!!"]})
        assert invalid.status_code == 422

        defaults = (await alpha.get("/api/v1/households/schedule")).json()
        assert len(defaults) == 7
        assert [row["day_of_week"] for row in defaults] == list(range(7))
        assert defaults[1]["default_slot_type"] == "planned_meal"
        assert defaults[0]["default_slot_type"] == "skip"
        assert defaults[2]["max_active_minutes"] is None

        saved = await put_schedule(
            alpha,
            [
                day_payload(
                    2,
                    "planned_meal",
                    max_active_minutes=30,
                    preferred_appliances=["slow cooker"],
                    schedule_label="Soccer night",
                ),
                day_payload(3, "leftovers"),
            ],
        )
        tuesday = saved[2]
        assert tuesday["max_active_minutes"] == 30
        assert tuesday["preferred_appliances"] == ["slow_cooker"]
        assert tuesday["schedule_label"] == "Soccer night"
        assert saved[3]["default_slot_type"] == "leftovers"

        beta_defaults = (await beta.get("/api/v1/households/schedule")).json()
        assert beta_defaults[2]["default_slot_type"] == "planned_meal"
        assert beta_defaults[2]["schedule_label"] is None

        duplicate = await alpha.put(
            "/api/v1/households/schedule",
            json={"days": [day_payload(2, "planned_meal"), day_payload(2, "skip")]},
        )
        assert duplicate.status_code == 422
        too_fast = await alpha.put(
            "/api/v1/households/schedule",
            json={"days": [day_payload(2, "planned_meal", max_active_minutes=5)]},
        )
        assert too_fast.status_code == 422


async def test_saved_schedule_allocates_slot_types_and_shapes_planner_prompt(
    client: AsyncClient, llm_provider
) -> None:
    await register(client, "schedule-planner@example.com")
    await client.patch(
        "/api/v1/households/current",
        json={"appliances": ["oven", "stovetop", "slow_cooker"]},
    )
    await put_schedule(
        client,
        [
            day_payload(
                2,
                "planned_meal",
                max_active_minutes=30,
                preferred_appliances=["slow_cooker"],
                schedule_label="Soccer night",
            ),
            day_payload(3, "leftovers"),
        ],
    )
    favorites = [
        await add_meal(client, f"Slow Cooker Chicken {index}", cooking_methods=["slow_cooker"])
        for index in range(4)
    ]
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                existing_slot(day, favorites[index]["id"]) for index, day in enumerate((1, 2, 4, 5))
            ]
        },
    )

    plan = await generate(client)
    by_day = {slot["day_of_week"]: slot for slot in plan["slots"]}
    assert by_day[3]["slot_type"] == "leftovers"
    assert by_day[2]["slot_type"] == "planned_meal"

    prompt = [
        call["user_prompt"] for call in llm_provider.calls if "[WEEK NOTES]" in call["user_prompt"]
    ][-1]
    assert "[KITCHEN APPLIANCES OWNED]" in prompt
    assert "slow cooker" in prompt
    assert "[DAY-OF-WEEK TIME BUDGETS & RHYTHM]" in prompt
    assert "2=Tuesday: max_active_minutes=30" in prompt
    assert "preferred_appliances=slow_cooker" in prompt
    assert "label='Soccer night'" in prompt
    assert "methods=slow_cooker" in prompt
    assert "total_minutes=30" in prompt
    assert "has_pre_prep=yes" in prompt

    removed = await client.patch(
        "/api/v1/households/current", json={"appliances": ["oven", "stovetop"]}
    )
    assert removed.status_code == 200
    await generate(client)
    prompt_without_slow_cooker = [
        call["user_prompt"] for call in llm_provider.calls if "[WEEK NOTES]" in call["user_prompt"]
    ][-1]
    assert "2=Tuesday: max_active_minutes=30, preferred_appliances=none" in (
        prompt_without_slow_cooker
    )

    overridden = await generate(client, {"slot_overrides": {"2": "leftovers"}})
    assert {slot["day_of_week"]: slot for slot in overridden["slots"]}[2][
        "slot_type"
    ] == "leftovers"


def test_owned_preferred_appliance_biases_discovery_query() -> None:
    household = Household(name="Planner House", appliances=["oven", "slow_cooker"])
    deal = SimpleNamespace(
        is_featured=True,
        category="meat",
        normalized_ingredient="chicken thighs",
        item_name="Chicken thighs",
    )
    context = PlannerContext(
        household=household,
        week_start_date=date(2026, 12, 6),
        deals=[deal],  # type: ignore[list-item]
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        appliances=["oven", "slow_cooker"],
        day_schedules={
            3: DayScheduleConfig(
                default_slot_type="planned_meal", preferred_appliances=["slow_cooker"]
            )
        },
    )

    queries = _search_queries(context, desired_new=1, planned_days=[3])

    assert queries[0] == "easy family slow cooker dinner chicken thighs recipe"


async def test_time_budget_warning_and_slow_cooker_hands_off_time(
    client: AsyncClient, llm_provider
) -> None:
    await register(client, "time-budget@example.com")
    await client.patch(
        "/api/v1/households/current",
        json={"appliances": ["oven", "stovetop", "slow_cooker"]},
    )
    await put_schedule(client, [day_payload(2, "planned_meal", max_active_minutes=30)])
    long_meal = await add_meal(
        client,
        "Sixty Minute Chicken",
        prep_minutes=30,
        cook_minutes=30,
        cooking_methods=["stovetop"],
    )
    slow_meal = await add_meal(
        client,
        "Slow Cooker Pulled Chicken",
        prep_minutes=15,
        cook_minutes=360,
        cooking_methods=["slow_cooker"],
    )

    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [existing_slot(2, long_meal["id"])]}
    )
    plan = await generate(client, {"days": [2], "dinners_count": 1})
    tuesday = next(slot for slot in plan["slots"] if slot["day_of_week"] == 2)
    assert tuesday["slot_type"] == "planned_meal"
    warnings = plan["generation_summary"]["warnings"]
    assert any(
        "60 active minutes" in warning and "30-minute budget" in warning for warning in warnings
    )

    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [existing_slot(2, slow_meal["id"])]}
    )
    slow_plan = await generate(client, {"days": [2], "dinners_count": 1})
    slow_warnings = slow_plan["generation_summary"]["warnings"]
    assert not any("active minutes" in warning for warning in slow_warnings)
    assert not any("unowned" in warning for warning in slow_warnings)


async def test_unowned_specialized_appliance_warning_respects_household_inventory(
    client: AsyncClient, llm_provider
) -> None:
    await register(client, "appliance-warning@example.com")
    instant_pot_meal = await add_meal(
        client, "Instant Pot Chicken", cooking_methods=["instant_pot"]
    )
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [existing_slot(2, instant_pot_meal["id"])]}
    )

    unowned_plan = await generate(client, {"days": [2], "dinners_count": 1})
    assert any(
        "unowned specialized appliance: instant pot" in warning
        for warning in unowned_plan["generation_summary"]["warnings"]
    )

    patch = await client.patch(
        "/api/v1/households/current",
        json={"appliances": ["oven", "stovetop", "instant_pot"]},
    )
    assert patch.status_code == 200
    owned_plan = await generate(client, {"days": [2], "dinners_count": 1})
    assert not any(
        "unowned specialized appliance" in warning
        for warning in owned_plan["generation_summary"]["warnings"]
    )


async def test_pre_prep_reminders_hydrate_chronologically_and_prefer_custom_notes(
    client: AsyncClient, llm_provider
) -> None:
    await register(client, "preprep@example.com")
    monday_meal = await add_meal(client, "Monday Chicken", pre_prep_notes="Meal prep Monday.")
    tuesday_meal = await add_meal(client, "Tuesday Chicken", pre_prep_notes="Meal prep Tuesday.")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                existing_slot(2, tuesday_meal["id"]),
                existing_slot(1, monday_meal["id"]),
            ]
        },
    )
    plan = await generate(client, {"days": [1, 2], "dinners_count": 2})
    tuesday = next(slot for slot in plan["slots"] if slot["day_of_week"] == 2)
    patch = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{tuesday['id']}",
        json={"custom_pre_prep_notes": "Custom Tuesday night prep."},
    )
    assert patch.status_code == 200, patch.text

    current = await client.get("/api/v1/meal-plans/current")
    assert current.status_code == 200
    hydrated = current.json()["plan"]
    reminders = hydrated["pre_prep_reminders"]
    assert [item["day_of_week"] for item in reminders] == [1, 2]
    assert reminders[0]["note"] == "Meal prep Monday."
    assert reminders[1]["note"] == "Custom Tuesday night prep."
    assert reminders[1]["meal_title"] == "Tuesday Chicken"
    assert hydrated["slots"][2]["max_active_minutes"] is None
    assert hydrated["slots"][2]["schedule_label"] is None


async def test_cooking_method_tag_filter_matches_normalized_slugs(
    client_factory: ClientFactory,
) -> None:
    async with client_factory() as client:
        await register(client, "tag-normalization@example.com")
        await add_meal(client, "Slow Cooker Chicken", cooking_methods=["slow_cooker"])

        response = await client.get("/api/v1/meals", params={"tag": "slow cooker"})

        assert response.status_code == 200, response.text
        assert [meal["title"] for meal in response.json()] == ["Slow Cooker Chicken"]


def test_hyphenated_cooking_method_aliases_normalize_to_canonical_slugs() -> None:
    assert normalize_cooking_method("Crock-Pot") == "slow_cooker"
    assert normalize_cooking_method("cast-iron skillet") == "skillet_cast_iron"
