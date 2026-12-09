# Spec: UX3-C — Fuzzy Shopping List Deduplication, Deal-Vendor Routing & Move-to-Primary Actions

> **Spec ID:** `UX3-C`  
> **Status:** Ready for Devin.ai *(run after `UX3-B` merges to `main`)*  
> **Target Branch:** `feat/ux3-c-shopping-list-fuzzy-dedup`  
> **Recommended Devin Model:** Lite *(pure-Python normalizer + aggregator/router/deal-routing integration + lightweight ShoppingPage Move-to-Primary buttons, zero DB migrations)*  
> **Prerequisites:** `UX3-B` merged  
> **Reference Docs:** `AGENTS.md`, `backend/app/shopping/aggregator.py`, `backend/app/shopping/router.py`, `backend/app/shopping/current_list.py`, `frontend/src/pages/ShoppingPage.tsx`

---

## 1. Objective

Make the weekly Shopping List accurately deduplicated and cleanly segmented by grocery vendor—with **zero database migrations** and **zero LLM latency**:
1. **Deterministic Fuzzy Deduplication (`grocery_merge_key`):** Eliminate duplicate items caused by singular/plural and minor recipe-modifier differences (e.g., Staple `"Eggs"` + Recipe `"1 Egg"` or `"2 large eggs"`, `"Tomatoes"` + `"Fresh tomato"`, `"Chicken thighs"` + `"Boneless skinless chicken thigh"`), while strictly protecting distinct grocery items (`sweet potato` ≠ `baby potato`, `red onion` ≠ `green onion`, `whole milk` ≠ `almond milk`).
2. **Accurate Deal-Vendor Store Segmentation:** Fix `POST /api/v1/shopping-lists/generate` so ingredients driven by a secondary grocer's weekly deal (e.g., a **Shaw's** or **Market Basket** deal matched on a planned meal slot) actually match and get assigned to **that deal's store** (Shaw's / Market Basket) instead of falling through into the household's primary store (Hannaford)!
3. **1-Click `"Move to <Primary Store>"` Controls on Secondary Stores (`ShoppingPage.tsx`):** Provide a lightweight, low-clutter button/link on secondary-store items (e.g., **`→ Hannaford`**) AND a **`Move all to Hannaford`** header link on each secondary-store section so shoppers can instantly collapse a secondary store into their primary store when they don't want to make an extra stop.
4. **Improved Deal & Household Product Memory Matching:** Match weekly `StoreDeal`s and `HouseholdProductLink`s using exact canonical match first, falling back cleanly to `grocery_merge_key()`.

### Explicit Non-Goals (Out of Scope for UX3-C)
- **Zero new Alembic migrations.**
- Do **NOT** call an LLM for shopping-list deduplication (keep generation instant and deterministic).
- Do **NOT** change `canonicalize()`'s existing storage format for `pantry_staples` unique constraints (keep `canonicalize()` backward-compatible and introduce `grocery_merge_key()` specifically for grocery matching & merging!).

---

## 2. Backend Specification (`backend/`)

### 2.1 Deterministic `grocery_merge_key()` (`backend/app/shopping/aggregator.py`)
Create pure-Python helper `grocery_merge_key(name: str) -> str`:
1. **Normalize text:**
   - Lowercase, replace hyphens/slashes/commas/parentheticals with spaces (e.g., `"extra-virgin olive oil"` → `"extra virgin olive oil"`, `"eggs (large)"` → `"eggs large"`), strip punctuation (`'`, `.`, `,`), collapse whitespace.
