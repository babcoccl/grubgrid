# Spec: Phase 1E — Store-Grouped Shopping List, Hannaford Search Links & 1-Tap Meal Feedback

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-1e-shopping-list-feedback`  
> **Recommended Devin Model:** Lite  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0003-flexible-meal-and-kid-fork-model.md`, `docs/adr/0004-grocery-flyers-and-curbside-handoff.md`

---

## 1. Objective

Complete the **Grubgrid Phase 1 MVP** end-to-end weekly family loop:
1. **Deterministic Shopping List Synthesis (`shopping_lists` & `shopping_list_items`):** Combine ingredients from the week's planned dinners with active recurring **School Lunch / Breakfast / Pantry Core** staples, normalize & sum compatible units (preserving mixed units cleanly without data loss), assign items to stores (explicit store → weekly deal store → primary curbside store), annotate weekly deal badges, and preserve manual items + prior check-offs on rebuild.
2. **Low-Friction Shopping & Hannaford To Go Handoff (`/shopping`):** Replace the final Phase 0 placeholder with a mobile-first, store-grouped, aisle-category-sorted shopping list featuring **1-tap "Already Have It"** toggles, check-off mode (`in_cart` / `purchased`), **1-click store search deep-links** (e.g., `hannaford.com/search/product?keyword=...`), and copy-to-clipboard export via `CartExportAdapter`.
3. **1-Tap Post-Meal Feedback Loop (`meal_feedback`):** Allow parents to rate cooked meals (`Loved` / `OK` / `Skip Next Time` / `Never Again` + optional note) right from **"This Week"** (`/`) or `/meals/:mealId`, automatically updating `Meal.avg_rating` and blocking `"never_again"` meals so Phase 1D's planner never suggests them again.

### Explicit Non-Goals (Out of Scope for Phase 1E)
Do **NOT** implement any of the following in this PR:
- No Chrome/Edge browser extension for Hannaford To Go (Phase 2).
- No Instacart Developer Platform API integration (Phase 4).
- No deterministic hidden-ingredient allergen taxonomy engine (Phase 2).
- No per-child/per-member individual ratings (Phase 3 — Phase 1E records household/user feedback).
- No live external HTTP or LLM calls (Phase 1E is 100% deterministic Python + React).

---

## 2. Database Schema & Migration (`backend/`)

### 2.1 Alembic Migration `0006_shopping_and_feedback.py`
- `revision = "0006"`, `down_revision = "0005"`.
- **Important:** Import `app.shopping.models` (and keep `app.meals.models` imported) in `backend/alembic/env.py` AND register the shopping router in `backend/app/main.py` so both Alembic and `backend/tests/conftest.py` (`Base.metadata`) track all tables cleanly.

### 2.2 New Tables

1. **`shopping_lists`** *(in `backend/app/shopping/models.py`, inherits `TenantMixin, TimestampMixin, Base`)*
   - `id: UUID` PK (default `uuid.uuid4`)
   - `household_id: UUID` (from `TenantMixin`)
   - `meal_plan_id: UUID | None` FK → `meal_plans.id` (`ON DELETE SET NULL`), indexed, nullable
   - `title: String(160)` not null
   - `week_start_date: Date` not null
   - `status: String(24)` not null, default `"draft"`, server default `"draft"` (`"draft" | "ready" | "completed"`)
   - `created_at`, `updated_at`
   - Unique constraint: `uq_shopping_lists_household_plan (household_id, meal_plan_id)`
   - Index: `ix_shopping_lists_household_week (household_id, week_start_date)`

2. **`shopping_list_items`** *(in `backend/app/shopping/models.py`, inherits `TenantMixin, TimestampMixin, Base`)*
   - `id: UUID` PK (default `uuid.uuid4`)
   - `household_id: UUID` (from `TenantMixin`)
   - `shopping_list_id: UUID` FK → `shopping_lists.id` (`ON DELETE CASCADE`), indexed, not null
   - `store_id: UUID | None` FK → `household_stores.id` (`ON DELETE SET NULL`), indexed, nullable
   - `canonical_name: String(160)` not null
   - `display_name: String(200)` not null
   - `quantity: Numeric(10, 2)` nullable
   - `unit: String(32)` nullable
   - `quantity_display: String(120)` nullable *(clean human-readable display, e.g., `"2.5 lb"` or `"1 lb + 2 cups"` when units cannot be directly summed)*
   - `category: String(32)` not null, default `"other"`, server default `"other"` *(same 8 canonical categories)*
   - `source_type: String(24)` not null (`"meal" | "staple" | "manual"`)
   - `source_meal_ids: JSONB` not null, default `list`, server default `'[]'::jsonb`
   - `deal_badge: String(160)` nullable *(e.g. `"Hannaford $3.99/lb"`)*
   - `status: String(24)` not null, default `"needed"`, server default `"needed"` (`"needed" | "have_at_home" | "in_cart" | "purchased"`)
   - `preferred_product_url: String(512)` nullable
   - `sort_order: Integer` not null, default `0`, server default `"0"`
   - `created_at`, `updated_at`

