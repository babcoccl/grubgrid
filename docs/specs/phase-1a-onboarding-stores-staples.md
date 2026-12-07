# Spec: Phase 1A — Household Onboarding, Grocery Stores & Low-Friction Staples

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-1a-onboarding-stores-staples`  
> **Recommended Devin Model:** Lite  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0003-flexible-meal-and-kid-fork-model.md`, `docs/adr/0004-grocery-flyers-and-curbside-handoff.md`, `docs/adr/0005-multi-tenant-and-allergy-readiness.md`

---

## 1. Objective

Deliver the first real domain vertical slice of Grubgrid on top of Phase 0:
1. **Household Profile, Preferences & Required Allergy Gate:** Let a household set its ZIP code, planning defaults, required allergy confirmation (including a 1-click **"No known allergies"** path), and optional food dislikes/notes.
2. **Grocery Store Configuration:** Support one-click regional store presets (Hannaford, Aldi, Trader Joe's, Costco, Market Basket, Shaw's, Target, Walmart) plus custom stores, tracking primary curbside preference, flyer support, and optional search URL templates.
3. **Low-Friction Recurring Staples Manager:** Manage recurring **School Lunch**, **Breakfast**, **Pantry Core**, and **Household** staples tagged to a preferred store, with an optional **Quick-Pick Common Family Staples** starter pack and fast quick-add/toggle UX.
4. **Guided 3-Step Onboarding Flow & Real `/staples` + `/settings` Pages:** Replace the Phase 0 placeholders for `/staples` and `/settings` and guide newly registered households through sub-2-minute setup without trapping them.

### Explicit Non-Goals (Out of Scope for Phase 1A)
Do **NOT** implement any of the following in this PR:
- No `meals`, `meal_components`, `meal_ingredients`, `meal_feedback`, `store_deals`, `meal_plans`, or `shopping_lists` tables or endpoints (Phases 1B–1E).
- No live Flipp flyer fetching, SearXNG queries, recipe scraping, or LLM calls.
- No quantity-level pantry inventory tracking (follow ADR-0003: recurring staples + active toggle only).
- Do not break or remove existing Phase 0 Dashboard members/invite functionality or tests.

---

## 2. Database Schema & Migration (`backend/`)

### 2.1 Alembic Migration `0002_stores_and_staples.py`
- `revision = "0002"`, `down_revision = "0001"`.
- **Important:** Import any new model module(s) in `backend/alembic/env.py` (and register new routers in `backend/app/main.py`) so both Alembic and `backend/tests/conftest.py` (`Base.metadata.create_all` / `TRUNCATE`) automatically see every table.
- Note: The `households` table from `0001` already contains `zip_code`, `timezone`, `default_dinners_per_week`, `default_new_meal_ratio`, `allergies_confirmed_at`, `allergies`, `dislikes`, `dietary_notes`, and `settings_json`—do not duplicate or alter those columns.

### 2.2 New Table: `household_stores` (`backend/app/households/models.py`)
Inherits `TenantMixin, TimestampMixin, Base`:
- `id: UUID` PK (default `uuid.uuid4`)
- `household_id: UUID` FK → `households.id` (`ON DELETE CASCADE`, indexed, from `TenantMixin`)
- `name: String(120)` not null
- `chain_slug: String(64)` not null *(lowercase slug, e.g. `"hannaford"`, `"market_basket"`, `"shaws"`)*
- `is_primary_curbside: Boolean` default `False`, server default `false`, not null
- `supports_flyers: Boolean` default `True`, server default `true`, not null
- `search_url_template: String(512)` nullable *(e.g., `https://www.hannaford.com/search/product?keyword={query}`)*
- `sort_order: Integer` default `0`, server default `"0"`, not null
- `created_at`, `updated_at` (from `TimestampMixin`)
- Unique constraint: `uq_household_stores_household_slug (household_id, chain_slug)`

