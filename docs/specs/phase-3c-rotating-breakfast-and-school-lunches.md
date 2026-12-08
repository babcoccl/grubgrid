# Spec: Phase 3C — Lightweight Rotating Breakfast & School-Lunch Planner

> **Spec ID:** `PHASE-3C`  
> **Status:** Ready for Devin.ai *(run after `PHASE-3B` merges)*  
> **Target Branch:** `feat/phase-3c-rotating-breakfast-and-school-lunches`  
> **Recommended Devin Model:** Lite *(clean relational templates, shopping list expansion/merge, and compact tab + summary UI)*  
> **Prerequisites:** `PHASE-3B` merged (`main` at Alembic `0013`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/03-phased-roadmap.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

---

## 1. Objective

Add an intentionally **lightweight, low-friction** Breakfast & School-Lunch routine planner whose primary job is keeping recurring daytime items (e.g., *"Breakfast cereal — Frosted Flakes"*, per-child school lunchbox items) organized and automatically merged into the weekly shopping list (`ADR-0013`):
1. **Routine Meal Templates (`routine_meal_templates` + `routine_meal_items`):**
   - Lightweight repeating weekly templates tagged as `"breakfast"` or `"school_lunch"`, optionally assigned to a specific household member (`person_id` → `household_people.id`) to display clear **per-person indicators** (e.g., `Emma · School Lunch · Mon–Fri`, `Whole Household · Breakfast · Mon–Fri`).
   - Each item specifies whether its quantity is **per week** (e.g., `1 box Breakfast cereal — Frosted Flakes`) or **per active day** (e.g., `1 apple × 5 days = 5 apples`).
   - Include a lightweight JSONB metadata slot (`external_calendar_meta`) on templates so Phase 4's stretch goal (**school lunch calendar / newsletter scraping**) can attach day-by-day hot-lunch overrides later without a disruptive schema rewrite.
2. **Automatic Shopping List Merge (`POST /api/v1/shopping-lists/generate`):**
   - Expand active routine templates into the weekly shopping list (`include_routines: bool = True`), aggregating matching canonical ingredients alongside dinner ingredients and pantry staples—and automatically resolving **Household Product Memory** (`household_product_links` from `PHASE-2D`)!
3. **Zero-Clutter UI:**
   - Manage templates cleanly inside a second tab on **`/staples`** (`Pantry Staples | Breakfasts & School Lunches`) with fast starter quick-picks (preserving the 5-tab mobile bottom navigation!).
   - Show only a compact, collapsible **"Breakfasts & School Lunches"** summary strip on This Week with per-person badges—never bloating the dinner view into 21 heavy meal cards.

### Explicit Non-Goals (Out of Scope for Phase 3C)
- Do **NOT** scrape or import external school lunch calendars/PDF newsletters yet (explicitly deferred as a Phase 4 stretch goal per `ADR-0013`).
- Do **NOT** run AI/LLM meal generation over breakfasts or school lunches (keep them fast, predictable, user-controlled templates).
- Do **NOT** implement Instacart IDP or store digital-cart badges (Phase 3D).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0014_rotating_breakfast_and_school_lunches.py`
- `revision = "0014"`, `down_revision = "0013"`.
- Ensure all new SQLAlchemy models are registered on `Base.metadata` and imported in `backend/alembic/env.py`.
- `upgrade()`:
  1. Create table **`routine_meal_templates`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/routines/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `period`: `String(24)`, not null *(`"breakfast"` | `"school_lunch"`)*
     - `title`: `String(120)`, not null *(e.g. `"Weekday Cereal & Fruit"`, `"Emma's School Lunchbox"`)*
     - `person_id`: `UUID`, FK → `household_people.id` (`ON DELETE SET NULL`), nullable, indexed *(null = whole household)*
     - `active_days`: `JSONB`, not null, server default `'[1, 2, 3, 4, 5]'::jsonb` *(sorted unique day ints `0=Sun..6=Sat`)*
     - `is_active`: `Boolean`, not null, server default `true`
     - `notes`: `Text`, nullable *(e.g. `"Hot lunch on Fridays; skip packing"`)*
     - `external_calendar_meta`: `JSONB`, not null, server default `'{}'::jsonb` *(Phase 4 extension hook for school lunch calendar feeds)*
     - `sort_order`: `Integer`, not null, server default `'0'`
     - Index `ix_routine_templates_household_active` on `(household_id, is_active, period)`.
  2. Create table **`routine_meal_items`** (multi-tenant `TenantMixin`, `Base` in `backend/app/routines/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `template_id`: `UUID`, FK → `routine_meal_templates.id` (`ON DELETE CASCADE`), not null, indexed
     - `canonical_name`: `String(160)`, not null
     - `display_name`: `String(200)`, not null *(e.g. `"Breakfast cereal — Frosted Flakes"`)*
     - `quantity`: `Numeric(10, 2)`, nullable
     - `unit`: `String(32)`, nullable
     - `category`: `String(32)`, not null, server default `'other'`
     - `default_store_id`: `UUID`, FK → `household_stores.id` (`ON DELETE SET NULL`), nullable, indexed
     - `per_occurrence`: `Boolean`, not null, server default `false` *(`false` = once per week; `true` = multiplied by `len(template.active_days)`)*
     - `sort_order`: `Integer`, not null, server default `'0'`
  3. Add nullable column **`source_routine_titles: JSONB`** (not null, server default `'[]'::jsonb`) to **`shopping_list_items`** (`backend/app/shopping/models.py`) so items sourced from breakfast/school-lunch routines show clear provenance (e.g., `Routine: Emma's School Lunchbox`).
- `downgrade()`:
  - Drop `source_routine_titles` from `shopping_list_items`, drop `routine_meal_items`, and drop `routine_meal_templates`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Routines Domain Module (`backend/app/routines/`)
Create `backend/app/routines/{__init__,models,presets,schemas,router}.py` and mount `routines_router` at `/api/v1/routines` in `backend/app/main.py`:

- **Starter Quick-Pick Presets (`backend/app/routines/presets.py`):**
  1. `weekday-cereal`: `"Weekday Cereal & Fruit"` (`period="breakfast"`, `active_days=[1,2,3,4,5]`, items: `"Breakfast cereal — Frosted Flakes"` `1 box` weekly, `"Milk"` `1 gallon` weekly, `"Bananas"` `1 bunch` weekly)
  2. `weekend-breakfast`: `"Weekend Pancakes & Eggs"` (`period="breakfast"`, `active_days=[0,6]`, items: `"Pancake mix"` `1 box` weekly, `"Eggs"` `1 dozen` weekly, `"Bacon"` `1 pack` weekly)
  3. `school-lunchbox`: `"School Lunchbox"` (`period="school_lunch"`, `active_days=[1,2,3,4,5]`, items: `"Sliced turkey"` `1 lb` weekly, `"Sandwich bread"` `1 loaf` weekly, `"Apples"` `1 count` `per_occurrence=True`, `"Pretzel snack packs"` `1 pack` `per_occurrence=True`, `"Yogurt tubes"` `1 box` weekly)
- **Schemas (`backend/app/routines/schemas.py`):**
  - `RoutinePeriod = Literal["breakfast", "school_lunch"]`
  - `RoutineItemIn`: `display_name` (1..200), `quantity` (nullable, > 0 if set), `unit` (nullable, max 32), `category` (default `"other"`), `default_store_id` (nullable UUID), `per_occurrence` (default `False`).
  - `RoutineTemplateCreateRequest`: `period`, `title` (1..120), `person_id` (nullable UUID), `active_days` (list of ints `0..6`, deduplicated & sorted, non-empty), `is_active` (default `True`), `notes` (nullable, max 500), `items: list[RoutineItemIn] = Field(default_factory=list)`.
  - `RoutineTemplateUpdateRequest`: all fields optional (when `items` is provided, atomically replaces template items).
  - `RoutineTemplateOut`: includes `person_name: str | None`, `person_role: str | None`, hydrated `items: list[RoutineItemOut]` (with `store_name`, `store_slug`), and `active_days`.
- **Endpoints (`backend/app/routines/router.py`):**
  - `GET /api/v1/routines/presets` → returns starter preset templates.
  - `GET /api/v1/routines` (optional query `period`, `active_only: bool = False`) → lists household routine templates with hydrated items & `person_name`, strictly scoped by `ctx.household_id`.
  - `POST /api/v1/routines` (`201 Created`) → validates `person_id` belongs to `ctx.household_id` (if set) and every item's `default_store_id` belongs to `ctx.household_id` (if set), canonicalizes item names via `canonicalize()`, persists template + items.
  - `PATCH /api/v1/routines/{template_id}` → tenant-scoped partial update / toggle `is_active` / replace items.
  - `DELETE /api/v1/routines/{template_id}` (`204 No Content`) → tenant-scoped delete (cascades items).

### 3.2 Shopping List Synthesis Integration (`backend/app/shopping/`)
1. Extend `IngredientInput` and `AggregatedItem` in `backend/app/shopping/aggregator.py`:
   - Add `routine_title: str | None = None` on `IngredientInput` and `source_routine_titles: list[str] = field(default_factory=list)` on `AggregatedItem`.
   - Preserve `source_type` priority cleanly: `"meal"` if any entry is `"meal"`, else `"routine"` if any entry is `"routine"`, else `"staple"`.
   - Deduplicate `source_routine_titles` in order.
2. Extend `ShoppingListGenerateRequest` (`backend/app/shopping/schemas.py`) with `include_routines: bool = True` and `ShoppingListItemOut` with `source_routine_titles: list[str] = Field(default_factory=list)`.
3. In `POST /api/v1/shopping-lists/generate` (`backend/app/shopping/router.py`):
   - When `data.include_routines` is `True`, load all `RoutineMealTemplate` rows where `household_id == ctx.household_id` and `is_active.is_(True)` along with their `RoutineMealItem` rows (and optional `HouseholdPerson.name` for readable labels like `"Emma's School Lunchbox"`).
   - For each `RoutineMealItem`:
     - Effective quantity: `float(item.quantity) * max(1, len(template.active_days))` when `item.per_occurrence` is `True` and `item.quantity is not None`; else `float(item.quantity)` if not None else `None`.
     - Append `IngredientInput(..., source_type="routine", routine_title=label, default_store_id=item.default_store_id)` to `inputs`.
   - Existing `household_product_links` resolution (from `PHASE-2D`) runs automatically over all aggregated items—so routine items like `"Breakfast cereal — Frosted Flakes"` inherit saved store product URLs with zero extra logic!
   - Also allow `allow_staples_only=True` shopping list generation to include active routines so households can generate a list from staples + routines even before locking dinners.

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Breakfasts & School Lunches Tab (`frontend/src/pages/StaplesPage.tsx` + new component `frontend/src/components/RoutinesManager.tsx`):**
   - Add a clean 2-tab pill toggle at the top of `/staples`: **`Pantry Staples`** | **`Breakfasts & Lunches`** (keeps navigation clean without adding a 6th bottom tab!).
   - Inside **Breakfasts & Lunches**:
     - One-click **Quick-Start Presets** bar when starting out (e.g., `+ Weekday Cereal & Fruit`, `+ Kid School Lunchbox`, `+ Weekend Pancakes & Eggs`).
     - Clean cards grouped by **Breakfast** and **School Lunch**, each showing:
       - Clear **per-person badge** (`Emma` / `Leo` / `Whole Household`), weekday chips (`M T W T F`), active/paused toggle, inline item list (with weekly vs. per-day quantity hint), and Edit/Delete actions.
       - Simple modal/inline form to create/edit a routine: `Title`, `Type (Breakfast / School Lunch)`, `For Person` dropdown (`Whole Household` + `household_people`), weekday day pills, `Notes`, and dynamic item rows (`Item name`, `Qty`, `Unit`, `Per week` vs. `Per day`, `Store`, `Category`).
3. **Compact Summary Strip on This Week (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - When active routines exist, show a slim collapsible Warm Kitchen summary bar (e.g., `Breakfasts & School Lunches · 3 active`) listing compact chips like `Emma · School Lunch (Mon–Fri)` and `Household · Weekday Cereal (Mon–Fri)` with a quick `Manage` link to `/staples?tab=routines`. Render nothing when zero routines exist.
4. **Shopping List Provenance (`frontend/src/pages/ShoppingPage.tsx`):**
   - Update `provenance(item)` so items with `source_routine_titles` display cleanly (e.g., `Routine: Emma's School Lunchbox`, or combined `For: Tacos · Routine: Weekday Cereal` when an ingredient like `"Milk"` serves both a dinner and breakfast!).
   - Include a lightweight `Include Breakfasts & Lunches` checkbox next to `Include Staples` when generating/refreshing the list (default checked).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Routines CRUD & Tenant Isolation:** `GET / POST / PATCH / DELETE /api/v1/routines` enforce `household_id` scoping; cross-tenant `person_id` or `default_store_id` is rejected (`400`/`404`).
2. **Per-Week vs. Per-Day Shopping Expansion:**
   - Active `"Emma's School Lunchbox"` (`active_days=[1,2,3,4,5]`) with `"Apples"` (`qty=1, unit="count", per_occurrence=True`) and `"Breakfast cereal — Frosted Flakes"` (`qty=1, unit="box", per_occurrence=False`) generates `5 count` Apples and `1 box` Frosted Flakes on `POST /api/v1/shopping-lists/generate`.
   - Inactive (`is_active=False`) routines are excluded; `include_routines=False` excludes all routines.
   - Overlapping canonical ingredients (e.g., `"Milk"` in both a dinner recipe and a breakfast routine) merge cleanly into one aggregated shopping item carrying both `source_meal_titles` and `source_routine_titles`.
   - Saved `household_product_links` attach automatically to routine items on generation.
3. **Alembic Migration:** `0014` upgrades and downgrades cleanly (`0013` <-> `0014`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `RoutinesManager` / `StaplesPage` test: creates a per-person school lunch routine (e.g., assigned to `"Emma"`) with an item (`"Breakfast cereal — Frosted Flakes"`), displays the per-person badge, and toggles active state.
- `ShoppingPage` test: displays routine provenance (`Routine: Emma's School Lunchbox`) cleanly.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
