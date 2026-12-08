import uuid
from datetime import UTC, date, datetime, timedelta

from httpx import AsyncClient

from app.deals.models import StoreDeal
from app.households.models import HouseholdStore
from app.meals.models import Meal, MealFeedback
from app.planner.models import MealPlan, MealPlanSlot
from app.shopping.models import ShoppingList, ShoppingListItem
from tests.conftest import ClientFactory, TestSession


async def _register(client: AsyncClient, email: str) -> uuid.UUID:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Insights House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.get("/api/v1/households/current")
    assert resp.status_code == 200, resp.text
    return uuid.UUID(resp.json()["id"])


def _meal(
    household_id: uuid.UUID,
    title: str,
    *,
    status: str = "active",
    source_type: str = "text_casual",
    avg_rating: float | None = None,
    times_planned: int = 0,
    last_planned_at: datetime | None = None,
    kid_variation_notes: str | None = None,
    proteins: list[str] | None = None,
    cuisines: list[str] | None = None,
) -> Meal:
    return Meal(
        household_id=household_id,
        title=title,
        source_type=source_type,
        status=status,
        avg_rating=avg_rating,
        times_planned=times_planned,
        last_planned_at=last_planned_at,
        kid_variation_notes=kid_variation_notes,
        tags={"proteins": proteins or [], "cuisines": cuisines or []},
    )


async def test_empty_household_returns_zeroed_summary(client: AsyncClient) -> None:
    await _register(client, "empty@example.com")
    resp = await client.get("/api/v1/insights/summary")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    overview = data["overview"]
    assert overview["total_active_meals"] == 0
    assert overview["meals_with_kid_forks"] == 0
    assert overview["kid_fork_coverage_pct"] == 0
    assert overview["total_plans_locked"] == 0
    assert overview["total_feedback_count"] == 0
    assert overview["blocked_meals_count"] == 0
    assert overview["source_breakdown"] == []
    assert data["top_favorites"] == []
    assert data["overdue_favorites"] == []
    assert data["top_proteins"] == []
    assert data["top_cuisines"] == []
    deals = data["deal_utilization"]
    assert deals["weeks_analyzed"] == 8
    assert deals["plans_in_window"] == 0
    assert deals["plans_using_deals"] == 0
    assert deals["deal_matched_dinners"] == 0
    assert deals["shopping_items_on_sale"] == 0
    assert deals["top_deal_stores"] == []