### 2.3 New Table: `pantry_staples` (`backend/app/staples/models.py`)
Inherits `TenantMixin, TimestampMixin, Base`:
- `id: UUID` PK (default `uuid.uuid4`)
- `household_id: UUID` FK → `households.id` (`ON DELETE CASCADE`, indexed, from `TenantMixin`)
- `canonical_name: String(160)` not null *(normalized `display_name.strip().lower()`)*
- `display_name: String(160)` not null
- `default_quantity: Numeric(10, 2)` nullable
- `default_unit: String(32)` nullable
- `category: String(32)` not null, default `"other"`, server default `"other"`
  - Valid values: `"produce" | "meat" | "dairy" | "pantry" | "frozen" | "bakery" | "household" | "other"`
- `staple_group: String(32)` not null, default `"pantry_core"`, server default `"pantry_core"`
  - Valid values: `"school_lunch" | "breakfast" | "pantry_core" | "household"`
- `cadence: String(16)` not null, default `"weekly"`, server default `"weekly"`
  - Valid values: `"weekly" | "biweekly" | "as_needed"`
- `default_store_id: UUID | None` FK → `household_stores.id` (`ON DELETE SET NULL`), indexed, nullable
- `is_active: Boolean` default `True`, server default `true`, not null
- `preferred_product_url: String(512)` nullable *(primed for Phase 2 Hannaford helper)*
- `notes: Text` nullable
- `created_at`, `updated_at` (from `TimestampMixin`)
- Unique constraint: `uq_pantry_staples_household_canonical (household_id, canonical_name)`

---

## 3. Built-In Curated Presets (Backend Constants)

### 3.1 Regional Store Presets (`backend/app/households/presets.py`)
Served by `GET /api/v1/households/store-presets`:

| `chain_slug` | `name` | `is_primary_curbside` | `supports_flyers` | `search_url_template` | `note` |
|---|---|---|---|---|---|
| `hannaford` | `Hannaford` | `true` | `true` | `https://www.hannaford.com/search/product?keyword={query}` | `Hannaford To Go curbside + weekly flyer` |
| `aldi` | `Aldi` | `false` | `true` | `https://www.aldi.us/results?q={query}` | `Weekly finds & low-cost staples` |
| `trader_joes` | `Trader Joe's` | `false` | `false` | `null` | `In-store favorites & frozen shortcuts` |
| `costco` | `Costco` | `false` | `true` | `https://www.costco.com/CatalogSearch?keyword={query}` | `Bulk pantry & family staples` |
| `market_basket` | `Market Basket` | `false` | `true` | `null` | `Strong weekly meat & produce sales` |
| `shaws` | `Shaw's` | `false` | `true` | `https://www.shaws.com/shop/search-results.html?q={query}` | `Weekly flyer deals & DriveUp & Go` |
| `target` | `Target` | `false` | `true` | `https://www.target.com/s?searchTerm={query}` | `Pantry & household staples` |
| `walmart` | `Walmart` | `false` | `true` | `https://www.walmart.com/search?q={query}` | `Pantry & dry goods` |

### 3.2 Quick-Pick Family Staples Starter Pack (`backend/app/staples/presets.py`)
Served by `GET /api/v1/staples/starter-pack` (each item has `display_name`, `default_quantity`, `default_unit`, `category`, `staple_group`, `cadence`):
- **`school_lunch`:**
  - Sandwich bread (`1`, `loaf`, `bakery`, `weekly`)
  - Peanut butter (`1`, `jar`, `pantry`, `biweekly`)
  - Jelly / jam (`1`, `jar`, `pantry`, `biweekly`)
  - Cheese sticks (`1`, `pack`, `dairy`, `weekly`)
  - Cucumbers (`2`, `count`, `produce`, `weekly`)
  - Apples (`1`, `bag`, `produce`, `weekly`)
  - Baby carrots (`1`, `bag`, `produce`, `weekly`)
  - Crackers / pretzels (`1`, `box`, `pantry`, `weekly`)
  - Deli turkey / ham (`1`, `pack`, `meat`, `weekly`)