2. **Strip ONLY safe, non-differentiating recipe qualifiers (curated allowlist):**
   - Multi-word phrases stripped first (word-boundary safe):
     `extra large`, `extra virgin`, `boneless skinless`, `skinless boneless`, `all purpose`, `room temperature`, `at room temperature`, `finely chopped`, `freshly ground`, `freshly grated`, `thinly sliced`, `roughly chopped`, `cut into`, `for serving`, `to taste`, `as needed`.
   - Single-word non-differentiating size/prep/freshness modifiers stripped (ONLY if removing them leaves at least 1 meaningful noun word!):
     `large`, `medium`, `small`, `jumbo`, `fresh`, `organic`, `raw`, `boneless`, `skinless`, `unsalted`, `salted`, `pure`, `ripe`, `chopped`, `diced`, `minced`, `sliced`, `shredded`, `grated`, `crushed`, `cubed`, `peeled`, `seeded`, `trimmed`, `halved`, `quartered`, `beaten`, `melted`, `softened`, `divided`, `optional`, `plain`, `lean`.
   - **CRITICAL SAFETY GUARD — NEVER strip differentiating grocery varieties/types:**
     - Words like `sweet`, `baby`, `red`, `green`, `yellow`, `white`, `brown`, `black`, `cherry`, `roma`, `grape`, `whole`, `skim`, `almond`, `oat`, `soy`, `coconut`, `greek`, `cheddar`, `mozzarella`, `parmesan`, `cream`, `sour`, `ground`, `smoked`, `spicy`, `mild`, `hot`, `dried`, `frozen`, `canned`, `rotisserie`, `italian`, `sesame`, `peanut`, `sunflower`, `apple`, `maple`, `balsamic`, `apple cider`, `rice`, `gluten`, `free`, `low`, `sodium` MUST NEVER be stripped!
     - Thus: `"whole milk"` ≠ `"almond milk"`, `"baby potatoes"` ≠ `"sweet potatoes"` ≠ `"russet potatoes"`, `"red onion"` ≠ `"green onion"`, `"cheddar cheese"` ≠ `"parmesan cheese"`, `"ground beef"` ≠ `"beef chuck"`, `"olive oil"` ≠ `"sesame oil"`.
3. **Grocery Singularization per word (`_singularize_word`):**
   - Explicit irregular map:
     - `tomatoes -> tomato`, `potatoes -> potato`, `loaves -> loaf`, `halves -> half`, `leaves -> leaf`, `berries -> berry`, `cherries -> cherry`, `strawberries -> strawberry`, `blueberries -> blueberry`, `raspberries -> raspberry`, `blackberries -> blackberry`, `cranberries -> cranberry`, `tortillas -> tortilla`, `chiles -> chili`, `chilies -> chili`, `cloves -> clove`, `bunches -> bunch`, `peaches -> peach`, `radishes -> radish`, `anchovies -> anchovy`.
   - Protected words (never strip trailing `s`):
     - `hummus`, `asparagus`, `couscous`, `molasses`, `oats`, `grits`, `greens`, `peas`, `beans` *(optional: `beans -> bean` is fine as long as both `"black beans"` and `"black bean"` map to `"black bean"`!)*, `lentils`, `chips`, `fries`, `noodles`, `macaroni`, `spaghetti`, `swiss`, `tahini`, `salsa`, `pesto`, `tofu`.
   - Regular rules:
     - `len(word) > 4 and word.endswith("ies")` → `word[:-3] + "y"`
     - `len(word) > 4 and word.endswith(("ches", "shes", "xes", "zes"))` → `word[:-2]`
     - `len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is"))` → `word[:-1]`
4. **Fallback:** If stripping leaves an empty string, fall back cleanly to `" ".join(name.strip().lower().split())`.

### 2.2 Upgrade `aggregate_items()` (`backend/app/shopping/aggregator.py`)
1. Group incoming `entries` by `merge_key = grocery_merge_key(entry.canonical_name or entry.display_name)` instead of raw `entry.canonical_name.strip().lower()`.
2. **Choose the cleanest representative `canonical_name` and `display_name` per merged group:**
   - Prefer an entry with `source_type == "staple"` first (e.g., `"Eggs"` over `"Large egg"`), else `"routine"`, else the shortest clean non-empty `display_name` (so `"Eggs"` wins over `"Large eggs, beaten"`!).
   - Set `AggregatedItem.canonical_name` to that representative's canonical name (or `merge_key` if missing).
