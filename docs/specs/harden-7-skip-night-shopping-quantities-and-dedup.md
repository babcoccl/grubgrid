# Spec: HARDEN-7 — Visible Night Skip/Restore Controls, Shopping Embedded-Quantity Dedup & Reliable Quantities

> **Spec ID:** `HARDEN-7`  
> **Status:** Ready for Devin.ai *(zero DB migrations — attaches GPU Outpost for live enrichment prompt verification!)*  
> **Target Branch:** `fix/harden-7-skip-night-shopping-dedup-and-quantities`  
> **Recommended Devin Model:** **Devin SWE 2.1+** *(full-stack deterministic parser + enrichment prompt + frontend card UX)*  
> **Outpost Required:** **Yes — attach GPU Outpost (`LLM_DISABLE_THINKING=true`, isolated local throwaway DB)** *(mandatory per `docs/04-devin-execution-playbook.md` because `_enrichment_user_prompt()` is updated!)*  
> **Prerequisites:** Latest `main` (post-`ONBOARD-6`, Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/04-devin-execution-playbook.md`, `backend/app/shopping/aggregator.py`, `backend/app/meals/enrichment.py`, `frontend/src/components/WeeklyPlanSection.tsx`

---

## 1. Objective

Resolve three real-world daily-driver issues reported from live testing:
1. **Obvious Night Skip & Restore Controls (`WeeklyPlanSection.tsx`):** Right now, removing/skipping a planned weeknight dinner requires discovering `Skip this night` buried inside the Reroll dropdown/sheet. Add an immediately visible **Trash icon button** on planned dinner cards that flips the night to `skip` (with a reachable floating **Undo** snackbar restoring the exact previous dinner!), AND add a prominent 1-tap **`+ Plan dinner`** button on skipped (`Unplanned nights`) cards to turn that night back on cleanly.
2. **Eliminate Shopping Duplicates Caused by Embedded Quantities/Sizes (`backend/app/shopping/aggregator.py` + `enrichment.py`):** Today, `"Yellow onions"` (`grocery_merge_key -> "onion"`) and `"1 large Yellow onion"` (`grocery_merge_key -> "1 yellow onion"` because leading digits are kept!) fail to merge and render as two separate rows on the shopping list—and the `"1 large "` embedded inside `display_name` leaves `quantity=None`! Add a deterministic embedded-quantity extractor and strengthen `grocery_merge_key()` + unit unification so both existing DB recipes and newly enriched recipes merge cleanly into one row with a clean display name and combined total.
3. **Reliable Approximate Quantities on Shopping List Items (`backend/app/meals/enrichment.py` + `aggregator.py`):** Tighten `_enrichment_user_prompt()` so newly generated/enriched recipes always output clean item names (never baking `"1 large"` or `"2 lbs"` into `display_name`) AND realistic approximate numeric `quantity` + canonical `unit` for every grocery ingredient—paired with an honest fallback (`"as needed"` for pantry/seasonings, `"for N meal(s)"` for unquantified older grocery items) so shoppers aren't left staring at blank quantity rows!

---

## 2. Backend Scope (Zero DB Migrations)

### 2.1 Deterministic Embedded-Quantity Extractor & Stronger `grocery_merge_key()` (`backend/app/shopping/aggregator.py`)
1. Add a pure deterministic helper `extract_embedded_quantity(name: str, quantity: float | None = None, unit: str | None = None) -> tuple[str, float | None, str | None]`:
   - Parses leading quantity expressions baked into `name`, including:
     - Integers (`"1"`, `"2"`), decimals (`"1.5"`, `"14.5"`), fractions (`"1/2"`, `"3/4"`), mixed numbers (`"1 1/2"`), common unicode fractions (`"½"`, `"¼"`, `"¾"`, `"⅓"`, `"⅔"`), and simple ranges (`"1-2"` or `"1 to 2"` → take upper bound so shoppers don't under-buy!).
     - Optional parenthesized package size after a count (e.g., `"1 (14.5 oz) can diced tomatoes"` → `quantity=14.5, unit="oz"` or `"1 can"` with clean name `"Diced tomatoes"`; `"2 (15 oz) cans black beans"` → `quantity=30.0, unit="oz"` or `2 can` with clean name `"Black beans"`).
     - Optional leading unit token matching `UNIT_ALIASES` (plus `"stalk"`, `"stalks"`, `"sprig"`, `"sprigs"`, `"slice"`, `"slices"`, `"carton"`, `"cartons"`, `"container"`, `"containers"`, `"tub"`, `"tubs"`, `"jar"`, `"jars"`, `"pinch"`, `"dash"`) and optional `"of"` connector (`"2 lbs of ground beef"` → `2.0, "lb", "Ground beef"`).
     - Leading size/freshness adjectives when stripped alongside a leading number (e.g., `"1 large Yellow onion"` → `clean_name="Yellow onion"`, rescued `quantity=1.0`, `unit="count"`!).
   - **Never clobber valid explicit `quantity`/`unit`:**
     - If `quantity` is already `not None`, still strip the redundant leading quantity/unit prefix from `name` (e.g., `display_name="1 large Yellow onion", quantity=1.0, unit=None` → `clean_name="Yellow onion"`, keeping `quantity=1.0`!).
     - If `quantity is None`, populate `quantity` (and `unit`, defaulting to `"count"` for bare countable items like `"1 large Yellow onion"` or `"2 bell peppers"`) from the parsed prefix!
     - Never strip numbers that are part of an ingredient's identity rather than a leading count (e.g., `"2% milk"`, `"80/20 ground beef"`, `"five spice"`, `"half and half"` — require a space/delimiter after the quantity and guard `%`, `80/20`, `90/10`, `93/7`, `half and half` explicitly!).
   - Preserve clean Title/Sentence capitalization on `clean_name` (e.g., `"1 large Yellow onion"` → `"Yellow onion"`).
2. **Harden `grocery_merge_key(name: str) -> str`:**
   - Run `extract_embedded_quantity(name)` first so leading numbers, fractions, ranges, and unit tokens (`"1 large Yellow onion"`, `"2 cups chopped yellow onions"`, `"14.5 oz diced tomatoes"`) strip cleanly BEFORE word filtering & singularization!
   - Confirm:
     - `grocery_merge_key("Yellow onions") == grocery_merge_key("1 large Yellow onion") == "onion"`
     - `grocery_merge_key("3 cloves garlic") == grocery_merge_key("Garlic") == "garlic"`
     - `grocery_merge_key("2 lbs boneless skinless chicken breasts") == grocery_merge_key("Chicken breast") == "chicken breast"`
     - Distinct varieties remain strictly separate: `"red onion"` ≠ `"onion"`, `"green onion"` ≠ `"onion"`, `"sweet potato"` ≠ `"potato"`, `"2% milk"` ≠ `"almond milk"`, `"80/20 ground beef"` merges safely with `"ground beef"` only if appropriate or stays clean without breaking `"80/20"`.
3. **Smarter Unit Unification, Representative Name & Honest Fallback in `aggregate_items()`:**
   - Normalize every `IngredientInput` through `extract_embedded_quantity()` before grouping!
   - **Clean `_representative()` selection:** Prefer clean names without leading digits or prep modifiers (`"Yellow onion"` / `"Yellow onions"` over `"1 large Yellow onion"` or `"Finely diced yellow onion"`).
   - **Unit unification across compatible buckets:**
     - If a group has both `None` (unitless) and `"count"`, merge `None` into `"count"` (so `2` + `1 count` renders cleanly as `"3"` — drop the word `"count"` or format bare counts as `"3"` when clean, wait: check existing tests in `backend/tests/` for `"count"` expectations! If existing tests assert `"3 count"`, keep `"3 count"`; if they accept `"3"` or `"3 count"`, match existing unit tests cleanly!).
     - If a group has both `"oz"` and `"lb"`, convert `"oz"` → `"lb"` (`oz / 16`, rounded to 2 decimals) so `1 lb + 8 oz` merges cleanly into `"1.5 lb"`.
     - If a group has both `"tsp"` and `"tbsp"`, convert (`tsp / 3`) into `"tbsp"`; if both `"tbsp"` and `"cup"`, convert (`tbsp / 16`) into `"cup"`.
   - **Honest fallback when `not quantified` (all contributing rows had `quantity=None` even after embedded extraction):**
     - If the item is a pantry seasoning/oil/condiment (`category == "pantry"` or matches common seasonings like salt, pepper, oil, spices, herbs, cooking spray) → `quantity_display = "as needed"`.
     - Otherwise, if it is meal-sourced (`meal_ids` non-empty) → `quantity_display = f"for {len(meal_ids)} meal{'s' if len(meal_ids) != 1 else ''}"` (e.g., `"for 1 meal"`, `"for 2 meals"`), so shoppers always see an honest estimate cue instead of a blank pill!
     - *(Check existing backend/frontend shopping tests: keep manual items or staple-only items with `quantity=None` unaffected if existing tests expect `quantity_display is None` for unquantified manual items!)*

### 2.2 Clean Ingredient Extraction & Approximate Quantities in Meal Enrichment (`backend/app/meals/enrichment.py`)
1. In `_normalize_enrichment_result(result)`:
   - Run `extract_embedded_quantity(ingredient.display_name, ingredient.quantity, ingredient.unit)` on every `EnrichedIngredient` before persisting so any LLM slip (like `"1 large Yellow onion"` with `quantity=None`) is cleaned at write time!
2. In `_enrichment_user_prompt(...)`:
   - Strengthen the ingredient normalization sentence with two crisp rules:
     - *"For every entry in `ingredients`, put ONLY the clean grocery item name in `display_name` (never put quantities, units, or sizes like '1 large' or '2 lbs' inside `display_name`)."*
     - *"Always include a realistic approximate numeric `quantity` and canonical `unit` (`lb`, `oz`, `cup`, `tbsp`, `tsp`, `clove`, `can`, `bag`, `box`, `pack`, `bunch`, `head`, `count`) scaled for the household on every grocery ingredient; only leave `quantity` null for 'to taste' salt, pepper, or optional garnishes."*

---

## 3. Frontend Scope — Obvious Night Skip (`Trash2`) & 1-Tap Restore (`+ Plan dinner`) (`WeeklyPlanSection.tsx`)

1. **Visible Skip (`Trash2`) Button on Planned Dinner Cards (`slot.slot_type === 'planned_meal'`):**
   - Right alongside `Reroll` and `▾` (`More reroll options`), add a clean, accessible icon button:
     - `<Trash2 className="size-4" aria-hidden="true" />`
     - `aria-label="Skip ${dayName} dinner"` and `title="Skip this night"`
     - `min-h-11 min-w-11` touch target, calm secondary styling (`btn btn-secondary px-2.5 text-stone-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:text-stone-400 dark:hover:border-red-900 dark:hover:bg-red-950/50 dark:hover:text-red-300`) so it's immediately discoverable without screaming danger!
   - Clicking it immediately patches `{ slot_type: 'skip' }` (same as choosing `Skip this night` in the menu — keep `Skip this night` in the menu too for completeness!) and displays a floating **Undo** snackbar (`role="status"`, `aria-live="polite"`, `.surface-floating`, matching Shopping's Undo toast above the mobile bottom nav!):
     - Copy: `"Skipped ${dayName} dinner."` + **`Undo`** button (`min-h-10`) that restores `{ slot_type: 'planned_meal', meal_id: previousMealId }` in 1 tap (auto-clearing after 8 seconds or on next action).
   - Respect `disabled={busy}` and hide on `plan.status === 'completed'`.
2. **Visible 1-Tap `+ Plan dinner` Button on Skipped Cards (`slot.slot_type === 'skip'` in `Unplanned nights`):**
   - On skipped cards (when `plan.status !== 'completed'`), render a clear **`+ Plan dinner`** button (`<Plus className="size-4" aria-hidden="true" /> Plan dinner`, `aria-label="Plan dinner for ${dayName}"`, `min-h-11`) right beside `Dinner options ▾`!
   - Clicking **`+ Plan dinner`** calls `onReroll(slot, 'any')` (immediately picking a safe dinner and moving the card cleanly back up into the active week!).
   - Keep `Dinner options ▾` right next to it so users can still choose `Pick a saved meal…`, `Leftovers`, or `Eat Out`.

---

## 4. Mandatory GPU Outpost Verification (`docs/04-devin-execution-playbook.md`)

Because `_enrichment_user_prompt()` is modified, run a live smoke verification on the **GPU Outpost** (`LLM_PROVIDER=openai`, `LLM_DISABLE_THINKING=true`, isolated throwaway Postgres DB — NEVER touch production!):
1. Enrich 3 realistic dinner briefs (e.g., *"Beef Tacos with yellow onion and salsa"*, *"Sheet Pan Honey Garlic Salmon with broccoli"*, *"One-Pot Creamy Tuscan Chicken with garlic and spinach"*).
2. Verify all 3 pass `MealEnrichmentResult` on first try with full numbered cooking steps (zero `HARDEN-5` regression!).
3. Verify every produce/meat/dairy grocery ingredient has a clean `display_name` (zero leading numbers/sizes like `"1 large"`) AND a realistic numeric `quantity` + canonical `unit`.
4. Run `aggregate_items()` across those 3 enriched meals + a legacy row `"1 large Yellow onion"` (`quantity=None`) + `"Yellow onions"` (`quantity=2, unit="count"`) and confirm zero duplicate onion/garlic rows and clean combined quantities!
5. Record a brief sanitized summary table of the live GPU Outpost run in the PR description (zero LAN IPs, hostnames, or credentials!).

---

## 5. Verification & Acceptance Criteria
1. **Backend Pytest (`backend/tests/` — 100% offline):**
   - `extract_embedded_quantity` & `grocery_merge_key` tests covering:
     - `"Yellow onions"` (`qty=2, unit="count"`) + `"1 large Yellow onion"` (`qty=None`) → **1 row**, clean display name, combined quantity `3` (`3 count` / matching existing format)!
     - `"3 cloves garlic"` (`qty=None`) + `"Garlic"` (`qty=2, unit="clove"`) → **1 row**, `5 clove`!
     - `"1-2 tbsp olive oil"`, `"1/2 cup sour cream"`, `"1 (14.5 oz) can diced tomatoes"`, `"2 lbs ground beef"` all extract cleanly.
     - Protected numbers stay untouched: `"2% milk"`, `"80/20 ground beef"`, `"half and half"`.
     - Distinct varieties never false-merge: `"red onion"` ≠ `"yellow onion"`, `"green onion"` ≠ `"onion"`, `"sweet potato"` ≠ `"potato"`.
     - Unit unification: `1 lb + 8 oz` → `1.5 lb`; `None + count` merges cleanly.
     - Honest unquantified fallback: pantry seasoning → `"as needed"`, unquantified meal grocery → `"for 1 meal"` / `"for 2 meals"`.
   - Enrichment normalization test confirming `_normalize_enrichment_result` cleans embedded quantities at save time.
2. **Frontend Vitest & E2E (`frontend/src/tests/planner.test.tsx`, `frontend/e2e/04-this-week-meals-and-breakfast-lunch.spec.ts`):**
   - Planned dinner card renders `Skip {Day} dinner` trash button; clicking skips the night, displays the floating `Undo` snackbar, and clicking `Undo` restores the exact previous meal!
   - Skipped card in `Unplanned nights` renders `Plan dinner for {Day}` (`+ Plan dinner`); clicking triggers reroll to restore a dinner on that night.
   - Zero `375px` / `390px` horizontal overflow with the added trash icon on mobile cards!
3. **Quality Gates (`AGENTS.md`):**
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q` all pass.
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass.
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green.
