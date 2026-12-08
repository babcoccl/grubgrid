# Spec: Phase 3B — Kitchen Appliances & Day-of-Week Time / Pre-Prep Schedules

> **Spec ID:** `PHASE-3B`  
> **Status:** Ready for Devin.ai *(run after `PHASE-3A` merges)*  
> **Target Branch:** `feat/phase-3b-appliances-and-weekly-schedule`  
> **Recommended Devin Model:** Higher *(planner scoring/constraint enforcement, day-of-week active-time budgets, appliance matching, and pre-prep reminder synthesis)*  
> **Prerequisites:** `PHASE-3A` merged (`main` at Alembic `0012`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/03-phased-roadmap.md`, `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

---

## 1. Objective

Give SupperGrid real-world weeknight awareness of **what cooking equipment the kitchen owns** and **how much time each night of the week actually allows**:
1. **Kitchen Appliance Inventory:** Household selects which appliances they own from a canonical preset catalog (`oven`, `stovetop`, `air_fryer`, `instant_pot`, `slow_cooker`, `grill`, `sheet_pan`, `microwave`, `smoker`, `blender_food_processor`, `rice_cooker`), stored in normalized form and used to guide meal enrichment, autonomous recipe discovery queries, and weekly meal selection (never suggesting an Instant Pot meal if the household doesn't own an Instant Pot!).
2. **Day-of-Week Time & Rhythm Schedule (`household_day_schedules`):** Configure per-weekday cooking rhythms (`0=Sun`..`6=Sat`), including:
   - `max_active_minutes` (e.g., `30` on busy Tuesday/Thursday soccer nights, `60` on Sunday)
   - `default_slot_type` (`"planned_meal"` | `"leftovers"` | `"eat_out"` | `"skip"`)
   - `preferred_appliances` (e.g., `["slow_cooker", "instant_pot"]` on Wednesday)
   - `allow_pre_prep` (`bool`, default `True` — whether morning or night-before prep is helpful for that day)
   - `schedule_label` (optional human note, e.g., `"Soccer practice"`, `"Late work night"`, `"Relaxed Sunday"`)
3. **Schedule-Aware Staged Planner (`backend/app/planner/engine.py`):**
   - Stage 1 pre-computes which favorites fit each day's time budget and owned appliances.
   - Stage 2 autonomous discovery incorporates preferred/owned appliances when relevant (e.g., `"easy slow cooker dinner..."` or `"quick 30 minute air fryer..."`).
   - Stage 3 prompt receives the exact day-by-day time budgets, schedule labels, and owned appliances; Stage 4 validates slot budgets and appends helpful non-blocking time warnings if a chosen meal exceeds a night's `max_active_minutes`.
4. **Unified "Pre-Prep Reminders" Strip on This Week:**
   - Derive and surface a crisp, scannable weekly **Pre-Prep Checklist** on This Week whenever planned meals have `custom_pre_prep_notes` or `meal.pre_prep_notes` (e.g., *"For Tuesday (Slow Cooker Pulled Pork): Season pork & load fridge insert Monday night"*).

### Explicit Non-Goals (Out of Scope for Phase 3B)
- Do **NOT** implement Rotating Breakfasts / School Lunches (Phase 3C).
- Do **NOT** implement Instacart IDP or store cart-integration badges (Phase 3D).
- Do **NOT** add push notifications / SMS / email calendar reminders yet (Phase 4 `.ics` feeds cover calendar reminders).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0013_appliances_and_weekly_schedule.py`
- `revision = "0013"`, `down_revision = "0012"`.
- Register all new models in `backend/alembic/env.py`.
- `upgrade()`:
  1. Add column **`appliances`** to **`households`** (`backend/app/households/models.py`):
     - `appliances`: `JSONB`, not null, server default `'["oven", "stovetop", "sheet_pan", "microwave"]'::jsonb` *(sensible default baseline kitchen so existing households immediately work without setup friction!)*
  2. Create table **`household_day_schedules`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/households/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `day_of_week`: `Integer`, not null *(`0=Sunday` through `6=Saturday`)*
     - `default_slot_type`: `String(24)`, not null, server default `'planned_meal'` *(`"planned_meal"` | `"leftovers"` | `"eat_out"` | `"skip"`)*
     - `max_active_minutes`: `Integer`, nullable *(null = no limit; e.g., `25`, `30`, `45`, `60`)*
     - `preferred_appliances`: `JSONB`, not null, server default `'[]'::jsonb`
     - `allow_pre_prep`: `Boolean`, not null, server default `true`
     - `schedule_label`: `String(80)`, nullable *(e.g. `"Soccer night"`)*
     - `UniqueConstraint("household_id", "day_of_week", name="uq_household_day_schedules_household_day")`
     - `CheckConstraint("day_of_week >= 0 AND day_of_week <= 6", name="ck_household_day_schedules_day_range")`
- `downgrade()`:
  - Drop `household_day_schedules` and drop `appliances` from `households`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Canonical Appliance Catalog & Schedule API (`backend/app/households/`)
1. Define canonical `APPLIANCE_CATALOG` in `backend/app/households/presets.py`:
   - `oven` (`"Oven"`), `stovetop` (`"Stovetop / Range"`), `sheet_pan` (`"Sheet Pan"`), `microwave` (`"Microwave"`), `air_fryer` (`"Air Fryer"`), `instant_pot` (`"Instant Pot / Pressure Cooker"`), `slow_cooker` (`"Slow Cooker / Crock-Pot"`), `grill` (`"Outdoor Grill"`), `smoker` (`"Smoker"`), `rice_cooker` (`"Rice Cooker"`), `dutch_oven` (`"Dutch Oven"`), `skillet_cast_iron` (`"Cast-Iron / Skillet"`).
2. Expose `GET /api/v1/households/appliances/catalog` → returns `list[AppliancePresetOut]` (`slug`, `label`, `category`).
3. Extend `HouseholdOut` and `HouseholdUpdateRequest` with `appliances: list[str]` (validated against canonical slugs + sanitized lowercase custom slugs up to 40 chars).
4. Weekly Schedule CRUD on `households_router`:
   - `GET /api/v1/households/schedule` → returns all 7 days (`0..6`) as `list[DayScheduleOut]` (filling sensible virtual defaults for any unconfigured days without requiring rows to pre-exist: Mon–Fri `planned_meal`, Sun/Sat `skip`, `max_active_minutes=None`, `preferred_appliances=[]`, `allow_pre_prep=True`, `schedule_label=None`).
   - `PUT /api/v1/households/schedule` (`WeeklyScheduleUpdateRequest` with `days: list[DayScheduleUpsert]`, validating unique `day_of_week` in `0..6` and `max_active_minutes` in `10..240` if set) → upserts all supplied days in one transaction for `ctx.household_id` and returns the 7-day `list[DayScheduleOut]`.

### 3.2 Appliance-Aware Enrichment & Schedule-Aware Planner (`backend/app/meals/enrichment.py` + `backend/app/planner/`)
1. **Meal Enrichment Tag Normalization (`backend/app/meals/enrichment.py`):**
   - Update enrichment prompt to encourage canonical appliance slugs inside `tags.cooking_methods` (e.g., `air_fryer`, `instant_pot`, `slow_cooker`, `grill`, `oven`, `stovetop`, `sheet_pan`) and normalize common aliases (`"crockpot"`/`"crock pot"` → `"slow_cooker"`, `"air fryer"` → `"air_fryer"`, `"pressure cooker"` → `"instant_pot"`, `"sheet pan"` → `"sheet_pan"`).
2. **Schedule-Aware `allocate_slot_types()` (`backend/app/planner/engine.py`):**
   - Load `household_day_schedules` inside `load_planner_context()` and attach `day_schedules: dict[int, DayScheduleConfig]` + `appliances: list[str]` onto `PlannerContext`.
   - When the user generates a plan **without** explicit `data.days` or `data.slot_overrides` AND the household has saved `household_day_schedules`, respect the saved `default_slot_type` for each weekday (falling back to existing `DEFAULT_DAY_PRIORITY` + `default_dinners_per_week` behavior when no custom schedule rows exist—so existing tests and new households behave identically!).
3. **Appliance Compatibility & Time-Budget Filtering/Hints (`backend/app/planner/engine.py`):**
   - Add pure helper `meal_requires_unowned_appliance(meal_tags, owned_appliances) -> list[str]`:
     - Only flag **specialized appliances** (`air_fryer`, `instant_pot`, `slow_cooker`, `grill`, `smoker`, `rice_cooker`) when listed in `meal.tags["cooking_methods"]` and NOT present in `household.appliances`. (Never penalize untagged meals or basic `oven`/`stovetop`/`sheet_pan` meals.)
   - In Stage 1 (`load_planner_context`), annotate eligible favorites in `_meal_prompt_lines()` with `methods=...`, `total_minutes=...`, and `has_pre_prep=yes/no`.
   - In Stage 2 (`_search_queries()`), if any planned night has a `preferred_appliances` entry (e.g. `slow_cooker` or `air_fryer`) that the household owns, bias one discovery query toward that appliance + top sale ingredient (e.g. `"easy family slow cooker dinner chicken recipe"`).
   - In Stage 3 (`_weekly_prompt()` and `_reroll_prompt()`):
     - Add `[KITCHEN APPLIANCES OWNED]` section instructing the LLM: *"Only pick or propose recipes that can be cooked with the owned appliances above; avoid requiring unowned specialized appliances."*
     - Add `[DAY-OF-WEEK TIME BUDGETS & RHYTHM]` section listing every planned day's `max_active_minutes`, `preferred_appliances`, `allow_pre_prep`, and `schedule_label` (e.g., `- 2=Tuesday: max_active_minutes=30, preferred_appliances=air_fryer, label='Soccer practice'`).
   - In Stage 4 (`_resolve_weekly_choices()`):
     - Compute active time estimate `(meal.prep_minutes or 0) + (meal.cook_minutes or 0)` (or `prep_minutes` for slow-cooker/hands-off meals where `slow_cooker` is in `cooking_methods`!).
     - If a chosen meal exceeds that day's `max_active_minutes` (or requires an unowned specialized appliance), append a clear, helpful non-blocking string to `plan.generation_summary["warnings"]` (never dropping the slot blank!).
4. **Pre-Prep Reminders in Hydrated Plan (`backend/app/planner/schemas.py` + `backend/app/planner/service.py`):**
   - Add `PrePrepReminderOut` (`slot_id`, `day_of_week`, `slot_date`, `meal_title`, `note`, `schedule_label`) and `pre_prep_reminders: list[PrePrepReminderOut] = Field(default_factory=list)` to `MealPlanOut`.
   - Populate automatically in `hydrate_plan()` from every `planned_meal` slot that has a non-empty `custom_pre_prep_notes` or `meal.pre_prep_notes`, ordered chronologically by `day_of_week`.
   - Also expose `max_active_minutes: int | None` and `schedule_label: str | None` on `MealPlanSlotOut` so the UI can show subtle day rhythm badges (e.g. `Soccer night · ≤30m`).

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Kitchen Appliances & Weekly Rhythm Settings (`frontend/src/pages/SettingsPage.tsx`):**
   - **Kitchen Appliances Card:** Toggleable Warm Kitchen pill chips for the canonical appliance catalog (`Oven`, `Stovetop`, `Air Fryer`, `Instant Pot`, `Slow Cooker`, `Grill`, `Smoker`, `Sheet Pan`, etc.) saving via `PATCH /api/v1/households/current`.
   - **Weekly Cooking Schedule Card:** Clean 7-row compact grid (`Sun`–`Sat`) where each row lets the user set:
     - Default night type (`Dinner`, `Leftovers`, `Eat Out`, `Skip`)
     - Max active cook time (`Any`, `20 min`, `30 min`, `45 min`, `60 min`, `90 min`)
     - Optional preferred appliance chip (`Air Fryer`, `Slow Cooker`, `Instant Pot`, `Grill`, etc. filtered to owned appliances!)
     - Optional short label (`"Soccer night"`, `"Late meeting"`)
     - Single `Save Schedule` button calling `PUT /api/v1/households/schedule`.
3. **This Week Pre-Prep Strip & Day Rhythm Chips (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - If `plan.pre_prep_reminders.length > 0`, render a clean, collapsible Warm Kitchen **Pre-Prep Ahead** strip above or alongside the dinner list summarizing each night's prep-ahead note (zero visual clutter when empty!).
   - On any day card with a configured `schedule_label` or `max_active_minutes`, show a subtle muted chip in the day header (e.g., `Soccer night · ≤30m`).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Appliances & Schedule CRUD:** `GET /api/v1/households/appliances/catalog`, `PATCH /api/v1/households/current` (`appliances`), and `GET / PUT /api/v1/households/schedule` validate inputs, persist per household, and isolate tenants cleanly.
2. **Schedule-Aware Slot Allocation:** When a household configures Wednesday as `leftovers` and Tuesday as `planned_meal`, calling `POST /api/v1/meal-plans/generate` without explicit `slot_overrides` produces `leftovers` on Wednesday automatically (while explicit request `slot_overrides` still win).
3. **Appliance & Time Budget Prompts + Stage 4 Warnings:**
   - Planner prompt includes `[KITCHEN APPLIANCES OWNED]` and `[DAY-OF-WEEK TIME BUDGETS & RHYTHM]`.
   - If a planned Tuesday meal takes 60 min active when Tuesday's `max_active_minutes=30`, `generation_summary.warnings` records a clear warning (while preserving the slot).
   - A slow-cooker meal with `prep_minutes=15, cook_minutes=360` and `cooking_methods=["slow_cooker"]` evaluates active time as `15` min (does NOT falsely warn against a `30` min weeknight budget!).
   - A meal tagged `instant_pot` warns when household does not own `instant_pot`, and does not warn when `instant_pot` is owned.
4. **Pre-Prep Reminders Hydration:** `GET /api/v1/meal-plans/current` returns `pre_prep_reminders` ordered by `day_of_week`, preferring `slot.custom_pre_prep_notes` over `meal.pre_prep_notes`.
5. **Alembic Migration:** `0013` upgrades and downgrades cleanly (`0012` <-> `0013`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `SettingsPage` test: toggles appliances (`air_fryer`, `slow_cooker`) and saves a 7-day schedule with Tuesday `30 min` + `"Soccer night"`.
- `WeeklyPlanSection` test: renders the **Pre-Prep Ahead** strip when `pre_prep_reminders` is populated and renders subtle day rhythm chips (`Soccer night · ≤30m`), hiding both cleanly when absent.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