3. **`meal_feedback`** *(in `backend/app/meals/models.py`, inherits `TenantMixin, Base`)*
   - `id: UUID` PK (default `uuid.uuid4`)
   - `household_id: UUID` (from `TenantMixin`)
   - `meal_id: UUID` FK → `meals.id` (`ON DELETE CASCADE`), indexed, not null
   - `meal_plan_slot_id: UUID | None` FK → `meal_plan_slots.id` (`ON DELETE SET NULL`), indexed, nullable
   - `user_id: UUID | None` FK → `users.id` (`ON DELETE SET NULL`), nullable
   - `rating: String(24)` not null (`"loved" | "ok" | "skip_for_now" | "never_again"`)
   - `notes: Text` nullable
   - `created_at: DateTime(timezone=True)`, server default `func.now()`, nullable=False
   - Index: `ix_meal_feedback_household_meal (household_id, meal_id)`

---

## 3. Deterministic Shopping List Aggregator (`backend/app/shopping/aggregator.py`)

Pure, deterministic Python logic (zero LLM tokens, thoroughly unit-testable):

### 3.1 Unit Normalization & Quantity Merging
- `normalize_unit(unit: str | None) -> str | None`:
  - Map common synonyms case-insensitively:
    - `lb`, `lbs`, `pound`, `pounds` → `"lb"`
    - `oz`, `ounce`, `ounces` → `"oz"`
    - `cup`, `cups` → `"cup"`
    - `tbsp`, `tablespoon`, `tablespoons` → `"tbsp"`
    - `tsp`, `teaspoon`, `teaspoons` → `"tsp"`
    - `clove`, `cloves` → `"clove"`
    - `pack`, `packs`, `pkg`, `package`, `packages` → `"pack"`
    - `bag`, `bags` → `"bag"`
    - `box`, `boxes` → `"box"`
    - `can`, `cans` → `"can"`
    - `jar`, `jars` → `"jar"`
    - `loaf`, `loaves` → `"loaf"`
    - `dozen`, `doz` → `"dozen"`
    - `gallon`, `gallons`, `gal` → `"gallon"`
    - `bunch`, `bunches` → `"bunch"`
    - `head`, `heads` → `"head"`
    - `bottle`, `bottles` → `"bottle"`
    - `count`, `ct`, `ea`, `each` → `"count"`
  - Preserve unrecognized units trimmed/lowercased.
- Format numbers cleanly (`2.00` → `"2"`, `1.50` → `"1.5"`, `0.25` → `"0.25"`).
- When merging multiple occurrences of the same `canonical_name`:
  - **All quantities numeric & normalized units identical (or all `None`):** sum quantities into `quantity`, set `unit`, and format `quantity_display` (e.g., `"2.5 lb"` or `"3"`).
  - **Multiple distinct units (e.g., `1 lb` + `2 cup`) or mix of quantified & unquantified items:** sum within each unit bucket first, set `quantity = None`, `unit = None`, and join non-empty parts into `quantity_display` (e.g., `"1 lb + 2 cup"`). If no entries have quantities, leave `quantity = None`, `unit = None`, `quantity_display = None`.
  - **Meal + Staple merge:** If an ingredient appears in both planned meals AND active staples, merge into a single row with `source_type = "meal"`, populated `source_meal_ids`, combined quantity, and carry forward `preferred_product_url` from the staple if present!