async def _seed_populated(household_id: uuid.UUID) -> dict[str, uuid.UUID]:
    now = datetime.now(UTC)
    week_start = date.today() - timedelta(days=date.today().weekday() + 1)
    ids: dict[str, uuid.UUID] = {}
    async with TestSession() as db:
        store = HouseholdStore(household_id=household_id, name="Hannaford", chain_slug="hannaford")
        db.add(store)
        await db.flush()
        ids["store"] = store.id

        loved_old = _meal(
            household_id,
            "Loved Old Favorite",
            avg_rating=4.8,
            times_planned=5,
            last_planned_at=now - timedelta(days=30),
            kid_variation_notes="Plain portion",
            proteins=["chicken"],
            cuisines=["italian"],
        )
        loved_recent = _meal(
            household_id,
            "Recent Favorite",
            avg_rating=4.9,
            times_planned=3,
            last_planned_at=now - timedelta(days=5),
            proteins=["chicken"],
            cuisines=["mexican"],
        )
        frequent_unrated = _meal(
            household_id,
            "Frequent Unrated",
            times_planned=2,
            last_planned_at=now - timedelta(days=40),
            proteins=["beef"],
            cuisines=["american"],
        )
        plain = _meal(household_id, "Plain Meal", source_type="recipe_url")
        blocked = _meal(
            household_id,
            "Blocked Meal",
            status="blocked",
            avg_rating=4.7,
            times_planned=4,
            last_planned_at=now - timedelta(days=60),
        )
        archived = _meal(
            household_id,
            "Archived Meal",
            status="archived",
            avg_rating=5.0,
            times_planned=6,
            last_planned_at=now - timedelta(days=90),
        )
        db.add_all([loved_old, loved_recent, frequent_unrated, plain, blocked, archived])
        await db.flush()
        ids["loved_old"] = loved_old.id
        ids["loved_recent"] = loved_recent.id

        db.add(MealFeedback(household_id=household_id, meal_id=loved_old.id, rating="loved"))
        db.add(MealFeedback(household_id=household_id, meal_id=loved_recent.id, rating="liked"))

        plan_locked = MealPlan(
            household_id=household_id, week_start_date=week_start, status="locked"
        )
        plan_draft = MealPlan(
            household_id=household_id,
            week_start_date=week_start - timedelta(weeks=1),
            status="draft",
        )
        old_plan = MealPlan(
            household_id=household_id,
            week_start_date=week_start - timedelta(weeks=30),
            status="locked",
        )
        db.add_all([plan_locked, plan_draft, old_plan])
        await db.flush()
        ids["plan_locked"] = plan_locked.id

        deal = StoreDeal(
            household_id=household_id,
            store_id=store.id,
            week_start_date=week_start,
            item_name="Chicken thighs",
            normalized_ingredient="chicken thighs",
            sale_price_text="$1.99/lb",
            source_adapter="flipp",
        )
        db.add(deal)
        await db.flush()

        slot_with_deal = MealPlanSlot(
            household_id=household_id,
            meal_plan_id=plan_locked.id,
            day_of_week=1,
            meal_period="dinner",
            slot_type="planned_meal",
            meal_id=loved_old.id,
            matched_deal_ids=[str(deal.id)],
        )
        slot_same_deal = MealPlanSlot(
            household_id=household_id,
            meal_plan_id=plan_draft.id,
            day_of_week=2,
            meal_period="dinner",
            slot_type="planned_meal",
            meal_id=loved_recent.id,
            matched_deal_ids=[str(deal.id)],
        )
        old_slot = MealPlanSlot(
            household_id=household_id,
            meal_plan_id=old_plan.id,
            day_of_week=1,
            meal_period="dinner",
            slot_type="planned_meal",
            meal_id=loved_old.id,
            matched_deal_ids=[str(deal.id)],
        )
        db.add_all([slot_with_deal, slot_same_deal, old_slot])

        lst = ShoppingList(
            household_id=household_id,
            meal_plan_id=plan_locked.id,
            title="This week",
            week_start_date=week_start,
        )
        old_list = ShoppingList(
            household_id=household_id,
            meal_plan_id=old_plan.id,
            title="Old",
            week_start_date=week_start - timedelta(weeks=30),
        )
        db.add_all([lst, old_list])
        await db.flush()
        db.add(
            ShoppingListItem(
                household_id=household_id,
                shopping_list_id=lst.id,
                store_id=store.id,
                canonical_name="chicken thighs",
                display_name="Chicken thighs",
                source_type="meal",
                deal_badge="$1.99/lb",
            )
        )
        db.add(
            ShoppingListItem(
                household_id=household_id,
                shopping_list_id=lst.id,
                canonical_name="rice",
                display_name="Rice",
                source_type="meal",
            )
        )
        db.add(
            ShoppingListItem(
                household_id=household_id,
                shopping_list_id=old_list.id,
                store_id=store.id,
                canonical_name="old sale",
                display_name="Old sale item",
                source_type="meal",
                deal_badge="2/$4",
            )
        )
        await db.commit()
    return ids


