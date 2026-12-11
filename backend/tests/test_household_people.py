"""Phase 3A: household people profiles, per-person allergy alerts, feedback reactions."""

import uuid

from httpx import AsyncClient

from app.adapters.llm import StubLLMProvider
from app.safety.allergens import PersonAllergenProfile, assess_meal_safety
from tests.test_planner import _add_meal, _generate, _slot


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "People House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current",
        json={"default_dinners_per_week": 5, "allergies": [], "confirm_allergies": True},
    )
    assert resp.status_code == 200, resp.text


async def _add_person(client: AsyncClient, **overrides: object) -> dict:
    payload: dict[str, object] = {"name": "Emma", "role": "kid", "allergies": ["milk"]}
    payload.update(overrides)
    resp = await client.post("/api/v1/households/people", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_people_crud_happy_path(client: AsyncClient) -> None:
    await _register(client, "crud@example.com")
    person = await _add_person(
        client,
        name="Emma",
        role="kid",
        allergies=["Milk", " milk "],
        dislikes=["spicy"],
        likes=["pasta"],
        notes="Loves cheese but allergic.",
    )
    assert person["name"] == "Emma"
    assert person["allergies"] == ["milk"]
    assert person["block_household_plan"] is False
    assert person["is_active"] is True

    resp = await client.get("/api/v1/households/people")
    assert resp.status_code == 200
    assert [p["id"] for p in resp.json()] == [person["id"]]

    resp = await client.patch(
        f"/api/v1/households/people/{person['id']}",
        json={"block_household_plan": True, "role": "adult", "sort_order": 2},
    )
    assert resp.status_code == 200, resp.text
    updated = resp.json()
    assert updated["block_household_plan"] is True
    assert updated["role"] == "adult"
    assert updated["sort_order"] == 2

    resp = await client.delete(f"/api/v1/households/people/{person['id']}")
    assert resp.status_code == 204
    resp = await client.get("/api/v1/households/people")
    assert resp.json() == []


async def test_people_are_tenant_isolated(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "tenant-a@example.com")
        await _register(client_b, "tenant-b@example.com")
        person = await _add_person(client_a, name="Emma")

        resp = await client_b.get("/api/v1/households/people")
        assert resp.json() == []

        resp = await client_b.patch(
            f"/api/v1/households/people/{person['id']}", json={"name": "Hacked"}
        )
        assert resp.status_code == 404
        resp = await client_b.delete(f"/api/v1/households/people/{person['id']}")
        assert resp.status_code == 404

        resp = await client_a.get("/api/v1/households/people")
        assert resp.json()[0]["name"] == "Emma"


async def test_cross_tenant_linked_user_id_rejected(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "link-a@example.com")
        await _register(client_b, "link-b@example.com")
        me_b = (await client_b.get("/api/v1/auth/me")).json()["user"]

        resp = await client_a.post(
            "/api/v1/households/people",
            json={"name": "Chris", "role": "adult", "linked_user_id": me_b["id"]},
        )
        assert resp.status_code in (400, 404)

        person = await _add_person(client_a, name="Emma")
        resp = await client_a.patch(
            f"/api/v1/households/people/{person['id']}",
            json={"linked_user_id": me_b["id"]},
        )
        assert resp.status_code in (400, 404)

        me_a = (await client_a.get("/api/v1/auth/me")).json()["user"]
        resp = await client_a.post(
            "/api/v1/households/people",
            json={"name": "Chris", "role": "adult", "linked_user_id": me_a["id"]},
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["linked_user_id"] == me_a["id"]


def test_non_blocking_person_alert_keeps_meal_safe() -> None:
    emma = PersonAllergenProfile(
        person_id=str(uuid.uuid4()),
        person_name="Emma",
        role="kid",
        allergies=["milk"],
        block_household_plan=False,
    )
    result = assess_meal_safety(
        title="Tacos",
        ingredients=["cheddar cheese", "ground beef"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=[],
        people=[emma],
    )
    assert result.status == "safe"
    assert len(result.person_alerts) == 1
    alert = result.person_alerts[0]
    assert alert.person_name == "Emma"
    assert alert.status == "allergen_alert"
    assert alert.matched_allergens == ["milk"]
    assert alert.block_household_plan is False
    assert any("cheddar" in hit.ingredient for hit in alert.hits)


def test_blocking_person_escalates_to_blocked() -> None:
    emma = PersonAllergenProfile(
        person_id=str(uuid.uuid4()),
        person_name="Emma",
        role="kid",
        allergies=["milk"],
        block_household_plan=True,
    )
    result = assess_meal_safety(
        title="Tacos",
        ingredients=["cheddar cheese", "ground beef"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=[],
        people=[emma],
    )
    assert result.status == "blocked_allergen"
    assert len(result.person_alerts) == 1
    assert result.person_alerts[0].person_name == "Emma"
    assert result.person_alerts[0].block_household_plan is True


def test_hidden_source_wheat_alert_for_person() -> None:
    leo = PersonAllergenProfile(
        person_id=str(uuid.uuid4()),
        person_name="Leo",
        role="kid",
        allergies=["wheat"],
    )
    result = assess_meal_safety(
        title="Teriyaki Chicken",
        ingredients=["soy sauce", "chicken thighs"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=[],
        people=[leo],
    )
    assert result.status == "safe"
    assert len(result.person_alerts) == 1
    assert result.person_alerts[0].person_name == "Leo"
    assert "wheat" in result.person_alerts[0].matched_allergens

    safe = assess_meal_safety(
        title="Teriyaki Chicken",
        ingredients=["gluten-free soy sauce", "chicken thighs"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=[],
        people=[leo],
    )
    # The gluten-free soy sauce itself must never trigger a wheat hit for Leo;
    # any remaining wheat signal comes from the "teriyaki" title rule, which is
    # identical for both variants.
    for alert in safe.person_alerts:
        assert all("soy sauce" not in hit.ingredient.lower() for hit in alert.hits)
    baseline = assess_meal_safety(
        title="Teriyaki Chicken",
        ingredients=["chicken thighs"],
        components=[],
        llm_allergen_flags=[],
        household_allergies=[],
        people=[leo],
    )
    assert [hit.ingredient for hit in safe.person_alerts[0].hits] == [
        hit.ingredient for hit in baseline.person_alerts[0].hits
    ]


async def test_meal_detail_hydrates_person_alerts(client: AsyncClient) -> None:
    await _register(client, "hydrate@example.com")
    await _add_person(client, name="Emma", allergies=["milk"])
    meal = await _add_meal(client, "Tacos", ingredients=["Cheddar cheese", "Ground beef"])

    resp = await client.get(f"/api/v1/meals/{meal['id']}")
    assert resp.status_code == 200, resp.text
    safety = resp.json()["safety"]
    assert safety["status"] == "safe"
    assert len(safety["person_alerts"]) == 1
    assert safety["person_alerts"][0]["person_name"] == "Emma"
    assert safety["person_alerts"][0]["matched_allergens"] == ["milk"]


async def test_planner_does_not_exclude_non_blocking_person_allergen(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "plan-safe@example.com")
    await _add_person(client, name="Emma", allergies=["milk"], block_household_plan=False)
    tacos = await _add_meal(client, "Tacos", ingredients=["Cheddar cheese"])
    other = await _add_meal(client, "Plain Pasta", ingredients=["Pasta"])

    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                _slot(1, existing_meal_id=tacos["id"]),
                _slot(2, existing_meal_id=other["id"]),
                _slot(3, existing_meal_id=tacos["id"]),
                _slot(4, existing_meal_id=other["id"]),
                _slot(5, existing_meal_id=tacos["id"]),
            ]
        },
    )
    plan = await _generate(client)
    taco_slots = [
        slot for slot in plan["slots"] if (slot.get("meal") or {}).get("title") == "Tacos"
    ]
    assert taco_slots, "Tacos must remain plannable with non-blocking person allergen"
    assert taco_slots[0]["safety"]["status"] == "safe"
    assert any(alert["person_name"] == "Emma" for alert in taco_slots[0]["safety"]["person_alerts"])
    for slot in taco_slots:
        assert slot["custom_kid_notes"] is not None
        assert "Allergy swap for Emma" in slot["custom_kid_notes"]
        assert "milk-free portion" in slot["custom_kid_notes"]
        assert "cheddar cheese" in slot["custom_kid_notes"].lower()


async def test_planner_deduplicates_generic_custom_kid_notes_within_week(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "kid-note-dedupe@example.com")
    first = await _add_meal(client, "Saucy pasta", ingredients=["Pasta"])
    second = await _add_meal(client, "Chicken rice", ingredients=["Chicken", "Rice"])
    slots = []
    for day, meal in ((1, first), (2, second)):
        slot = _slot(day, existing_meal_id=meal["id"])
        slot["custom_kid_notes"] = "Serve a plain portion for kids."
        slots.append(slot)
    llm_provider.set_json_fixture("SlimPlannedWeekDraft", {"slots": slots})

    plan = await _generate(client, {"dinners_count": 2})
    notes = [slot["custom_kid_notes"] for slot in plan["slots"][:2]]

    assert notes.count("Serve a plain portion for kids.") == 1
    assert len({note for note in notes if note}) == len([note for note in notes if note])


async def test_planner_hard_blocks_when_person_blocking(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "plan-block@example.com")
    await _add_person(client, name="Emma", allergies=["milk"], block_household_plan=True)
    await _add_meal(client, "Tacos", ingredients=["Cheddar cheese"])
    others = [
        await _add_meal(client, f"Plain Meal {index}", ingredients=["Rice", "Beans"])
        for index in range(4)
    ]

    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                _slot(day, existing_meal_id=others[(day - 1) % 4]["id"]) for day in (1, 2, 3, 4, 5)
            ]
        },
    )
    plan = await _generate(client)
    titles = {(slot.get("meal") or {}).get("title") for slot in plan["slots"]} - {None}
    assert "Tacos" not in titles

    # Stage 4: new-meal candidates with the blocking allergen are also rejected.
    bad_new = {
        "title": "Cheesy Casserole",
        "brief_description": "Casserole with a cheddar cheese sauce.",
        "source_url": None,
        "prep_minutes": 10,
        "cook_minutes": 30,
    }
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                _slot(1, existing_meal_id=others[0]["id"]),
                _slot(2, existing_meal_id=others[1]["id"]),
                _slot(3, existing_meal_id=others[2]["id"]),
                _slot(4, existing_meal_id=others[3]["id"]),
                _slot(5, new_meal=bad_new),
            ]
        },
    )
    resp = await client.post("/api/v1/meal-plans/generate", json={"new_meal_ratio": 0.2})
    assert resp.status_code == 201, resp.text
    plan = resp.json()
    titles = {(slot.get("meal") or {}).get("title") for slot in plan["slots"]} - {None}
    assert "Cheesy Casserole" not in titles
    summary = plan.get("generation_summary") or {}
    assert any("Cheesy Casserole" in warning for warning in summary.get("warnings", []))