### 3.2 Store Resolution & Weekly Deal Matching
For each merged item:
1. **Weekly Deal Match:** Check active `StoreDeal` rows for `(household_id, week_start_date)` whose `normalized_ingredient` matches `canonical_name` (exact match first; prefer deals linked in the plan's `matched_deal_ids`, then `is_featured=True`). When matched, format `deal_badge = f"{store.name} {deal.sale_price_text}"` (truncated to 160 chars).
2. **Store Priority Order:**
   1. Explicit `default_store_id` from a matched `PantryStaple` (if set) or `MealIngredient` (if set).
   2. Matched `StoreDeal.store_id` (if a deal matched and no explicit store was set).
   3. Household's primary curbside store (`HouseholdStore.is_primary_curbside == True`, e.g., **Hannaford**).
   4. `None` (*Unassigned*).

### 3.3 Rebuild / Re-Sync Preservation
When `POST /api/v1/shopping-lists/generate` runs on a `MealPlan` that already has a paired `ShoppingList`:
- Serialize on the `ShoppingList` row (`for_update=True`).
- Keep ALL existing `source_type == "manual"` items intact!
- Snapshot prior `(canonical_name -> (status, store_id_override_if_changed))` from existing generated items before replacing generated rows: any rebuilt item matching a prior `canonical_name` retains its previous `status` (`"have_at_home"`, `"in_cart"`, `"purchased"`) so swapping one dinner never loses items the parent already checked off!

---

## 4. `StoreSearchExportAdapter` (`backend/app/adapters/exports/search_links.py`)

Implement `StoreSearchExportAdapter` conforming to `CartExportAdapter` (and keep `StubCartExportAdapter` untouched so Phase 0 `test_adapters.py` stays green):
- Helper `build_item_search_url(display_name: str, search_url_template: str | None, preferred_product_url: str | None = None) -> str | None`:
  - Returns `preferred_product_url` if set (already validated `http(s)`), else `search_url_template.replace("{query}", quote_plus(display_name))` when `search_url_template` is set and valid `http(s)`, else `None`.
- `export_items(self, *, store_name, items, search_url_template=None) -> CartExportResult`:
  - Formats clean copyable lines (e.g., `"- Ground beef (2 lb)"` or `"- Cheese sticks"` when no qty) and generates per-item search links using `quote_plus`.
- Wire `get_cart_export_adapter() -> CartExportAdapter` and `CartExportAdapterDep` in `backend/app/core/deps.py`.

---

## 5. Backend API Specification (`/api/v1`)

### 5.1 Shopping Lists Router (`backend/app/shopping/router.py` at `/api/v1/shopping-lists`)
Every endpoint requires `CurrentContext` and enforces `household_id == ctx.household_id`.

1. **`GET /api/v1/shopping-lists/current`** → `CurrentShoppingListResponse` (`{week_start_date: date, shopping_list: ShoppingListOut | None}`)
   - Query param: `week_start: date | None = None` (defaults to household's current Sunday via `current_week_start()`).
   - Finds the household's latest shopping list for `week_start_date` (preferring the one linked to the week's `MealPlan` if present).
   - Hydrates `ShoppingListOut`:
     - `id`, `meal_plan_id`, `title`, `week_start_date`, `status`, `created_at`, `updated_at`
     - `items: list[ShoppingListItemOut]` — ordered cleanly by store priority (`is_primary_curbside DESC, store.sort_order ASC, store.name ASC, NULLS LAST`), then grocery aisle category order (`produce`, `meat`, `dairy`, `bakery`, `frozen`, `pantry`, `household`, `other`), then `display_name ASC`.
     - Each `ShoppingListItemOut` includes: `id`, `store_id`, `store_name`, `store_slug`, `is_primary_curbside`, `store_search_url` (pre-computed via `build_item_search_url`!), `canonical_name`, `display_name`, `quantity`, `unit`, `quantity_display`, `category`, `source_type`, `source_meal_ids`, `source_meal_titles: list[str]`, `deal_badge`, `status`, `preferred_product_url`, `sort_order`.
     - `counts: ShoppingListCounts` (`needed`, `have_at_home`, `in_cart`, `purchased`, `total`).

2. **`POST /api/v1/shopping-lists/generate`** (`201`) → `ShoppingListOut`
   - Body `ShoppingListGenerateRequest`:
     - `meal_plan_id: UUID | None = None` *(if supplied, verify belongs to `ctx.household_id` → `404` otherwise)*
     - `week_start_date: date | None = None` *(used when `meal_plan_id` is omitted; defaults to current Sunday)*
     - `include_staples: bool = True`
     - `staple_cadences: list[Cadence] = Field(default_factory=lambda: ["weekly", "biweekly"])`
     - `include_optional_ingredients: bool = True`
   - If no matching `MealPlan` exists for the household/week, return `404 Not Found` (`"Generate a meal plan for this week before building a shopping list."`).
   - Runs deterministic aggregator, upserts the paired `ShoppingList` + items (preserving manual items and prior statuses), and returns hydrated `ShoppingListOut`.

3. **`PATCH /api/v1/shopping-lists/{list_id}`** → `ShoppingListOut` (`404` across tenants)
   - Updates `title` and/or `status` (`"draft" | "ready" | "completed"`).

4. **`POST /api/v1/shopping-lists/{list_id}/items`** (`201`) → `ShoppingListItemOut` (`404` across tenants)
   - Quick manual add (`ShoppingItemCreateRequest`): `display_name`, `quantity?`, `unit?`, `category = "other"`, `store_id?` (MUST verify in `ctx.household_id` → `400` otherwise!).
   - Sets `source_type = "manual"`, `status = "needed"`.

5. **`PATCH /api/v1/shopping-lists/{list_id}/items/{item_id}`** → `ShoppingListItemOut` (`404` across tenants)
   - Partial update (`ShoppingItemUpdateRequest` using `model_fields_set` explicit-null clearing!): `status?`, `store_id?` (verified in `ctx.household_id` if non-null!), `display_name?`, `quantity?`, `unit?`, `category?`.

6. **`DELETE /api/v1/shopping-lists/{list_id}/items/{item_id}`** (`204`) → deletes item scoped strictly to `(list_id, ctx.household_id)` (`404` across tenants).

7. **`GET /api/v1/shopping-lists/{list_id}/export`** → `ShoppingListExportResponse` (`404` across tenants)
   - Optional query params: `store_id: UUID | None = None`, `include_in_cart: bool = True`.
   - Uses `CartExportAdapter` to build per-store `CartExportResult` objects (only exporting `status == "needed"` and optionally `"in_cart"` — NEVER exporting `"have_at_home"` or `"purchased"` items!) plus a combined `full_text` string for 1-click Copy All.

### 5.2 Post-Meal Feedback Endpoints (`backend/app/meals/router.py`)
Rating score map:
- `"loved"` → `5.0`
- `"ok"` → `3.0`
- `"skip_for_now"` → `2.0`
- `"never_again"` → `1.0`

Endpoints (all require `CurrentContext` & enforce `household_id == ctx.household_id`):
1. **`POST /api/v1/meals/{meal_id}/feedback`** (`201`) → `MealFeedbackCreateResponse` (`{feedback: MealFeedbackOut, meal_avg_rating: float, meal_status: MealStatus}`)
   - Body `MealFeedbackCreateRequest`:
     - `rating: Literal["loved", "ok", "skip_for_now", "never_again"]`
     - `notes: str | None = Field(default=None, max_length=1000)`
     - `meal_plan_slot_id: UUID | None = None` *(if supplied, MUST verify slot belongs to `ctx.household_id` → `400` otherwise!)*
   - Verifies `Meal` belongs to `ctx.household_id` (`404` otherwise, `.with_for_update()`).
   - Inserts `MealFeedback(household_id=ctx.household_id, meal_id=meal.id, meal_plan_slot_id=..., user_id=ctx.user_id, rating=..., notes=...)`.
   - Recomputes `meal.avg_rating` deterministically as the mean of all `MealFeedback` scores for `(ctx.household_id, meal.id)` rounded to 2 decimals.
   - Status side-effects:
     - If `rating == "never_again"`: set `meal.status = "blocked"` (so Stage 1 of Phase 1D planner immediately excludes this meal from all future suggestions!).
     - If `rating in {"loved", "ok"}` and `meal.status == "blocked"`: restore `meal.status = "active"`.
2. **`GET /api/v1/meals/{meal_id}/feedback`** → `list[MealFeedbackOut]` (`404` across tenants)
   - Ordered `created_at DESC`, includes `id`, `meal_id`, `meal_plan_slot_id`, `user_id`, `user_display_name: str | None`, `rating`, `notes`, `created_at`.
3. **Additive Slot Feedback Hydration (`backend/app/planner/service.py` & `schemas.py`):**
   - Add optional fields on `PlanSlotMealOut` (`avg_rating: float | None = None`) and `MealPlanSlotOut` (`latest_feedback: SlotFeedbackSummaryOut | None = None`, showing `{id, rating, notes, created_at}` for the latest feedback linked to that `slot.id` or `meal_id` if desired — specifically linked to `meal_plan_slot_id == slot.id` so each night shows whether *this week's* dinner was rated!).

---

## 6. Frontend Requirements (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types`!

### 6.1 Shopping List Page (`/shopping` — `frontend/src/pages/ShoppingPage.tsx`, replaces `PlaceholderPage`!)
Clean, crisp, mobile-first Light/Dark experience:
- **Header & Controls:**
  - Week navigation (Prev / Next Sunday, default current Sunday), title (*"Weekly Shopping List"*), status indicator.
  - Primary **"Build / Sync List"** button (`POST /api/v1/shopping-lists/generate`) with compact toggle pills/checkboxes for *"Include weekly & biweekly staples"* (default on) and *"Include as-needed staples"* (default off).
  - Secondary **"Copy List"** button (copies `full_text` from `/export` with `"Copied!"` confirmation).
- **Progress & Filter Strip:**
  - Crisp counts (`X to buy`, `Y have at home`, `Z in cart / done`) + quick toggle switches: **"Hide 'Have at Home'"** and **"Hide Done"**.
- **Quick Manual Add Bar:**
  - Single-row compact form: Item name, optional Quantity/Unit, Category dropdown, Store dropdown, **Add Item** button (`POST /api/v1/shopping-lists/{id}/items`).
- **Store-Grouped Shopping Sections (Primary Curbside Store First — e.g., Hannaford):**
  - Each store group card shows Store Name, count of needed items, and **"Copy Store List"** button.
  - Items grouped/ordered by aisle category (`produce` → `meat` → `dairy` → `bakery` → `frozen` → `pantry` → `household` → `other`).
  - Each item row provides:
    - **Check-off button / checkbox** toggling `"needed"` ↔ `"purchased"` (or `"in_cart"` — simple, unmistakable visual strikethrough when checked off!).
    - Item `display_name`, crisp `quantity_display` pill, subtle provenance (`For: Tacos, Chili` or `Staple` or `Added`), and emerald `deal_badge` pill when on sale!
    - **1-tap "Have it" button** toggling `"have_at_home"` ↔ `"needed"` (clear muted state + accessible `aria-pressed`).
    - **1-click Store Search link** (when `item.store_search_url` is present: opens Hannaford/Shaw's/Aldi/Costco/Target/Walmart search in a new tab with `target="_blank" rel="noopener noreferrer"`, e.g. `aria-label="Search Ground beef on Hannaford"`!).
    - Compact store reassignment selector & delete icon.
- **Empty States:** Clear prompt when no list exists yet (*"Build this week's shopping list from your meal plan"*) with 1-click button (and helpful link to `/` if no meal plan exists for that week yet).

### 6.2 1-Tap Post-Meal Feedback & Shopping CTA (`WeeklyPlanSection.tsx` & `MealDetailPage.tsx`)
1. **`WeeklyPlanSection.tsx` (`/`):**
   - In the locked plan banner (and/or header when a plan exists), add a prominent **"Build Shopping List"** / **"View Shopping List"** link to `/shopping`.
   - On every `planned_meal` dinner card, add a compact **1-tap Feedback Bar** (**Loved**, **OK**, **Skip**, **Never Again**) with optional expandable short note input (*"e.g., kids ate plain beef"*). Submitting calls `POST /api/v1/meals/{meal.id}/feedback` with `meal_plan_slot_id: slot.id`, refreshes the plan, and highlights the saved rating pill (with a clear subtle notice *"Blocked from future plans"* if `"never_again"` was picked).
2. **`MealDetailPage.tsx` (`/meals/:mealId`):**
   - Add a clean **Family Feedback** card displaying current `avg_rating` (when present), a quick 1-tap rating form (`Loved` / `OK` / `Skip` / `Never Again` + note), and chronological feedback history loaded from `GET /api/v1/meals/{mealId}/feedback`.

### 6.3 Update Phase 0 `auth.test.tsx` Navigation Check
- In `frontend/src/tests/auth.test.tsx` (lines 203–204), clicking `Shopping` previously asserted `'Coming in Phase 1'` from `PlaceholderPage`. Update `auth.test.tsx` to mock `'GET /api/v1/shopping-lists/current'` and assert the real Shopping page heading (keeping all auth/invite/signout assertions intact!). Also remove unused `PlaceholderPage.tsx` ONLY if no routes reference it anymore (verify `App.tsx` first!).

---

## 7. Required Tests

### Backend (`backend/tests/test_shopping_and_feedback.py` + additions to `test_adapters.py`)
Must run 100% offline against the isolated test PostgreSQL DB:
1. **Aggregator & Export Unit Tests (`test_shopping_and_feedback.py` / `test_adapters.py`):**
   - Compatible unit summing (`1 lb` + `1.5 lbs` → `2.5 lb`; `2` + `1` → `3`).
   - Incompatible unit preservation (`1 lb` + `2 cups` → `quantity_display="1 lb + 2 cup"`, zero data loss!).
   - Meal + Staple deduplication into a single row with combined quantity & preserved `preferred_product_url`.
   - Store assignment priority: explicit staple/ingredient store → matched weekly deal store (with `deal_badge`) → primary curbside store → `None`.
   - `StoreSearchExportAdapter` builds properly URL-encoded Hannaford/Shaw's search links (`quote_plus`), prefers `preferred_product_url` when set, and formats clean plain-text checklists.
2. **Shopping List API Tests:**
   - `POST /api/v1/shopping-lists/generate` returns `404` when no meal plan exists for the week.
   - Generates merged list from planned dinners + active `weekly`/`biweekly` staples (excluding `is_active=False` and `as_needed` unless requested), attaches `deal_badge` and `store_search_url`, groups primary curbside store first.
   - Re-generating after swapping a dinner **preserves** `source_type="manual"` items AND retains prior `"have_at_home"` / `"purchased"` status on surviving items!
   - Quick manual add, 1-tap status toggle (`have_at_home`, `in_cart`, `purchased`), store reassignment, delete item, and `/export` (excludes `"have_at_home"` and `"purchased"` items!).
3. **Post-Meal Feedback Tests:**
   - Submitting `"loved"` (5.0) and `"ok"` (3.0) computes `meal.avg_rating == 4.0` and lists feedback chronologically on `GET /api/v1/meals/{id}/feedback`.
   - Submitting `"never_again"` sets `meal.status = "blocked"` — and verify Stage 1 of the planner (`load_planner_context`) excludes that blocked meal!
   - Later submitting `"loved"` on a `"blocked"` meal restores `meal.status = "active"`.
   - Slot-linked feedback hydrates on `GET /api/v1/meal-plans/current`.
4. **Multi-tenant isolation (MANDATORY):**
   - Household B cannot view, update, add items to, edit/delete items on, or export Household A's shopping lists (`404`).
   - Household B cannot generate a shopping list for Household A's `meal_plan_id` (`404`) or assign Household A's `store_id` on a shopping item (`400`).
   - Household B cannot submit or list feedback on Household A's meals (`404`), or link Household A's `meal_plan_slot_id` (`400`).
5. Alembic `upgrade head` → `downgrade -1` (`0005`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/shopping_and_feedback.test.tsx`)
1. Renders `/shopping`, clicks **"Build / Sync List"**, displays store-grouped items (Hannaford first) with quantities, meal provenance, deal badges, and clickable Hannaford search links (`href` containing `hannaford.com/search/product?keyword=`).
2. Toggles **"Have it"** (`have_at_home`), checks off an item (`purchased`), adds a manual item, filters with **"Hide 'Have at Home'"**, and clicks **"Copy List"**.
3. Submits 1-tap dinner feedback (**Loved** and **Never Again** with note) on `WeeklyPlanSection` and displays feedback history on `MealDetailPage`.
4. All existing tests (`theme.test.tsx`, updated `auth.test.tsx`, `onboarding_and_staples.test.tsx`, `meals.test.tsx`, `deals.test.tsx`, `planner.test.tsx`) remain green!

---

## 8. Acceptance Criteria

1. Alembic `0006_shopping_and_feedback.py` upgrades and downgrades cleanly against PostgreSQL 16; `app.shopping.models` is imported in `backend/alembic/env.py` and `Base.metadata`.
2. Shopping list synthesis merges planned meal ingredients and active staples cleanly, sums compatible units, preserves mixed units safely, matches weekly deal badges, assigns stores using the priority cascade, and preserves manual items + prior check-offs on rebuild.
3. `/shopping` renders store-grouped, category-sorted items with 1-tap **"Have it"** toggles, check-offs, 1-click Hannaford (and other store) search deep-links, and clean text export via `CartExportAdapter`.
4. 1-tap post-meal feedback (`Loved` / `OK` / `Skip` / `Never Again` + note) works from both `/` and `/meals/:mealId`, updates `Meal.avg_rating`, and automatically blocks `"never_again"` meals from future planning.
5. Strict multi-tenant isolation is verified across all shopping list, item, export, and feedback endpoints.
6. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated and pass CI drift checks.
7. Every backend and frontend quality gate in `AGENTS.md` passes with zero errors.