async def test_populated_household_computes_metrics(client: AsyncClient) -> None:
    household_id = await _register(client, "populated@example.com")
    ids = await _seed_populated(household_id)
    resp = await client.get("/api/v1/insights/summary")
    assert resp.status_code == 200, resp.text
    data = resp.json()

    overview = data["overview"]
    assert overview["total_active_meals"] == 4
    assert overview["meals_with_kid_forks"] == 1
    assert overview["kid_fork_coverage_pct"] == 25
    assert overview["total_plans_locked"] == 2
    assert overview["total_feedback_count"] == 2
    assert overview["blocked_meals_count"] == 1
    breakdown = {row["label"]: row["count"] for row in overview["source_breakdown"]}
    assert breakdown == {"text_casual": 3, "recipe_url": 1}

    favorites = data["top_favorites"]
    titles = [fav["title"] for fav in favorites]
    assert titles[0] == "Recent Favorite"  # 4.9 rating first
    assert titles[1] == "Loved Old Favorite"  # 4.8 next
    assert titles[2] == "Frequent Unrated"  # unrated but planned, NULLS LAST
    assert len(favorites) <= 8
    assert all(fav["title"] != "Plain Meal" for fav in favorites)

    overdue = data["overdue_favorites"]
    overdue_titles = [item["title"] for item in overdue]
    assert overdue_titles[0] == "Frequent Unrated"  # 40 days, longest overdue first
    assert "Loved Old Favorite" in overdue_titles
    assert "Recent Favorite" not in overdue_titles  # planned 5 days ago
    assert "Blocked Meal" not in overdue_titles
    assert "Archived Meal" not in overdue_titles
    loved_old = next(item for item in overdue if item["title"] == "Loved Old Favorite")
    assert loved_old["meal_id"] == str(ids["loved_old"])
    assert loved_old["days_since_planned"] >= 29

    deals = data["deal_utilization"]
    assert deals["weeks_analyzed"] == 8
    assert deals["plans_in_window"] == 2  # 30-week-old plan excluded
    assert deals["plans_using_deals"] == 2
    assert deals["deal_matched_dinners"] == 2
    assert deals["shopping_items_on_sale"] == 1  # old list item excluded
    assert len(deals["top_deal_stores"]) == 1
    store_win = deals["top_deal_stores"][0]
    assert store_win["store_id"] == str(ids["store"])
    assert store_win["store_name"] == "Hannaford"
    assert store_win["store_slug"] == "hannaford"
    # 2 slot deal references (same offer reused across dinners) + 1 on-sale shopping item
    assert store_win["matched_count"] == 3

    proteins = {row["label"]: row["count"] for row in data["top_proteins"]}
    assert proteins == {"chicken": 2, "beef": 1}
    cuisines = {row["label"]: row["count"] for row in data["top_cuisines"]}
    assert cuisines == {"italian": 1, "mexican": 1, "american": 1}


async def test_weeks_param_controls_window(client: AsyncClient) -> None:
    household_id = await _register(client, "weeks@example.com")
    await _seed_populated(household_id)
    resp = await client.get("/api/v1/insights/summary", params={"weeks": 40})
    assert resp.status_code == 200, resp.text
    deals = resp.json()["deal_utilization"]
    assert deals["weeks_analyzed"] == 40
    assert deals["plans_in_window"] == 3
    assert deals["plans_using_deals"] == 3
    assert deals["shopping_items_on_sale"] == 2
    resp = await client.get("/api/v1/insights/summary", params={"weeks": 0})
    assert resp.status_code == 422
    resp = await client.get("/api/v1/insights/summary", params={"weeks": 53})
    assert resp.status_code == 422


async def test_insights_multi_tenant_isolation(client_factory: ClientFactory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        household_a = await _register(client_a, "tenant-a@example.com")
        await _register(client_b, "tenant-b@example.com")
        await _seed_populated(household_a)

        resp_b = await client_b.get("/api/v1/insights/summary", params={"weeks": 40})
        assert resp_b.status_code == 200, resp_b.text
        data = resp_b.json()
        assert data["overview"]["total_active_meals"] == 0
        assert data["overview"]["total_plans_locked"] == 0
        assert data["overview"]["total_feedback_count"] == 0
        assert data["overview"]["blocked_meals_count"] == 0
        assert data["top_favorites"] == []
        assert data["overdue_favorites"] == []
        assert data["top_proteins"] == []
        assert data["top_cuisines"] == []
        deals = data["deal_utilization"]
        assert deals["plans_in_window"] == 0
        assert deals["plans_using_deals"] == 0
        assert deals["deal_matched_dinners"] == 0
        assert deals["shopping_items_on_sale"] == 0
        assert deals["top_deal_stores"] == []

        resp_a = await client_a.get("/api/v1/insights/summary")
        assert resp_a.status_code == 200
        assert resp_a.json()["overview"]["total_active_meals"] == 4


async def test_insights_requires_auth(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/insights/summary")
    assert resp.status_code == 401


async def test_taste_mix_ignores_empty_and_whitespace_tags(client: AsyncClient) -> None:
    household_id = await _register(client, "whitespace@example.com")
    async with TestSession() as db:
        db.add(
            _meal(
                household_id,
                "Whitespace Meal",
                proteins=["chicken", "", "   ", " "],
                cuisines=["", "italian", "\t"],
            )
        )
        await db.commit()
    resp = await client.get("/api/v1/insights/summary")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    proteins = {row["label"]: row["count"] for row in data["top_proteins"]}
    assert proteins == {"chicken": 1}
    cuisines = {row["label"]: row["count"] for row in data["top_cuisines"]}
    assert cuisines == {"italian": 1}