async def test_person_reactions_persist_and_hydrate(client: AsyncClient) -> None:
    await _register(client, "feedback@example.com")
    person = await _add_person(client, name="Emma", allergies=[])
    meal = await _add_meal(client, "Tacos", ingredients=["Ground beef"])

    resp = await client.post(
        f"/api/v1/meals/{meal['id']}/feedback",
        json={
            "rating": "loved",
            "person_reactions": [
                {"person_id": person["id"], "reaction": "loved"},
                {"person_id": person["id"], "reaction": "skipped"},
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    feedback = resp.json()["feedback"]
    assert len(feedback["person_reactions"]) == 2
    assert all(r["person_name"] == "Emma" for r in feedback["person_reactions"])
    assert feedback["person_reactions"][0]["reaction"] == "loved"

    resp = await client.get(f"/api/v1/meals/{meal['id']}/feedback")
    assert resp.status_code == 200
    assert resp.json()[0]["person_reactions"][1]["reaction"] == "skipped"


async def test_cross_tenant_person_reaction_rejected(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "reactions-a@example.com")
        await _register(client_b, "reactions-b@example.com")
        person_b = await _add_person(client_b, name="Leo", allergies=[])
        meal = await _add_meal(client_a, "Tacos", ingredients=["Ground beef"])

        resp = await client_a.post(
            f"/api/v1/meals/{meal['id']}/feedback",
            json={
                "rating": "ok",
                "person_reactions": [{"person_id": person_b["id"], "reaction": "loved"}],
            },
        )
        assert resp.status_code in (400, 404)


async def test_inactive_people_hidden_by_default(client: AsyncClient) -> None:
    await _register(client, "inactive@example.com")
    person = await _add_person(client, name="Emma", allergies=[])
    resp = await client.patch(
        f"/api/v1/households/people/{person['id']}", json={"is_active": False}
    )
    assert resp.status_code == 200

    resp = await client.get("/api/v1/households/people")
    assert resp.json() == []
    resp = await client.get("/api/v1/households/people?include_inactive=true")
    assert len(resp.json()) == 1