- **`breakfast`:**
  - Milk (`1`, `gallon`, `dairy`, `weekly`)
  - Eggs (`1`, `dozen`, `dairy`, `weekly`)
  - Bananas (`1`, `bunch`, `produce`, `weekly`)
  - Yogurt (`1`, `tub`, `dairy`, `weekly`)
  - Rolled oats (`1`, `container`, `pantry`, `biweekly`)
  - Cereal (`1`, `box`, `pantry`, `weekly`)
  - Frozen waffles (`1`, `box`, `frozen`, `biweekly`)
- **`pantry_core`:**
  - Butter (`1`, `lb`, `dairy`, `biweekly`)
  - Olive oil (`1`, `bottle`, `pantry`, `as_needed`)
  - Garlic (`1`, `head`, `produce`, `weekly`)
  - Yellow onions (`1`, `bag`, `produce`, `biweekly`)
  - Pasta (`2`, `box`, `pantry`, `biweekly`)
  - Marinara sauce (`1`, `jar`, `pantry`, `biweekly`)
  - Rice (`1`, `bag`, `pantry`, `as_needed`)
  - Frozen broccoli / mixed veggies (`2`, `bag`, `frozen`, `weekly`)
- **`household`:**
  - Paper towels (`1`, `pack`, `household`, `as_needed`)
  - Lunch baggies / snack bags (`1`, `box`, `household`, `as_needed`)

---

## 4. Backend API Specification (`/api/v1`)

All endpoints below require `CurrentContext` (both `"owner"` and `"member"` adults in a household can configure household settings, stores, and staples). Every DB query MUST filter by `ctx.household_id`.

### 4.1 Household Profile, Allergies & Preferences (`backend/app/households/`)
Expand `HouseholdOut` (also returned inside `AuthSessionResponse.household` so the frontend always has onboarding/allergy state immediately on login!):
- `id: UUID`, `name: str`, `zip_code: str | None`, `timezone: str`
- `default_dinners_per_week: int`, `default_new_meal_ratio: float`
- `allergies_confirmed_at: datetime | None`
- `allergies: list[str]`, `dislikes: list[str]`, `dietary_notes: str | None`

Endpoints:
- **`GET /api/v1/households/current`** → `HouseholdOut`
- **`PATCH /api/v1/households/current`** → accepts `HouseholdUpdateRequest` (all fields optional):
  - `name: str | None` (`min_length=1, max_length=120`)
  - `zip_code: str | None` (trimmed; if non-empty, validate 3–16 alphanumeric/hyphen/space chars, e.g., US 5-digit ZIP `04101` or `04101-1234`)
  - `timezone: str | None` (`max_length=64`)
  - `default_dinners_per_week: int | None` (`ge=1, le=7`)
  - `default_new_meal_ratio: float | None` (`ge=0.0, le=1.0`)
  - `allergies: list[str] | None` (normalize each item: strip, lowercase, drop blanks, preserve order & deduplicate; max 50 items, max 80 chars each)
  - `confirm_allergies: bool | None` — when `True`, sets `allergies_confirmed_at = datetime.now(UTC)` (even if `allergies` is `[]`, fulfilling the required allergy gate for families with no allergies!)
  - `dislikes: list[str] | None` (same strip/lowercase/dedupe normalization)
  - `dietary_notes: str | None` (`max_length=1000`)
  - Returns updated `HouseholdOut`.

### 4.2 Household Stores (`backend/app/households/`)
URL validation rule: `search_url_template` (if provided and non-empty) MUST start with `http://` or `https://` (reject `javascript:` or invalid schemes with `422`).
Slug generation rule: if `chain_slug` is omitted on create, auto-slugify `name` (`re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:64]`; reject if empty with `422`).
Primary curbside invariant: whenever a store is created or updated with `is_primary_curbside=True`, clear `is_primary_curbside=False` on all other stores in `ctx.household_id` within the same transaction.

