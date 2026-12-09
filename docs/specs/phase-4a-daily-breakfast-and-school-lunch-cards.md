# Spec: Phase 4A — Daily Breakfast & Kids' School-Lunch Card Footer

> **Spec ID:** `PHASE-4A`  
> **Status:** Ready for Devin.ai *(run after `UX3-C` merges to `main`)*  
> **Target Branch:** `feat/phase-4a-daily-breakfast-and-school-lunch-cards`  
> **Recommended Devin Model:** Lite *(clean relational overrides, shopping-list scaling integration, and compact 2-line card footer)*  
> **Prerequisites:** `UX3-C` merged (`main` at Alembic `0016`)  
> **Reference Docs:** `AGENTS.md`, `docs/03-phased-roadmap.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

---

## 1. Objective

Surface lightweight, lower-priority **Breakfast** and **Kids' School Lunch** summaries at the bottom of every day's card on **This Week**—while keeping **Dinner** front and center—and wire both cleanly into the weekly **Shopping List** (`ADR-0015`):
1. **Per-Day Breakfast (`options` OR `prepared meal`):**
   - Automatically displays the household's active `breakfast` routine for that weekday (e.g., `Cereal · Oatmeal · Yogurt & Granola`) with zero weekly re-entry.
   - Allows overriding any day via a compact inline popover to either custom quick options text OR a linked prepared `Meal` (e.g., *Breakfast Casserole* from the Meals library), whose ingredients automatically flow into this week's Shopping List!
2. **Per-Day Per-Kid School Lunches (`pack` ↔ `school_plus_snacks` ↔ `off`):**
   - On school weekdays (Mon–Fri, hidden on weekends unless overridden), shows compact 1-tap pills per child in `household_people` (`role == "kid"`), cycling cleanly between:
     - **`Pack`** *(sandwiches + snacks from home)*
     - **`School + snacks`** *(cafeteria lunch + snacks from home)*
     - **`Off`** *(holiday / snow day / home)*
   - Adds `item_role: Literal["main", "snack"]` (default `"main"`) to `routine_meal_items` so flipping a child from `Pack` to `School + snacks` on Tuesday & Friday **automatically scales `main` items** (e.g., 5 wraps → 3 wraps) while **preserving `snack` items** across all 5 school days on the Shopping List!
3. **Zero Clutter When Unused:**
   - Replaces the detached top-level `Breakfasts & School Lunches` strip on This Week with the crisp 2-line card footer.
   - Adds an app-wide `show_breakfast_lunch_on_week: bool = True` toggle in `households.settings_json` (Settings) and automatically hides empty footer rows for dinner-only households.

### Explicit Non-Goals (Out of Scope for Phase 4A)
- Do **NOT** implement Pixabay meal photography (Phase 4B), Receipt scanning (Phase 4C), School lunch calendar PDF/image import (Phase 4D — though Phase 4D will attach cafeteria menu strings directly into this footer!), or DAKboard feeds (Phase 4E).
- Do **NOT** run AI/LLM meal generation over breakfasts or school lunches.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0017_daily_breakfast_and_lunch_overrides.py`
- `revision = "0017"`, `down_revision = "0016"`.
- Register all new SQLAlchemy models in `backend/alembic/env.py`.
- `upgrade()`:
  1. Add column **`item_role`** to **`routine_meal_items`** (`backend/app/routines/models.py`):
     - `item_role: String(16)`, not null, server default `'main'` *(`"main"` | `"snack"` — lets school-lunch shopping scaling distinguish packed main items from snacks-from-home!).*
  2. Create table **`meal_plan_day_breakfasts`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/planner/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `meal_plan_id`: `UUID`, FK → `meal_plans.id` (`ON DELETE CASCADE`), not null, indexed
     - `day_of_week`: `Integer`, not null (`0..6`)
     - `mode`: `String(24)`, not null, server default `'options'` *(`"options"` | `"prepared_meal"` | `"skip"`)*
     - `options_text`: `String(240)`, nullable *(e.g. `"Cereal, Oatmeal, Yogurt & Granola"`)*
     - `meal_id`: `UUID`, FK → `meals.id` (`ON DELETE SET NULL`), nullable, indexed *(when `mode == "prepared_meal"`, e.g. Breakfast Casserole)*
     - `UniqueConstraint("meal_plan_id", "day_of_week", name="uq_plan_day_breakfasts_plan_day")`
     - `CheckConstraint("day_of_week >= 0 AND day_of_week <= 6", name="ck_plan_day_breakfasts_day_range")`
  3. Create table **`meal_plan_day_lunches`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/planner/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `meal_plan_id`: `UUID`, FK → `meal_plans.id` (`ON DELETE CASCADE`), not null, indexed
     - `day_of_week`: `Integer`, not null (`0..6`)
     - `person_id`: `UUID`, FK → `household_people.id` (`ON DELETE CASCADE`), nullable, indexed *(null = household-wide fallback when no kids exist in `household_people`)*
     - `mode`: `String(24)`, not null, server default `'pack'` *(`"pack"` | `"school_plus_snacks"` | `"off"`)*
     - `notes`: `String(200)`, nullable
     - Partial unique indexes:
       - `uq_plan_day_lunches_plan_day_person` (`unique=True`) on `(meal_plan_id, day_of_week, person_id)` `WHERE person_id IS NOT NULL`
       - `uq_plan_day_lunches_plan_day_default` (`unique=True`) on `(meal_plan_id, day_of_week)` `WHERE person_id IS NULL`
     - `CheckConstraint("day_of_week >= 0 AND day_of_week <= 6", name="ck_plan_day_lunches_day_range")`