3. **Preserve store & preferred product URL priority:**
   - Prefer `default_store_id` from a `"staple"` / `"routine"` entry first when multiple entries have stores (so your Eggs staple's assigned store wins cleanly!), falling back to any other entry's `default_store_id`.
   - Same for `preferred_product_url`.
4. **Quantity aggregation:**
   - Keep exact unit summing (`1 count + 2 count = 3 count`), and when combining a staple package unit with a recipe count (e.g., `1 dozen` staple + `2 count` recipe, or `1 dozen` + `2` unitless), keep clean human-readable display (`1 dozen + 2 count` or `1 dozen + 2`) without dropping either!
   - Deduplicate unquantified vs. quantified entries cleanly: if a staple has `1 dozen` (`Eggs`) and a recipe has `quantity=None` (`Eggs`), keep `1 dozen` cleanly without appending `" + as needed"` when the quantified staple already covers it (or keep `" + as needed"` only when all meal sources conflict—specifically: if `source_type` mix includes a quantified staple and an unquantified entry, avoid noisy `"1 dozen + as needed"`).

### 2.3 Shopping Router, Deal-Vendor Routing, Current List & Product Links (`backend/app/shopping/`)
1. **Deal-to-Ingredient Matching & Vendor Store Assignment (`backend/app/shopping/router.py`):**
   - Build `slot_deal_ids_by_meal: dict[uuid.UUID, set[str]]` from `slots` (`slot.meal_id -> set(slot.matched_deal_ids)`).
   - Add a deterministic helper `_match_deal_for_item(item, deals, slot_deal_ids_by_meal) -> StoreDeal | None` with three clean tiers:
     1. **Tier 1 (Meal-Linked Plan-Matched Deals — highest priority!):** Among deals whose `str(deal.id)` is in the `matched_deal_ids` of any meal in `item.source_meal_ids`:
        - Check exact `deal.normalized_ingredient == item.canonical_name`,
        - Else check `grocery_merge_key(deal.normalized_ingredient) == grocery_merge_key(item.canonical_name)`,
        - Else check **safe token-subset overlap** over `grocery_merge_key` tokens (ignoring generic pack/cut adjectives like `assorted`, `family`, `value`, `pack`, `bone`, `in`, `center`, `cut`, `style`, `select`, `choice`): e.g., Shaw's deal `"Assorted Pork Chops"` (`{"pork", "chop"}`) matches recipe ingredient `"Bone-in pork chops"` (`{"pork", "chop"}`) or `"Pork chops"` (`{"pork", "chop"}`) — requiring at least 1 meaningful shared noun token AND all non-generic tokens of the shorter side present (never matching 1-word generic `"sauce"` or `"oil"` against unrelated items!).
     2. **Tier 2 (Exact or `grocery_merge_key` Match Across Plan-Matched Deals):** Match any deal in `plan_matched_deal_ids` via exact `canonical_name` or `grocery_merge_key`.
     3. **Tier 3 (Exact or `grocery_merge_key` Match Across All Weekly Deals):** Match any `StoreDeal` for the week via exact `canonical_name` or `grocery_merge_key`.
   - **Store Assignment Priority (`auto_store_id`):**
     - When `deal` is a **plan-matched deal** (`str(deal.id) in plan_matched_deal_ids`), route the item to **`deal.store_id`** (e.g., Shaw's or Market Basket!) so deal-driven items are clearly segmented under the vendor that proposed the deal!
     - Otherwise keep existing priority: `item.default_store_id or (deal.store_id if deal else primary)`.
   - **Preserving Prior Store Assignments vs. Fresh Deals:**
     - Key `preserved` and `manual_canonicals` by `grocery_merge_key(row.canonical_name)` so previously marked `have_at_home` / `purchased` items and manual/deal stock-ups match merged items (`"Large eggs"` ↔ `"Eggs"`) without creating duplicates!
     - When an existing item in `preserved` was previously on `primary` (Hannaford) with `deal_badge is None` (auto-defaulted, not on sale), and now a **new plan-matched deal** from another store (e.g., Shaw's) matches that item (`deal is not None and str(deal.id) in plan_matched_deal_ids`), assign `deal.store_id` so refreshing from This Week moves newly deal-driven items into their deal vendor's section! (If the user already explicitly moved an item that *already* had that same `deal_badge` to `primary`, preserve their override.)
2. **Bulk Move Store Items Endpoint (Optional Clean Helper or Existing PATCH):**
   - Add a lightweight tenant-scoped endpoint **`POST /api/v1/shopping-lists/{list_id}/move-store-items`** (`{ from_store_id: uuid.UUID, to_store_id: uuid.UUID, statuses: list[Status] = ["needed", "in_cart"] }`) that validates both stores belong to `ctx.household_id`, updates matching items' `store_id = to_store_id`, re-resolves `preferred_product_url`/`preferred_product_label` from `household_product_links` for `to_store_id`, and returns hydrated `ShoppingListOut`. (Makes **"Move all to Hannaford"** atomic in 1 request!)
3. **Household Product Memory Lookup (`backend/app/shopping/router.py` / `product_links.py`):**
   - Update `resolve_household_product_link()` so it checks:
     1. Exact `(canonical_name, store_id)`
     2. Exact `(canonical_name, None)`
     3. Fuzzy merge-key `(grocery_merge_key(canonical_name), store_id)`
     4. Fuzzy merge-key `(grocery_merge_key(canonical_name), None)`
   - That guarantees a saved product URL for `"Baby potatoes"` automatically attaches when a recipe lists `"Baby potato"` or `"Fresh baby potatoes"`!
4. **Deal & Staple Add-to-List Dedup (`backend/app/shopping/current_list.py`):**
   - In `upsert_list_item()`, load non-purchased items on `shopping.id` (scoped to `ctx.household_id` and `store_id` when set) and match by exact `canonical_name` first, then by `grocery_merge_key(row.canonical_name) == grocery_merge_key(canonical_name)`! So clicking `+ Add to List` on a `"Large Eggs"` deal revives/badges the existing `"Eggs"` row instead of creating a second row.

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **1-Click `"Move to <Primary Store>"` Controls on Secondary Store Sections (`frontend/src/pages/ShoppingPage.tsx`):**
   - Identify `primaryStore = stores.find((store) => store.is_primary_curbside) ?? null`.
   - For every secondary store section (`store && primaryStore && store.id !== primaryStore.id`):
     - **Store Header Link Button:** Add a subtle, compact button/link right in the store header (e.g., **`Move all to ${primaryStore.name}`** with `ArrowRight` icon) calling `POST /api/v1/shopping-lists/{list_id}/move-store-items` (`from_store_id: store.id, to_store_id: primaryStore.id`) so a shopper can collapse a 1–2 item secondary-store stop into their primary store in one click.
     - **Per-Item Quick Move Link:** On each item row inside a secondary store section, render a quiet, compact text/icon button (e.g., **`→ ${primaryStore.name}`** with `aria-label="Move ${item.display_name} to ${primaryStore.name}"`) calling `PATCH /api/v1/shopping-lists/{list_id}/items/{item.id}` with `{ store_id: primaryStore.id }` (alongside the existing store dropdown for moving to any other store).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **`grocery_merge_key()` Unit Tests (Positive Merges & Negative Guards):**
   - **Must merge (identical key):**
     - `"Eggs"`, `"Egg"`, `"Large eggs"`, `"Organic large egg"`, `"eggs, beaten"`
     - `"Tomatoes"`, `"Tomato"`, `"Fresh diced tomatoes"`
     - `"Chicken thighs"`, `"Boneless skinless chicken thigh"`, `"Fresh chicken thighs"`
     - `"Olive oil"`, `"Extra-virgin olive oil"`, `"Extra virgin olive oil"`
     - `"Baby potatoes"`, `"Baby potato"`, `"Fresh baby potatoes"`
     - `"Garlic cloves"`, `"Garlic clove"`
   - **Must NOT merge (distinct keys — regression guards!):**
     - `"Sweet potatoes"` vs `"Baby potatoes"` vs `"Russet potatoes"`
     - `"Whole milk"` vs `"Almond milk"` vs `"Coconut milk"`
     - `"Red onion"` vs `"Green onion"` vs `"Yellow onion"`
     - `"Cheddar cheese"` vs `"Parmesan cheese"` vs `"Cream cheese"`
     - `"Ground beef"` vs `"Beef chuck"`
     - `"Olive oil"` vs `"Sesame oil"`
     - `"Hummus"` stays `"hummus"` and `"Asparagus"` stays `"asparagus"` (no broken singularization).
2. **End-to-End Shopping List Merge & Deal-Vendor Routing Tests:**
   - Active staple `"Eggs"` (`1 dozen`, assigned to Hannaford with saved `preferred_product_url`) + planned dinner ingredient `"1 large egg"` produces **exactly 1** shopping list item (`"Eggs"`, Hannaford, carrying the saved `preferred_product_url` and `source_meal_ids`).
   - Planned meal with a **Shaw's** deal in `slot.matched_deal_ids` (e.g., `"Assorted Pork Chops"`) and recipe ingredient `"Bone-in pork chops"` assigns that shopping list item to **Shaw's** (NOT Hannaford!) with the Shaw's deal badge, while non-deal ingredients from the same meal remain assigned to the primary store (Hannaford).
   - `POST /api/v1/shopping-lists/{list_id}/move-store-items` moves all Shaw's items to Hannaford in one request, re-resolves Hannaford product links, and rejects cross-tenant `store_id`s (`400`/`404`).
   - Adding a deal for `"Large Eggs"` via `POST /api/v1/deals/{id}/add-to-list` updates the existing `"Eggs"` item with the deal badge instead of creating a duplicate row.
   - Saved `household_product_links` entry for `"Baby potatoes"` attaches automatically to a recipe ingredient `"Fresh baby potato"`.
   - Multi-tenant isolation remains strictly enforced across all lookups.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `ShoppingPage` test:
  - Secondary store section (Shaw's) displays per-item `→ Hannaford` quick-move button (calling `PATCH` with `store_id: hannaford.id`) AND store-header `Move all to Hannaford` button (calling `POST /move-store-items`).
  - Primary store section (Hannaford) does NOT render redundant `→ Hannaford` / `Move all to Hannaford` controls.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
