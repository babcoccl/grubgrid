# Spec: ONBOARD-1 — Pantry On-Hand Inventory vs. Buy-Regularly Staples & Expanded Starter Pack

> **Spec ID:** `ONBOARD-1`  
> **Status:** Ready for Devin.ai *(run after `HARDEN-4` merges to `main`)*  
> **Target Branch:** `feat/onboard-1-pantry-inventory-and-starter-staples`  
> **Recommended Devin Model:** Lite *(1-column migration, expanded preset list, shopping-list auto-check helper, two-tab Staples UI; 100% offline tests)*  
> **Prerequisites:** `HARDEN-4` merged (`main` at Alembic `0019`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Clearly separate **always-on-hand pantry inventory** (olive oil, salt, spices, flour, condiments—things you keep stocked and should *not* re-buy every week) from **buy-regularly staples** (milk, eggs, bread, school-lunch regulars—things auto-added to weekly shopping lists), and expand SupperGrid's selectable starter catalog to ~64 standard items (`ADR-0017`):

1. **Add `stock_mode` to `pantry_staples` (`0020`):**
   - `stock_mode: Literal["buy_regularly", "always_on_hand"]` (default `"buy_regularly"` so all existing rows remain 100% backwards-compatible!).
2. **Pantry-Aware Shopping List Generation:**
   - Only `stock_mode == "buy_regularly"` staples are auto-added as recurring shopping list items.
   - Active `stock_mode == "always_on_hand"` staples are matched against merged recipe ingredients (with smart cooking-modifier normalization, e.g., `extra virgin olive oil` ↔ `olive oil`, `kosher salt` ↔ `salt`, `unsalted butter` ↔ `butter`, `freshly ground black pepper` ↔ `black pepper`, `all-purpose flour` ↔ `flour`) and automatically default to `status = "already_have"` (without overwriting an item the user explicitly toggled back to `"needed"` during a refresh!).
   - Expose `in_pantry: bool = False` on `ShoppingListItemOut` so `/shopping` renders a subtle `"In pantry"` badge on pantry-matched items.
3. **Expanded Pre-Seeded Starter Pack (~64 Items):**
   - Expand `GET /api/v1/staples/starter-pack` to return ~42 `always_on_hand` pantry essentials (grouped into Oils & Vinegars, Spices & Seasonings, Sauces & Condiments, Baking & Dry Goods) plus ~22 `buy_regularly` regulars (Breakfast & Dairy, School Lunch & Produce, Frozen & Household).
4. **Two-Tab `/staples` UI & `"In pantry"` Badge on `/shopping`:**
   - Add clean **`Always in Pantry`** and **`Buy Regularly`** tabs on `StaplesPage.tsx` (with quick-pick starter drawer/modal so existing households can select pantry basics in seconds!) and display a quiet `"In pantry"` badge on `ShoppingPage.tsx`.

### Explicit Non-Goals (Out of Scope for ONBOARD-1)
- Do **NOT** redesign `OnboardingPage.tsx` yet (`ONBOARD-4` rebuilds the 5-step wizard). Keep the existing Onboarding Step 4 passing cleanly by filtering its starter list to `buy_regularly` (or respecting `stock_mode` on bulk create).
- Do **NOT** touch Store logos (`ONBOARD-2`) or `HouseholdProfile` JSON (`ONBOARD-3`).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0020_staple_stock_mode.py`
- `revision = "0020"`, `down_revision = "0019"`.
- `upgrade()`:
  - Add column to **`pantry_staples`** (`backend/app/staples/models.py`):
    - `stock_mode: Mapped[str] = mapped_column(String(24), default="buy_regularly", server_default="buy_regularly", nullable=False)`
  - Add check constraint `ck_pantry_staples_stock_mode`: `stock_mode IN ('buy_regularly', 'always_on_hand')`.
- `downgrade()`:
  - Drop constraint `ck_pantry_staples_stock_mode` and drop column `stock_mode` from `pantry_staples`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Staples Schemas, Presets & Filtering (`backend/app/staples/`)
1. **`backend/app/staples/schemas.py`:**
   - Add `StockMode = Literal["buy_regularly", "always_on_hand"]`.
   - Extend `StapleGroup` (or keep existing 4 groups and add clean pantry sub-groups if helpful—actually expanding `StapleGroup` cleanly to include `oils_vinegars`, `spices`, `condiments`, `baking_dry` alongside `school_lunch`, `breakfast`, `pantry_core`, `household` makes both `/staples` and `ONBOARD-4`'s Step 4 crystal-clear!):
     ```python
     StapleGroup = Literal[
         "school_lunch",
         "breakfast",
         "pantry_core",
         "household",
         "oils_vinegars",
         "spices",
         "condiments",
         "baking_dry",
     ]
     ```
   - Add `stock_mode: StockMode = "buy_regularly"` to `StaplePresetOut`, `StapleCreateRequest`, `StapleOut`, and `stock_mode: StockMode | None = None` to `StapleUpdateRequest`.
2. **`backend/app/staples/presets.py`:**
   - Keep the ~22 `buy_regularly` items (existing `school_lunch`, `breakfast`, `pantry_core`, `household` regulars — moving pure pantry items like `Olive oil`, `Rice`, `Pasta` into `always_on_hand` or keeping `Pasta`/`Marinara` clearly organized without duplicate `canonical_name`s!).
   - Ensure **every `display_name` / `canonical_name` in `STARTER_PACK` is unique** (remember `uq_pantry_staples_household_canonical`!).
   - Add ~42 pre-seeded `always_on_hand` items (`cadence="as_needed"`, `stock_mode="always_on_hand"`):
     - **`oils_vinegars` (7):** Olive oil, Vegetable / canola oil, Sesame oil, Cooking spray, Balsamic vinegar, Apple cider vinegar, Rice vinegar
     - **`spices` (15):** Salt, Black pepper, Garlic powder, Onion powder, Paprika, Smoked paprika, Cumin, Chili powder, Italian seasoning, Dried oregano, Dried basil, Dried thyme, Red pepper flakes, Cinnamon, Taco seasoning
     - **`condiments` (10):** Soy sauce, Worcestershire sauce, Ketchup, Yellow mustard, Dijon mustard, Mayonnaise, Hot sauce, BBQ sauce, Honey, Maple syrup
     - **`baking_dry` (10):** All-purpose flour, Sugar, Brown sugar, Baking powder, Baking soda, Cornstarch, Breadcrumbs / panko, White rice, Chicken broth, Tomato paste
   - Keep `buy_regularly` (~22 items across `breakfast`, `school_lunch`, `pantry_core`, `household`): Milk, Eggs, Butter, Yogurt, Bananas, Cereal, Rolled oats, Frozen waffles, Sandwich bread, Peanut butter, Jelly / jam, Cheese sticks, Apples, Baby carrots, Cucumbers, Crackers / pretzels, Deli turkey / ham, Garlic, Yellow onions, Pasta, Marinara sauce, Frozen broccoli / mixed veggies, Paper towels, Lunch / snack bags.
3. **`backend/app/staples/router.py` & `service.py`:**
   - Add optional query filter `stock_mode: StockMode | None = None` to `GET /api/v1/staples` and `GET /api/v1/staples/starter-pack`.
   - Persist `stock_mode` on `create_staple`, `bulk_create_staples`, and `update_staple`.
   - Enforce `household_id == ctx.household_id` on every query.

### 3.2 Pantry Auto-Check on Shopping List Generation (`backend/app/shopping/`)
1. **Pantry Matching Helper (`backend/app/shopping/normalizer.py` or `router.py`):**
   - Implement `matches_pantry_on_hand(ingredient_canonical: str, pantry_canonicals: set[str]) -> bool`:
     - Exact match: `ingredient_canonical in pantry_canonicals`.
     - Modifier-stripped match: strip common recipe prep/grade prefixes (`extra virgin`, `virgin`, `kosher`, `sea`, `table`, `fine`, `coarse`, `freshly ground`, `ground`, `cracked`, `unsalted`, `salted`, `all purpose`, `all-purpose`, `unbleached`, `granulated`, `white`, `light`, `dark`, `low sodium`, `reduced sodium`, `dried`, `whole`, `pure`, `organic`, `regular`, `plain`, `warm`, `cold`) and check normalized base name against both raw and modifier-stripped `pantry_canonicals` (e.g., `"extra virgin olive oil"` matches `"olive oil"`, `"kosher salt"` matches `"salt"`, `"freshly ground black pepper"` matches `"black pepper"`, `"low sodium soy sauce"` matches `"soy sauce"`, `"all-purpose flour"` matches `"all purpose flour"`).
     - Avoid overly broad false positives: require the stripped key to match a full canonical name (do NOT use blind substring matching like `"oil"` matching `"boiled egg"`!).
2. **`POST /api/v1/shopping-lists/generate` (`backend/app/shopping/router.py`):**
   - Load recurring staples strictly with `PantryStaple.stock_mode == "buy_regularly"`.
   - Separately load active pantry-on-hand canonical names:
     `select(PantryStaple.canonical_name).where(PantryStaple.household_id == ctx.household_id, PantryStaple.is_active.is_(True), PantryStaple.stock_mode == "always_on_hand")`.
   - When building/merging shopping list items:
     - If an item is purely from meals (not an explicitly scheduled `"buy_regularly"` staple) and `matches_pantry_on_hand(item.canonical_name, pantry_on_hand)` is `True`:
       - On initial creation (no prior item status for that canonical name on this list), set `status = "already_have"`.
       - On list refresh (existing item already on this list): preserve the user's explicit status (so if the user unchecked *"Olive oil"* back to `"needed"` because they ran out, refreshing the list does NOT re-hide it!).
3. **`ShoppingListItemOut` Hydration (`backend/app/shopping/schemas.py`, `router.py`):**
   - Add `in_pantry: bool = False` to `ShoppingListItemOut`.
   - Populate `in_pantry = matches_pantry_on_hand(item.canonical_name, pantry_on_hand)` when hydrating `ShoppingListOut` (one batched query per list hydration, strictly scoped to `ctx.household_id`!).

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:**
   - Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Two-Tab Staples Page (`frontend/src/pages/StaplesPage.tsx`):**
   - Add a clean 2-tab bar at the top:
     - **`Buy Regularly`** (`stock_mode === 'buy_regularly'`) — existing weekly/biweekly recurring grocery items with cadence & store selector.
     - **`Always in Pantry`** (`stock_mode === 'always_on_hand'`) — pantry inventory items (no weekly cadence/store clutter required) with a clear 1-line explainer (*"Auto-marked 'Already Have It' on your weekly shopping list so oils and spices don't clutter your cart."*) and a quick **"Quick-pick pantry basics"** modal/drawer populated from `GET /api/v1/staples/starter-pack?stock_mode=always_on_hand` (with a 1-click **"Select all basics"** button!).
   - When adding a new item on the `Always in Pantry` tab, default `stock_mode: 'always_on_hand'` and `cadence: 'as_needed'`.
3. **Quiet `"In pantry"` Badge on Shopping List (`frontend/src/pages/ShoppingPage.tsx`):**
   - When `item.in_pantry` is `true`, render a subtle stone/amber pill `In pantry` next to the item name (especially clear inside the `"Already Have It"` section so users understand *why* Olive Oil & Garlic Powder were auto-checked, and can still click to move them back to `"Need to buy"` if out of stock!).
4. **Keep Current `OnboardingPage.tsx` Step 4 Working Cleanly:**
   - Filter `starterPack` in existing `OnboardingPage.tsx` Step 4 to `stock_mode === 'buy_regularly'` (or keep existing `GROUPS` filter working cleanly so `01-onboarding-and-auth.spec.ts` stays 100% green until `ONBOARD-4`!).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Alembic `0020`:** Upgrades and downgrades cleanly (`0019` <-> `0020`).
2. **Staples `stock_mode` CRUD & Starter Pack:**
   - `GET /api/v1/staples/starter-pack` returns `>= 55` unique items spanning both `always_on_hand` and `buy_regularly`; `?stock_mode=always_on_hand` filters accurately.
   - `POST /api/v1/staples` and `POST /api/v1/staples/bulk` persist `stock_mode` and default omitted `stock_mode` to `"buy_regularly"`.
3. **Shopping List Pantry Auto-Check & Tenant Isolation:**
   - Active `always_on_hand` staples are NOT auto-added to shopping lists when no recipe calls for them.
   - Recipe ingredients matching active `always_on_hand` staples (including `"extra virgin olive oil"` → `"olive oil"`, `"kosher salt"` → `"salt"`, `"freshly ground black pepper"` → `"black pepper"`, `"all-purpose flour"` → `"all-purpose flour"`) are created with `status == "already_have"` and `in_pantry == True`.
   - Non-matching items (e.g., `"chicken breast"`, `"boiled eggs"` when `"olive oil"` is in pantry) remain `status == "needed"` and `in_pantry == False`.
   - If the user marks an auto-checked pantry item back to `"needed"` and regenerates the shopping list, `"needed"` is preserved!
   - Household B's `always_on_hand` staples never affect Household A's shopping list.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- `StaplesPage` tests verify switching between `Buy Regularly` and `Always in Pantry`, creating an `always_on_hand` item, and quick-picking starter pantry basics.
- `ShoppingPage` tests verify `in_pantry: true` renders the `In pantry` badge cleanly.
- `scripts/run_e2e.sh` passes all **31/31** Playwright E2E tests cleanly (including mobile `390px` zero horizontal overflow).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (31/31 green).
