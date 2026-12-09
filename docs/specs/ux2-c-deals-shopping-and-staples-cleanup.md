# Spec: UX2-C — Deals Stock-Up, Shopping List Calm & Staples Simplification

> **Spec ID:** `UX2-C`  
> **Status:** Ready for Devin.ai *(run after `UX2-B` merges to `main`)*  
> **Target Branch:** `feat/ux2-c-deals-shopping-and-staples-cleanup`  
> **Recommended Devin Model:** Lite *(clean backend search/add-to-list endpoints + high-impact UI simplification across Deals, Shopping List, and Staples)*  
> **Prerequisites:** `UX2-B` merged  
> **Reference Docs:** `AGENTS.md`, `docs/06-ux-v2-feedback-log.md` (items #8–#12, #14–#20), `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0012-selective-retailer-integrations-and-product-memory.md`

---

## 1. Objective

Deliver the remaining high-impact UX refinements across **Deals**, **Weekly Shopping List**, and **Staples** (`docs/06-ux-v2-feedback-log.md` #8–#12, #14–#20):
1. **Deals Stock-Up & Declutter (#8–#12):**
   - Add a 1-click **`+ Add to List`** (`✓ On List`) button on every deal tile (`POST /api/v1/deals/{deal_id}/add-to-list`), auto-creating the week's shopping list if none exists yet and attaching `store_id`, `category`, `deal_badge`, and any saved `household_product_links`.
   - Expand `GET /api/v1/deals?q=` search to match **category** (including display labels like `"Bakery"`, `"Meat & Seafood"`, `"Dairy & Eggs"`) and **store name** (e.g., `"Hannaford"`, `"Aldi"`) in addition to product text.
   - Remove unnecessary **Delete** buttons and redundant **`Flipp`** source pills from synced deal tiles, and remove **`Import Flyer Text`** from the Deals page header (keeping the backend endpoint silently in reserve).
2. **Weekly Shopping List Clarity & Row Calm (#14–#17):**
   - Rename `"Sync list"` → **`Refresh from This Week`** with clear 1-line helper text (*"Pulls ingredients from this week's dinners, routines & needed staples"*), remove the over-engineered checkboxes, and remove the oversized duplicate `"Copy List"` button (retaining compact copy icons on the list/store headers).
   - Add an instant live **Filter** box (`Filter items, aisle, or recipe…`) above the list.
   - Collapse redundant **`Have it` + `Delete`** buttons into a **single clean dismiss/remove icon** per row (silently marking meal/staple/routine items `have_at_home` so re-sync won't bring them back, and deleting manual items—with a compact collapsed *"Already at home / dismissed"* drawer at the bottom for easy undo).
   - Remove noisy per-row **`Search <item> on <Store>`** buttons! Keep rows clean and scannable: item + quiet recipe provenance subtitle (`For: Tacos`), optional **`★ Saved product`** link *only* when a saved Household Product Memory URL (`PHASE-2D`) exists, inline product-link icon, store selector dropdown, and single remove icon—while preserving Phase 3D's per-store **Instacart Digital Cart** header buttons cleanly!
3. **Staples Radical Simplification (#18–#20):**
   - Remove `Weekly` / `Biweekly` / `As needed` **Cadence** and **Group** (`staple_group`) from the Staples UI & edit card (keeping backend columns defaulted silently for zero-migration compatibility; Phase 3C's `Breakfasts & Lunches` tab stays cleanly intact!).
   - Replace the cryptic ON/OFF toggle slider with an unmistakable **`+ Add to List`** / **`✓ On Next List`** button so shoppers can flag staples that are running low/out to include on the current/next shopping list.

### Explicit Non-Goals (Out of Scope for UX2-C)
- **Zero new Alembic migrations.**
- Do **NOT** remove Phase 3C's `Breakfasts & Lunches` tab on `/staples` or Phase 3D's `StoreCapabilityBadge` / `Add to Instacart Cart` store-header controls on `/shopping`.
- Do **NOT** delete backend `POST /api/v1/deals/import-text` or `DELETE /api/v1/deals/{deal_id}` routes (keep API backward-compatible; only declutter the UI).

---

## 2. Backend Specification (`backend/`)

### 2.1 Deals Search Expansion & 1-Click Add-to-List (`backend/app/deals/router.py`)
1. **Widen `GET /api/v1/deals?q=` Search (#9):**
   - Join `HouseholdStore` (strictly scoped to `ctx.household_id`) and match `q` case-insensitively (`ILIKE %q%`) across:
     - `StoreDeal.item_name`
     - `StoreDeal.normalized_ingredient`
     - `StoreDeal.category` AND canonical display-label aliases (e.g., searching `"bakery"` matches `category == "bakery"`, `"meat"` or `"seafood"` matches `category == "meat"`, `"dairy"` or `"eggs"` matches `category == "dairy"`, `"produce"` matches `category == "produce"`, `"frozen"` matches `category == "frozen"`, `"pantry"` matches `category == "pantry"`, `"household"` matches `category == "household"`)
     - `HouseholdStore.name` and `HouseholdStore.chain_slug` (e.g., `"Hannaford"`, `"Aldi"`, `"Shaw's"`).
2. **Add `POST /api/v1/deals/{deal_id}/add-to-list` (`201 Created` / `200 OK`) (#8):**
   - Loads `StoreDeal` strictly scoped to `ctx.household_id` (`404` if missing) + its `HouseholdStore`.
   - Finds the household's current week `ShoppingList` (preferring the plan-linked list for `current_week_start`, else standalone list; if none exists, creates a new `"Weekly Shopping List"` for the current week!).
   - Checks if a non-`purchased` item with matching `canonical_name` (from `deal.normalized_ingredient or canonicalize(deal.item_name)`) and `store_id == deal.store_id` already exists on that list:
     - If it exists (even if `have_at_home`), sets `status = "needed"` and updates `deal_badge = f"{store.name} {deal.sale_price_text}"[:160]` (idempotent—no duplicate rows!).
     - Otherwise inserts a new `ShoppingListItem` (`source_type="manual"`, `store_id=deal.store_id`, `canonical_name=...`, `display_name=deal.item_name`, `category=deal.category`, `deal_badge=f"{store.name} {deal.sale_price_text}"[:160]`, `status="needed"`), auto-resolving `preferred_product_url` & `preferred_product_label` from `household_product_links` (`PHASE-2D`)!
   - Returns `ShoppingListItemOut`.

### 2.2 Staples & Shopping List Convenience (`backend/app/staples/router.py` + `backend/app/shopping/router.py`)
1. Ensure `POST /api/v1/shopping-lists/generate` defaults `staple_cadences` to include **all** cadences (`["weekly", "biweekly", "as_needed"]`) so every active/needed staple (`is_active=True`) is included regardless of legacy cadence value (#18).
2. Add optional query/body flag (or clean helper endpoint `POST /api/v1/staples/{staple_id}/toggle-needed`) — OR simply when toggling `is_active: true` on a staple via `PATCH /api/v1/staples/{staple_id}`, also support `add_to_current_list: bool = False` (or clean `POST /api/v1/staples/{staple_id}/add-to-list` that sets `is_active=True` AND adds the staple immediately to the current week's shopping list if one exists, auto-resolving `household_product_links`!). That makes the Staples **`+ Add to List`** button work instantaneously whether the user already generated this week's list or hasn't yet!

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Deals Page (`frontend/src/pages/DealsPage.tsx`) (#8–#12):**
   - **Header (#12):** Remove the **`Import Flyer Text`** button and modal trigger from the `/deals` header (keep **`Refresh Weekly Ads`** + **`+ Quick Add`**).
   - **Search placeholder (#9):** Update search input placeholder to `Search item, category, or store…`.
   - **Deal Tiles (#8, #10, #11):**
     - Remove the redundant **`Flipp`** source pill from tiles.
     - Remove the **Delete** trash icon from synced circular deal tiles (optionally show Delete only when `deal.source === 'manual'`).
     - Add a crisp **`+ Add to List`** button on every deal tile (calling `POST /api/v1/deals/{deal_id}/add-to-list`). Cross-check against the current week's shopping list (`GET /api/v1/shopping-lists/current`) so deals already on the list show **`✓ On List`**!
3. **Shopping List Page (`frontend/src/pages/ShoppingPage.tsx`) (#14–#17):**
   - **Top Toolbar (#14):**
     - Rename `"Sync list"` to **`Refresh from This Week`** with concise muted subtitle *"Updates from this week's dinners, routines & needed staples"*.
     - Remove the over-engineered top checkboxes (`Include staples`, `Include optional ingredients`) — always send clean defaults (`include_staples: true, include_optional_ingredients: true, include_routines: true`).
     - Remove the oversized duplicate **`Copy List`** button from the top toolbar; keep clean compact copy icons on the list / per-store headers!
   - **Instant Quick-Filter (#15):** Add a search input (`Filter items, aisle, or recipe…`) above the store sections that filters rows client-side in real time.
   - **Row Layout & Single Dismiss/Remove Action (#16, #17):**
     - **Remove default per-row `"Search <item> on <Store>"` buttons.**
     - Render an external link pill **only** when `item.preferred_product_url` is set (`★ Saved product` / `item.preferred_product_label`), plus a subtle compact icon button to link/edit a saved product URL (`PHASE-2D`).
     - Align the item checkbox + title/qty/deal badge on the left (with quiet muted provenance subtitle `For: Tacos` underneath), and the compact **store dropdown** + **single remove/dismiss button** (`Trash2` / `X`) on the right.
     - Clicking the single remove/dismiss button: for `source_type === 'manual'`, deletes the item; for meal/staple/routine items, patches `status: 'have_at_home'` so refreshing from This Week won't re-add it. Move `have_at_home` items out of the active list into a compact collapsed **`Already at home (N)`** section at the bottom with 1-tap `Restore` buttons!
     - Keep Phase 3D's per-store `StoreCapabilityBadge` and `Add to Instacart Cart` store-header actions completely intact!
4. **Staples Page (`frontend/src/pages/StaplesPage.tsx`) (#18–#20):**
   - Preserve the Phase 3C `Pantry Staples | Breakfasts & Lunches` tab switcher cleanly.
   - Remove **Cadence** (`Weekly`/`Biweekly`/`As needed`) and **Group** (`staple_group`) filters, badges, and form dropdowns everywhere in the Pantry Staples view (group simply by Store or Category/Aisle!).
   - Replace the ON/OFF toggle slider on every staple row with an explicit **`+ Add to List`** (when inactive) / **`✓ On Next List`** (when active) button (calling `POST /api/v1/staples/{id}/add-to-list` when activating, and `PATCH is_active: false` when toggling off), alongside clean **Edit** and **Delete** icons.
   - Streamline the inline Staple Edit & Quick-Add forms to just: `Item name`, `Qty`, `Unit`, `Category / Aisle`, `Store`, and optional `Saved Product URL`.

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. `GET /api/v1/deals?q=bakery` returns bakery deals; `GET /api/v1/deals?q=hannaford` returns Hannaford deals (tenant-scoped).
2. `POST /api/v1/deals/{deal_id}/add-to-list` creates the week's shopping list if missing, adds the item with `store_id`, `category`, `deal_badge`, and any matching `household_product_links`, and is idempotent on repeat calls (no duplicate items); rejects cross-tenant `deal_id` with `404`.
3. `POST /api/v1/staples/{staple_id}/add-to-list` marks the staple active (`is_active=True`) and adds it to the current week's shopping list when present (tenant-scoped).
4. `POST /api/v1/shopping-lists/generate` includes active staples across all legacy cadences by default.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `DealsPage` test: no `Import Flyer Text` button in header, no `Flipp` pill or Delete icon on synced Flipp deal cards, clicking `+ Add to List` calls `/api/v1/deals/{id}/add-to-list` and updates to `✓ On List`.
- `ShoppingPage` test: verifies `Refresh from This Week` button, live filter narrows visible items, no default `"Search ... on Hannaford"` button appears on unlinked items (while `★ Saved product` DOES appear when `preferred_product_url` is set), and single remove/dismiss moves a meal item into collapsed `Already at home`.
- `StaplesPage` test: verifies no Cadence or Group dropdowns render in add/edit forms, no ambiguous toggle slider exists, and `+ Add to List` / `✓ On Next List` works cleanly.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