- `downgrade()`:
  - Drop `meal_plan_day_lunches`, drop `meal_plan_day_breakfasts`, and drop `item_role` from `routine_meal_items`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Routine Item Role & Household Visibility Toggle
- Expose `item_role: Literal["main", "snack"] = "main"` on `RoutineItemIn` / `RoutineItemOut` (`backend/app/routines/schemas.py`) and update starter school-lunchbox preset (`backend/app/routines/presets.py`) so `"Apples"`, `"Pretzel snack packs"`, and `"Yogurt tubes"` default to `item_role="snack"` while `"Sliced turkey"` and `"Sandwich bread"` default to `item_role="main"`.
- Add `show_breakfast_lunch_on_week: bool = True` property on `Household` (`settings_json["show_breakfast_lunch_on_week"]`), exposed on `HouseholdOut` and `HouseholdUpdateRequest` (`backend/app/households/`).

### 3.2 Hydrating Per-Day Breakfast & Lunch State on `MealPlanSlotOut` (`backend/app/planner/`)
1. **Schemas (`backend/app/planner/schemas.py`):**
   - `DayBreakfastOut`:
     - `mode: Literal["options", "prepared_meal", "skip"]`
     - `options_text: str | None = None`
     - `meal_id: uuid.UUID | None = None`
     - `meal_title: str | None = None`
     - `is_override: bool = False` *(true if explicitly saved in `meal_plan_day_breakfasts`; false if inherited from active `breakfast` routine!)*
   - `DayPersonLunchOut`:
     - `person_id: uuid.UUID | None`
     - `person_name: str` *(e.g. `"Emma"` or `"School Lunch"` when household-default)*
     - `mode: Literal["pack", "school_plus_snacks", "off"]`
     - `summary: str | None = None` *(short hint from that person's active `school_lunch` routine, e.g. `"Sandwich, apples, pretzels"`)*
     - `is_override: bool = False`
   - Add `breakfast: DayBreakfastOut | None = None` and `lunches: list[DayPersonLunchOut] = Field(default_factory=list)` to `MealPlanSlotOut`.
   - Request schemas:
     - `DayBreakfastUpdateRequest`: `mode: Literal["options", "prepared_meal", "skip"]`, `options_text: str | None = Field(default=None, max_length=240)`, `meal_id: uuid.UUID | None = None` (or `reset_to_default: bool = False` to clear override).
     - `DayLunchUpdateRequest`: `person_id: uuid.UUID | None = None`, `mode: Literal["pack", "school_plus_snacks", "off"]`, `notes: str | None = Field(default=None, max_length=200)`.
2. **Hydration Rules (`backend/app/planner/service.py`):**
   - Load active `RoutineMealTemplate` rows (`breakfast` & `school_lunch`), active `HouseholdPerson` kids (`role == "kid"`), `MealPlanDayBreakfast`, and `MealPlanDayLunch` rows in batched queries scoped to `ctx.household_id`.
   - For each day (`0..6`):
     - **Breakfast:** If an explicit `MealPlanDayBreakfast` row exists, return it (`is_override=True`). Else if any active `breakfast` routine includes `day` in `active_days`, synthesize `DayBreakfastOut(mode="options", options_text=<concise joined routine title/items>, is_override=False)`. Else `None`.
     - **Lunches:** Only populate on school weekdays (`1..5`) OR days that have an active `school_lunch` routine / explicit `MealPlanDayLunch` override:
       - If active kids (`role == "kid"`) exist in `household_people`: emit one `DayPersonLunchOut` per kid (using their explicit `MealPlanDayLunch` override if saved, else defaulting to `"pack"` when an active `school_lunch` routine covers that kid/household on that day, or `"pack"` on Mon–Fri if any kid exists and `show_breakfast_lunch_on_week` is true!).
       - If no kids exist in `household_people` but an active `school_lunch` routine covers that day: emit one household-level `DayPersonLunchOut(person_id=None, person_name="Lunch", mode=override_or_pack)`.
3. **Endpoints (`backend/app/planner/router.py`):**
   - `PUT /api/v1/meal-plans/{plan_id}/days/{day_of_week}/breakfast` (`DayBreakfastUpdateRequest`) → validates `day_of_week` in `0..6`, validates `meal_id` belongs to `ctx.household_id` when `mode == "prepared_meal"`, upserts (or deletes when `reset_to_default=True`), and returns hydrated `MealPlanSlotOut`.
   - `PUT /api/v1/meal-plans/{plan_id}/days/{day_of_week}/lunch` (`DayLunchUpdateRequest`) → validates `day_of_week` in `0..6`, validates `person_id` belongs to `ctx.household_id` when provided, upserts `MealPlanDayLunch`, and returns hydrated `MealPlanSlotOut`.

### 3.3 Shopping List Integration (`backend/app/shopping/router.py`)
When `POST /api/v1/shopping-lists/generate` runs for a `plan`:
1. **Prepared Breakfast Meals:** Load all `MealPlanDayBreakfast` rows on `plan.id` where `mode == "prepared_meal"` and `meal_id IS NOT NULL` → include their `MealIngredient` rows in `inputs` (tagged `source_type="meal"`, `meal_id=meal.id`, participating in `grocery_merge_key` dedup and product memory cleanly!).
2. **Scaled School-Lunch Quantities (`main` vs. `snack`):**
   - Load `MealPlanDayLunch` overrides for `plan.id`.
   - For each active `school_lunch` routine template:
     - Determine effective `pack_days` (count of `template.active_days` where the template's `person_id` — or household default — has effective mode `"pack"`) and `school_snack_days` (count of `template.active_days` where mode is `"school_plus_snacks"`).
     - For `item_role == "main"`:
       - If `pack_days == 0`: skip adding this main item for the week!
       - If `item.per_occurrence` is `True`: multiply quantity by `pack_days`.
       - If `item.per_occurrence` is `False` (weekly package, e.g., `1 loaf bread`): include once as long as `pack_days > 0`!
     - For `item_role == "snack"`:
       - Effective snack days = `pack_days + school_snack_days`.
       - If effective snack days == 0: skip!
       - If `item.per_occurrence` is `True`: multiply quantity by `pack_days + school_snack_days`.
       - If `item.per_occurrence` is `False`: include once as long as `pack_days + school_snack_days > 0`!
   - If a breakfast day is overridden to `mode == "prepared_meal"` or `"skip"`, decrement active days for any `per_occurrence=True` `breakfast` routine items accordingly!

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Quiet 2-Line Footer on This Week Cards (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - Remove the detached top-level `Breakfasts & School Lunches` summary bar (replaced cleanly by the per-day footer!).
   - When `session.household.show_breakfast_lunch_on_week` is `true` and the slot has `breakfast` or `lunches.length > 0` (or on planned weekday cards when the household has routines/kids):
     - Render a compact, visually quiet footer at the bottom of the card (`mt-auto border-t border-stone-200/70 pt-2.5 text-xs dark:border-stone-800`):
       - **Line 1 (`☀ Breakfast`):** Shows truncated `options_text` or linked `meal_title` (clicking `meal_title` navigates to `/meals/{meal_id}` with `Back to This Week`), plus a subtle pencil/edit icon (`✎`) opening a compact inline popover right inside the card:
         - Mode tabs: `Quick Options` (text input) | `Prepared Meal` (select from saved Meals) | `Skip` (+ `Reset to default` link when overridden).
       - **Line 2 (`🎒 Lunches`, shown when `slot.lunches.length > 0`):** Renders compact 1-tap pill buttons per kid, e.g. `Emma: Pack`, `Leo: School + snacks`:
         - Clicking a kid's pill cycles `pack -> school_plus_snacks -> off -> pack` via `PUT /api/v1/meal-plans/{plan.id}/days/{day}/lunch` with optimistic/instant visual feedback!
         - Hover `title` displays the routine summary (e.g., `"Pack: Sliced turkey, bread, apples, pretzels"` vs. `"School lunch + snacks from home"`).
3. **Routine Item Role Selector (`frontend/src/components/RoutinesManager.tsx`):**
   - On `school_lunch` routine items, show a compact toggle/select: **`Main (Pack only)`** vs **`Snack (Pack & School)`** so parents can easily tag snacks-from-home.
4. **Settings Visibility Toggle (`frontend/src/pages/SettingsPage.tsx`):**
   - Add a clean toggle next to `Enable Kid Fork notes`: **`Show Breakfast & School Lunch on This Week`**.

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Per-Day Breakfast & Lunch Overrides:** `PUT /breakfast` and `PUT /lunch` enforce `household_id` scoping (reject cross-tenant `meal_id` / `person_id` with `400`/`404`), hydrate on `GET /api/v1/meal-plans/current`, and `reset_to_default=True` falls back cleanly to active routines.
2. **Prepared Breakfast → Shopping List:** Assigning `"Breakfast Casserole"` (`mode="prepared_meal"`) on Sunday merges its `MealIngredient`s into `POST /api/v1/shopping-lists/generate`.
3. **School-Lunch `main` vs. `snack` Scaling:**
   - Kid `"Emma"` has a Mon–Fri `school_lunch` routine with `"Turkey wrap"` (`qty=1, per_occurrence=True, item_role="main"`) and `"Apple"` (`qty=1, per_occurrence=True, item_role="snack"`).
   - Flipping Emma to `"school_plus_snacks"` on Tue & Fri and `"off"` on Wed generates **`2` Turkey wraps** (`Mon, Thu`) and **`4` Apples** (`Mon, Tue, Thu, Fri`) on `POST /api/v1/shopping-lists/generate`!
   - Flipping Emma to `"school_plus_snacks"` all 5 days omits `"Sandwich bread"` (`item_role="main", per_occurrence=False`) while still including `"Yogurt tubes"` (`item_role="snack", per_occurrence=False`).
4. **Alembic Migration `0017`:** Upgrades and downgrades cleanly (`0016` <-> `0017`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `WeeklyPlanSection` test: renders compact Breakfast & per-kid Lunch footer at the bottom of a weekday card, cycles `Emma: Pack` → `Emma: School + snacks` on click via `PUT /lunch`, allows assigning a prepared breakfast meal via `PUT /breakfast`, and hides the footer cleanly when `show_breakfast_lunch_on_week` is `false`.
- `RoutinesManager` test: displays and saves `Main` vs `Snack` `item_role` on school-lunch items.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
