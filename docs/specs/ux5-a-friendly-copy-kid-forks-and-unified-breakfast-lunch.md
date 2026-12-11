# Spec: UX5-A — User-Friendly App Copy Sweep, Reliable Kid Fork Notes & Unified Minimalist Breakfast/Lunch Pickers

> **Spec ID:** `UX5-A`  
> **Status:** Ready for Devin.ai *(run on current `main` after `PLANNER-1`)*  
> **Target Branch:** `feat/ux5-a-copy-kid-forks-and-breakfast-lunch-pickers`  
> **Recommended Devin Model:** Lite *(zero DB migrations; surgical enrichment/planner kid-fork fix, `settings_json` custom chip memory, unified picker component, and copy polish; 100% offline tests)*  
> **Prerequisites:** `PLANNER-1` (`0ec6c3d`) merged (`main` at Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Resolve three live usability findings discovered right after shipping `PLANNER-1` and `ONBOARD-5`, with **zero database migrations** (staying at Alembic `0022`):

1. **Warm, Plain-English Copy Sweep Across the App (`frontend/`):**
   - Replace overly literal, robotic, or implementation-focused UI labels (e.g., `"Writing full recipes & matching dish photos"`, `"standardized AI planning contract"`, `"Enriching with AI…"`, `"Start your family meal corpus"`, `"View JSON contract"`) with calm, user-friendly kitchen language (e.g., `"Writing recipes"`, `"Learning your family's tastes and kitchen setup…"`, `"Writing recipe…"`, `"Add your first family meals"`, `"View profile details (advanced)"`).
2. **Restore Reliable Kid Fork Notes on Generated Non-Favorite Recipes (`backend/app/meals/enrichment.py`, `backend/app/planner/engine.py`):**
   - Fix the two bugs causing newly generated non-favorite meals to render zero Kid Fork notes when `enable_kid_forks` is enabled:
     1. `_enrichment_user_prompt()` previously only requested `kid_variation_notes` inside the conditional *"If the user provides only a short dish name..."* (ignoring AI-discovered / scraped web recipes!) and didn't check `household.enable_kid_forks`.
     2. Stage 4 ratio rebalancing/repair (`install_web_new` / `_scraped_new_meal`) clears `slot.custom_kid_notes = None`, leaving cards empty unless `meal.kid_variation_notes` is populated during enrichment.
3. **Unified Minimalist Breakfast & Lunch Common-Option Pickers (`backend/` + `frontend/`):**
   - Make Breakfast and Lunches on This Week cards share the **exact same minimalist interaction pattern**: 1-tap curated common option chips + a compact custom input that **automatically remembers** custom options in `households.settings_json` for future 1-tap reuse across weeks/devices (with tiny `×` remove buttons on custom chips!).
   - Keep the 1-tap per-kid **`Pack` / `School + snacks` / `Off`** pills on the card (preserving automatic shopping-list lunch scaling!) and keep optional saved prepared breakfast recipes cleanly accessible.
   - **Remove** the confusing `"Add breakfast shopping item"` and `"Lunch shopping item (Main / Snack)"` routine-CRUD boxes from dinner cards, leaving one clean link (**`Manage weekly groceries →`** pointing to `/staples?tab=routines`) for recurring grocery items.

### Explicit Non-Goals (Out of Scope for UX5-A)
- **Zero Alembic migrations** (`custom_breakfast_options` and `custom_lunch_options` live cleanly inside existing `households.settings_json` JSONB!).
- Do **NOT** remove `/staples?tab=routines` (`RoutinesManager` remains the dedicated home for recurring breakfast/lunch grocery items!).
- Do **NOT** weaken any allergy safety or ratio-enforcement invariants.

---

## 2. Backend Specification (`backend/`)

### 2.1 Reliable Kid Fork Generation on All Enriched & Planned Meals (`enrichment.py`, `planner/engine.py`)
1. **`backend/app/meals/enrichment.py`:**
   - In `_enrich_meal_task()`, load `enable_kid_forks = household.enable_kid_forks if household is not None else True` alongside `preferred_recipe_sites`.
   - Pass `enable_kid_forks: bool = True` into `_enrichment_user_prompt(title, raw_input, scraped_text, *, enable_kid_forks=True)`:
     - When `enable_kid_forks` is `True`: explicitly instruct the LLM for **every** recipe (casual descriptions, recipe URLs, AND AI-discovered/scraped meals—not just 2-word dish names!):
       `"Always provide a concise, dish-specific kid_variation_notes tip (under 140 characters) explaining an easy parallel kid-friendly tweak for THIS exact meal (e.g., holding back sauce/glaze, keeping veggies separate, mild seasoning, or plain pasta/rice/protein on the side). Never repeat generic boilerplate and only set null if the dish is already completely plain for kids."`
     - When `enable_kid_forks` is `False`: instruct `"Set kid_variation_notes to null (kid variations are disabled for this household)."` and normalize `meal.kid_variation_notes = None` on save when disabled (unless the user explicitly provided kid notes in their own input).
   - *(Note: `WeeklyPlanSection.tsx` already displays `slot.custom_kid_notes ?? meal.kid_variation_notes`, so populating `meal.kid_variation_notes` during enrichment automatically ensures even Stage 4-rebalanced/repaired web meals show a dish-specific Kid Fork note as soon as enrichment finishes!)*
2. **`backend/app/planner/engine.py` (`_planner_system_prompt`):**
   - When `context.household.enable_kid_forks` is `True`, strengthen the Stage 3 instruction slightly from *"When helpful..."* to:
     `"For each dinner where kids might prefer a simpler plate (sauces, spice, glazes, or mixed dishes), write a short, meal-specific custom_kid_notes tip tailored to that exact dish; NEVER repeat the same generic sentence across multiple nights."`

### 2.2 Remembered Custom Breakfast & Lunch Options in `households.settings_json` (`households/`, `planner/`)
1. **Model & Schemas (`backend/app/households/models.py`, `schemas.py`, `service.py`):**
   - Add properties on `Household`:
     - `custom_breakfast_options -> list[str]` (reading `(self.settings_json or {}).get("custom_breakfast_options", [])`)
     - `custom_lunch_options -> list[str]` (reading `(self.settings_json or {}).get("custom_lunch_options", [])`)
   - Expose `custom_breakfast_options: list[str] = Field(default_factory=list, max_length=12)` and `custom_lunch_options: list[str] = Field(default_factory=list, max_length=12)` on `HouseholdOut` and optional updatable fields on `HouseholdUpdateRequest` (trimmed, non-empty, case-insensitive deduplicated, each item `<= 60` chars, max 12 items).
2. **Auto-Remember Helper (`backend/app/planner/service.py`):**
   - Define the curated preset sets (case-insensitive) matching the frontend:
     - `DEFAULT_BREAKFAST_OPTIONS = {"cereal", "oatmeal", "eggs & toast", "yogurt & fruit", "pancakes / waffles", "smoothies", "bagels"}`
     - `DEFAULT_LUNCH_OPTIONS = {"sandwiches", "leftovers", "wraps", "snack box", "soup & crackers", "salad", "mac & cheese"}`
   - Helper `_remember_custom_option(household: Household, key: Literal["custom_breakfast_options", "custom_lunch_options"], value: str | None, defaults: set[str]) -> None`:
     - Ignore `None`, blank, or strings `> 60` chars.
     - Support comma-separated multi-pick values cleanly: split on `,`, strip each segment; for each segment not in `defaults` and not already in `settings_json[key]` (case-insensitive), append it (keeping the 12 most recent entries) and reassign `household.settings_json = dict(settings_json)` so SQLAlchemy JSONB dirty-tracking persists it reliably!
   - Call `_remember_custom_option(...)`:
     - Inside `upsert_day_breakfast(...)` when `mode == "options"` and `options_text` is non-empty!
     - Inside `upsert_day_lunch(...)` when `notes` is non-empty!
   - Ensure `hydrate_plan()` projects `DayPersonLunchOut.notes` (check if `DayPersonLunchOut` already exposes `notes` or `summary`; if `notes` is not yet on `DayPersonLunchOut`, add `notes: str | None = None` cleanly so the card pill and picker show the exact saved lunch option for that child/day!).

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:**
   - Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types`.

2. **User-Friendly Copy Sweep (All User-Facing Labels Warm & Plain-English):**
   Update overly literal / developer-speak copy across components and pages:
   - **`frontend/src/components/WeekGenerationProgress.tsx`:**
     - Stage 1 title: `"Picking this week's dinners"` · detail: `"Balancing your favorites, weekly deals, and new ideas…"`
     - Stage 2 title: **`"Writing recipes"`** · detail: `"Preparing recipes…"` / `"Prepared {ready} of {total}…"`
   - **`frontend/src/components/onboarding/OnboardingLaunchScreen.tsx`:**
     - Profile: `"Setting up your family profile"` · `"Learning your family's tastes and kitchen setup…"`
     - Deals: `"Checking local grocery deals"` · `zip ? \`Looking up weekly sales near ${zip}…\` : 'Skipped — no ZIP code added.'`
     - Plan: `"Picking your first week of dinners"` · `"Balancing your preferences, deals, and fresh ideas…"`
     - Recipes: **`"Writing recipes"`** · `"Preparing recipes…"`
     - Shopping: `"Building your shopping list"` · `"Gathering ingredients and checking off pantry basics…"`
     - Subtitle under heading: `"Getting your dinners, recipes, and shopping list ready."`
   - **`frontend/src/pages/MealsPage.tsx`:**
     - `"Enriching with AI…"` → **`"Writing recipe…"`**
     - `"Start your family meal corpus"` → **`"Add your first family meals"`**
     - `"Legacy stock photos are still cached on {n} meal(s)."` → **`"{n} meal(s) still have older stock photos."`**
   - **`frontend/src/components/MealEditor.tsx`:**
     - `"AI enrichment is still running — save will be enabled once it finishes so you don't overwrite fresh ingredients."` → **`"This recipe is still finishing up — saving will unlock in a moment."`**
   - **`frontend/src/pages/MealDetailPage.tsx`:**
     - `"Recipe enrichment needs a hand"` → **`"Could not finish this recipe"`**
   - **`frontend/src/pages/SettingsPage.tsx`:**
     - `"Rebuild Profile"` / `"Rebuilding…"` → **`"Refresh profile"`** / **`"Refreshing…"`**
     - `"View JSON contract"` → **`"View profile details (advanced)"`**
   - **`frontend/src/components/StoreCapabilityBadge.tsx`:**
     - Keep concise & friendly: `'Digital Cart'` / `'Manual List'` (or `'Online Cart'` / `'In-Store List'` — wait: keep existing E2E assertions green if any test checks `Digital Cart` / `Manual`!).

3. **Unified Minimalist Breakfast & Lunch Pickers (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - Refactor `DayBreakfastLunchFooter` so **Breakfast** and **Lunches** share ONE cohesive, minimalist picker experience (reusing a clean shared `QuickOptionChips` helper!):
   - **Closed Footer (Quiet 2-Line Design Preserved):**
     - **Line 1 (`☀ Breakfast`):** Displays current breakfast label (e.g. `Cereal, Fruit`, `Eggs & Toast`, `Skipped`, or `Add breakfast…`) + `✎` button (`aria-label="Edit breakfast for {dayName}"`). Clicking either the label or `✎` toggles the Breakfast picker.
     - **Line 2 (`🎒 Lunches`):** Keeps the existing 1-tap per-kid mode pills (`Emma: Pack` / `Emma: School + snacks` / `Emma: Off` — appending `· {lunch.notes}` cleanly when a lunch option like `Sandwiches` is selected, e.g., `Emma: Pack · Sandwiches`!) + `✎` button (`aria-label="Edit lunches for {dayName}"`).
   - **Breakfast Picker (when opened):**
     - **1-tap Common Option Chips** (curated: `Cereal`, `Oatmeal`, `Eggs & Toast`, `Yogurt & Fruit`, `Pancakes / Waffles`, `Smoothies`, `Bagels` + household's remembered `custom_breakfast_options`, each custom chip having a tiny `×` button to forget it via `PATCH /api/v1/households/current`!):
       - Clicking a chip toggles it directly in the selected options (saving immediately or via a clean `Save` button—immediate 1-tap save OR single-tap chip select + `Save`? Even cleaner: **1-tap chip immediately saves** single-choice or updates `optionsText` + auto-saves, OR allow multi-pick chips + `Custom…` + `Save` + `Skip` pill!). Wait: let's specify **1-tap chips toggle selection with instant `Save` button** (matching `Skip` & `Saved recipe…` cleanly and preventing double-mutation flicker when selecting e.g. `Cereal` + `Fruit`!) + compact **`Custom…`** input (`aria-label="Breakfast options"`, `placeholder="Add custom option (remembered)…"`) + **`Skip`** toggle chip + compact **`Or pick a saved recipe…`** `<select>` (keeping `Prepared Meal` weekend breakfasts like *Breakfast Casserole* super easy—no multi-tab maze!).
     - **REMOVE** the `"Add breakfast shopping item"` input and routine-item pill list from the dinner card completely!
     - Include one quiet link at the bottom: **`Manage weekly groceries →`** (`/staples?tab=routines`).
   - **Lunches Picker (when opened — Identical Minimalist Pattern!):**
     - Child selector tabs (when `lunches.length > 1`, same compact row) + **`Pack` / `School + snacks` / `Off`** mode pills.
     - **1-tap Common Lunch Chips** (curated: `Sandwiches`, `Leftovers`, `Wraps`, `Snack Box`, `Soup & Crackers`, `Salad`, `Mac & Cheese` + household's remembered `custom_lunch_options`, with tiny `×` remove button on custom chips!) + compact **`Custom…`** input (`aria-label="Lunch option"`, `placeholder="Add custom lunch (remembered)…"`) + **`Save`** button (calling `PUT /api/v1/meal-plans/{plan_id}/days/{day_of_week}/lunch` with `{ person_id, mode, notes }`!).
     - **REMOVE** the `"Lunch shopping item"` input, `"Main (Pack) / Snack"` dropdown, and routine-item pill list from the dinner card completely!
     - Include the same single quiet link at the bottom: **`Manage weekly groceries →`** (`/staples?tab=routines`).
   - Because `DayBreakfastLunchFooter` no longer edits routine items inline, remove the unused `routinesQuery` and `updateRoutine` mutation from `DayBreakfastLunchFooter` (making every dinner card lighter and faster!).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Kid Fork Generation:**
   - `_enrichment_user_prompt(..., enable_kid_forks=True)` explicitly instructs `kid_variation_notes` for full/scraped recipes (not only short 2-word names); when `enable_kid_forks=False`, enrichment instructs and saves `kid_variation_notes = None`.
   - Enriching an AI-discovered scraped candidate meal with `enable_kid_forks=True` persists `meal.kid_variation_notes` cleanly and exposes it on `PlanSlotMealOut`.
2. **Remembered Custom Breakfast & Lunch Options:**
   - Saving a custom `options_text` (`"Avocado toast"`) via `PUT /meal-plans/{id}/days/{day}/breakfast` automatically appends `"Avocado toast"` to `household.settings_json["custom_breakfast_options"]` (deduplicated, capped at 12, never duplicating default presets like `"Cereal"`).
   - Saving custom `notes` (`"Thermos pasta"`) via `PUT /meal-plans/{id}/days/{day}/lunch` automatically appends `"Thermos pasta"` to `household.settings_json["custom_lunch_options"]` and returns `notes: "Thermos pasta"` on hydrated `DayPersonLunchOut`.
   - `PATCH /api/v1/households/current` cleanly updates/removes items from `custom_breakfast_options` and `custom_lunch_options`, strictly scoped to `ctx.household_id`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- Update Vitest tests cleanly:
  - `frontend/src/tests/planner.test.tsx` (`"Writing recipes"`)
  - `frontend/src/tests/meals.test.tsx` (`"Writing recipe…"`)
  - `frontend/src/tests/settings_household_profile.test.tsx` (`"Refresh profile"`, `"View profile details (advanced)"`)
  - `frontend/src/tests/phase4a.test.tsx` & `frontend/src/tests/ux4a.test.tsx`: verify unified Breakfast & Lunch common-option pickers (curated chips + custom remembered chips + `×` forget + prepared breakfast recipe select + zero inline shopping-item CRUD boxes on dinner cards!).
- Update `frontend/e2e/04-this-week-meals-and-breakfast-lunch.spec.ts`:
  - Verify picking a curated & custom breakfast option (and prepared breakfast recipe flowing to Shopping List), picking a curated & custom lunch option + cycling kid lunch modes, seeing the remembered custom option chip appear on another day's card, and adding recurring breakfast/lunch grocery items cleanly via `/staples?tab=routines`!
- Verify all **31/31** Playwright E2E tests (`scripts/run_e2e.sh`) pass cleanly (including Desktop + Mobile `390px` zero horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI export sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green).