Endpoints:
- **`GET /api/v1/households/store-presets`** → `list[StorePresetOut]`
- **`GET /api/v1/households/stores`** → `list[StoreOut]` (ordered by `sort_order ASC, name ASC`)
- **`POST /api/v1/households/stores`** (`201`) → create single store (`409` on duplicate `chain_slug` in household)
- **`POST /api/v1/households/stores/bulk`** (`201`) → accepts `{stores: list[StoreCreateRequest]}` (max 25). Idempotently inserts stores whose `chain_slug` is not yet present in `ctx.household_id`; skips duplicates without error. Respects the single `is_primary_curbside` invariant (if the household already has a primary curbside store, don't override it unless a newly added store explicitly sets `is_primary_curbside=True`; if multiple items in the same bulk payload set `is_primary_curbside=True`, only the first one gets it). Returns `{stores: list[StoreOut], created_count: int, skipped_count: int}`.
- **`PATCH /api/v1/households/stores/{store_id}`** → update store scoped to `ctx.household_id` (`404` if not in household; `409` if `chain_slug` collides)
- **`DELETE /api/v1/households/stores/{store_id}`** (`204`) → delete store scoped to `ctx.household_id` (`404` if not in household; `pantry_staples.default_store_id` becomes `NULL` automatically via `ON DELETE SET NULL`)

### 4.3 Pantry, Lunch & Breakfast Staples (`backend/app/staples/`)
Register new router in `backend/app/main.py` at `/api/v1/staples` (`tags=["staples"]`).
Tenant-safety rule on `default_store_id`: whenever `default_store_id` is non-null on create, bulk create, or update, verify that the referenced store exists AND has `household_id == ctx.household_id`—otherwise raise `400 Bad Request` (`"Store not found in household"`).
URL validation rule: `preferred_product_url` (if provided) MUST start with `http://` or `https://`.
Canonical name rule: `canonical_name = " ".join(display_name.strip().lower().split())` (collapses internal whitespace cleanly).

Endpoints:
- **`GET /api/v1/staples/starter-pack`** → `list[StaplePresetOut]`
- **`GET /api/v1/staples`** → `list[StapleOut]`
  - Optional query params:
    - `group: StapleGroup | None = None`
    - `store_id: UUID | None = None`
    - `active_only: bool = False`
    - `q: str | None = None` (case-insensitive substring match against `display_name` / `canonical_name`)
  - Ordered by `staple_group ASC, category ASC, display_name ASC`.
- **`POST /api/v1/staples`** (`201`) → `StapleOut` (`409` on duplicate `canonical_name` in household)
- **`POST /api/v1/staples/bulk`** (`201`) → accepts `{items: list[StapleCreateRequest]}` (max 100). Validates all referenced `default_store_id` values belong to `ctx.household_id`. Deduplicates within payload and against existing household staples by `canonical_name`, inserting only new items. Returns `{created: list[StapleOut], skipped_count: int}`.
- **`PATCH /api/v1/staples/{staple_id}`** → `StapleOut` (`404` if not in household; `409` if renamed `canonical_name` collides with another staple in household; supports toggling `is_active`, reassigning or clearing `default_store_id`, etc.)
- **`DELETE /api/v1/staples/{staple_id}`** (`204`) → hard delete scoped to `ctx.household_id` (`404` if not in household)

---

## 5. Frontend Requirements (`frontend/`)

Remember to export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types` so all new frontend code uses generated `openapi-fetch` types from `src/api/schema.d.ts`!

### 5.1 Design & UX Principles
- Match the clean, crisp, modern zinc + emerald Light/Dark design system established in Phase 0 (`card`, `input`, `btn`, `btn-primary`, `btn-secondary`, `muted`, `error-banner`).
- Keep forms fast and touch-friendly on mobile screens (no cluttered 15-field forms; use chip pickers, quick-add bars, and progressive disclosure).
- Update `AuthContext` to expose a `refreshSession()` helper (or invalidate `['session']`) whenever household settings/onboarding are mutated so `session.household` stays fresh across the app.

### 5.2 Guided Onboarding Flow (`/onboarding` + Dashboard Prompt)
- Add route `/onboarding` inside `AppShell` (protected).
- On `DashboardPage` (`/`), if `session.household.allergies_confirmed_at === null`, display a prominent, welcoming **"Finish setting up {household.name}"** card with a CTA button to `/onboarding` (keep existing members list, health badge, and owner invite card intact so all Phase 0 tests keep passing!).
- `/onboarding` renders a crisp 3-step stepper (users can move Back/Next and never feel trapped):
  1. **Step 1 — Location & Local Stores:**
     - ZIP code input (e.g., `04101`).
     - Tap-to-select preset chips loaded from `/api/v1/households/store-presets` (**Hannaford**, **Aldi**, **Trader Joe's**, **Costco**, **Market Basket**, **Shaw's**, **Target**, **Walmart**) + optional custom store name add.
     - Saves ZIP via `PATCH /api/v1/households/current` and selected stores via `POST /api/v1/households/stores/bulk`.
  2. **Step 2 — Allergies (Required) & Dislikes (Optional):**
     - Prominent 1-click **"No known allergies"** button (sends `{allergies: [], confirm_allergies: true}` and advances cleanly).
     - Or tap FDA Top 9 allergen chips (`peanuts`, `tree nuts`, `milk`, `eggs`, `wheat`, `soy`, `fish`, `shellfish`, `sesame`) + add custom allergen input, then confirm.
     - Optional **Dislikes / Preferences** tag input (e.g., type *"onions"* + Enter to add chip; removable).
  3. **Step 3 — Quick-Pick Family Staples (Optional):**
     - Grouped chip grid loaded from `/api/v1/staples/starter-pack` (*School Lunch*, *Breakfast*, *Pantry Core*, *Household*).
     - Optional "Assign selected items to store" dropdown populated from the household's stores.
     - **"Add Selected Staples & Finish"** button (calls `POST /api/v1/staples/bulk` and navigates to `/staples` or `/`) + **"Skip for now"** button.

### 5.3 Staples Manager Page (`/staples` — replaces `PlaceholderPage`)
- **Top Quick-Add Bar:**
  - Single-row (wraps neatly on mobile): Item name input (`placeholder="Add a staple, e.g. Cheese sticks"`), Group selector (`School Lunch`, `Breakfast`, `Pantry Core`, `Household`), optional Store selector, Cadence selector (`Weekly`, `Biweekly`, `As needed`), and **Add** button.
  - Secondary **"Quick-Pick Starter Staples"** button opening a clean inline drawer/modal showing `/api/v1/staples/starter-pack` with already-added items clearly indicated as *"Added"*.
- **Filter & Search Controls:**
  - Group filter tabs: `All`, `School Lunch`, `Breakfast`, `Pantry Core`, `Household`.
  - Store filter dropdown (`All stores` + household stores + `Unassigned`).
  - Search input + `Active only` checkbox/pill.
- **Staples List:**
  - Crisp rows/cards showing: `display_name`, optional `default_quantity` + `default_unit`, group & category badge, assigned store pill, cadence label, 1-tap **Active toggle** (`PATCH /api/v1/staples/{id}`), inline or modal **Edit** (name, qty, unit, group, category, cadence, store, notes), and **Delete**.
  - Friendly empty state when no staples exist yet with 1-click CTA to open the Starter Pack.

### 5.4 Settings Page (`/settings` — replaces `PlaceholderPage`)
Clean multi-section layout:
1. **Household & Planning Defaults Card:** Edit household `name`, `zip_code`, `timezone`, `default_dinners_per_week` (`1–7`), and `default_new_meal_ratio` (e.g., slider or clean preset buttons: *Mostly Favorites (20%)*, *Balanced (35%)*, *Adventurous (60%)*).
2. **Allergies & Food Preferences Card:**
   - Displays clear confirmation badge (*"Confirmed: No allergies"* or allergen chips, or warning pill *"Not yet confirmed"*).
   - Editable FDA Top 9 chips + custom allergen input + **"Save & Confirm Allergies"** button (also has quick *"No known allergies"* reset).
   - Editable optional dislikes chip list + free-text `dietary_notes` textarea.
3. **Grocery Stores Card:**
   - Lists configured household stores with primary curbside badge/button, weekly flyer toggle, optional search URL template editor, and Delete button.
   - Quick-add chips for any remaining regional presets not yet added + **"Add Custom Store"** form.

---

## 6. Required Tests

### Backend (`backend/tests/test_stores_and_staples.py`)
Must run 100% offline against the isolated test PostgreSQL DB:
1. `GET/PATCH /api/v1/households/current`: updates ZIP, defaults, dislikes (normalized/deduped), dietary notes; `confirm_allergies=True` with empty list sets `allergies_confirmed_at` and persists on `/auth/me`.
2. `GET /api/v1/households/store-presets`: returns all 8 regional presets (including Hannaford, Aldi, Trader Joe's, Costco, Market Basket, Shaw's, Target, Walmart).
3. Store CRUD & invariants:
   - Create store, auto-slugify custom name, duplicate slug returns `409`.
   - Bulk store create is idempotent (`created_count`, `skipped_count`).
   - Setting `is_primary_curbside=True` clears the flag on other stores in the same household (and NEVER touches other households!).
   - Invalid `search_url_template` (e.g., `javascript:alert(1)`) rejected with `422`.
   - Deleting a store sets `pantry_staples.default_store_id` to `None` without deleting the staple.
4. Staples CRUD & starter pack:
   - Starter pack returns items across all 4 groups.
   - Create staple (with and without quantity/unit), canonical dedup (`"Cheese Sticks"` vs `" cheese  sticks "` → `409`), bulk add idempotency (`created` + `skipped_count`).
   - Query filtering by `group`, `store_id`, `active_only`, and `q`.
   - Toggle `is_active`, update fields, delete staple.
   - Invalid `preferred_product_url` rejected with `422`.
5. **Multi-tenant isolation (MANDATORY):**
   - Household B cannot list, patch, or delete Household A's stores (`404`) or staples (`404`).
   - Household B cannot create, bulk-create, or patch a staple using Household A's `store_id` (`400`).
6. Alembic `upgrade head` → `downgrade -1` (`0001`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/`)
Add `onboarding_and_staples.test.tsx` (or separate focused files) covering:
1. Dashboard shows setup prompt when `allergies_confirmed_at` is `null`, and hides it once confirmed.
2. Onboarding flow: selecting stores, clicking **"No known allergies"** to confirm, and adding starter staples.
3. Staples page: quick-adding a staple, filtering by group, toggling active status, and opening Starter Pack.
4. Settings page: updating allergies/dislikes and adding/removing a regional preset store.
5. All existing Phase 0 tests (`theme.test.tsx`, `auth.test.tsx`) remain green.

---

## 7. Acceptance Criteria

1. Alembic `0002_stores_and_staples.py` upgrades and downgrades cleanly against PostgreSQL 16; `household_stores` and `pantry_staples` are registered in `alembic/env.py` and `Base.metadata`.
2. All 8 Southern Maine regional store presets (Hannaford, Aldi, Trader Joe's, Costco, Market Basket, Shaw's, Target, Walmart) + custom stores work end-to-end.
3. Allergy confirmation gate supports both 1-click **"No known allergies"** and specific allergen entry, persisted in `households.allergies_confirmed_at` and exposed in `/auth/me`.
4. Staples manager supports quick-add, Quick-Pick Family Staples starter pack, group/store/search filtering, store assignment, and 1-tap active toggling.
5. Strict multi-tenant isolation is verified by automated tests across stores, staples, and cross-tenant `default_store_id` references.
6. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated and pass CI drift checks.
7. Every backend and frontend quality gate in `AGENTS.md` passes with zero errors (`ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, `alembic`, `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`).
