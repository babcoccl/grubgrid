# Spec: UX2-B — Meals Standardization, App-Wide Kid Fork Toggle & Compact Recipe Cards

> **Spec ID:** `UX2-B`  
> **Status:** Ready for Devin.ai *(run after `UX2-A` merges to `main`)*  
> **Target Branch:** `feat/ux2-b-meals-standardization-and-kid-fork-toggle`  
> **Recommended Devin Model:** Lite *(household setting boolean in `settings_json`, clean component refactoring, in-place expanded meal editor, compact text ingredient list)*  
> **Prerequisites:** `UX2-A` merged  
> **Reference Docs:** `AGENTS.md`, `docs/06-ux-v2-feedback-log.md` (items #21–#31), `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

---

## 1. Objective

Standardize SupperGrid's **Meals & Recipe Cards** into a clean, scannable recipe experience and make **Kid Fork** an optional app-wide preference (`docs/06-ux-v2-feedback-log.md` #21–#31):
1. **App-Wide `Enable Kid Fork` Toggle (#24):** Add `enable_kid_forks: bool = True` to `households.settings_json` (exposed cleanly on `HouseholdOut` / `HouseholdUpdateRequest` and in Settings). When disabled, hide Kid Fork callouts, fields, badges, and planner Kid Fork prompt instructions cleanly across the entire app.
2. **Standardized Recipe Cards Leading With What's Involved (#21, #22, #23):**
   - Whether added by casual text or recipe URL, every meal renders as one consistent **Recipe Card** leading with a concise summary of what making the meal involves (prep/cook time, key components/method preview, ingredient count)—never dominated by Kid Fork text.
   - Remove internal origin pills (`"text casual"`, `"recipe url"`, `"ai discovered"`, `"meal helper"`) from meal cards and detail headers.
3. **Direct `Edit` (In-Place Expanded) & Unburied `Delete` (#25, #26, #31):**
   - Put `Edit` and `Delete` (with inline confirmation) directly on every meal card in `/meals` and on the `MealDetailPage` read header—no more clicking into Edit just to delete!
   - Clicking `Edit` on a `/meals` card expands a spacious in-place editor right inside the card (or full-width modal/drawer over `/meals`) without navigating away from `/meals`.
4. **Compact Plain-Text Ingredient List & Streamlined Editor (#27, #28, #29, #30):**
   - On `MealDetailPage`, remove checkboxes, bulky bordered ingredient cards, and stacked category pills—render ingredients as a **compact, clean plain-text list** (`1.5 lb Chicken thighs`, `1 head Broccoli (optional)`).
   - In the meal editor, streamline inline ingredient rows to `Name`, `Qty`, `Unit`, `Optional`, and (when Kid Forks enabled) `Kid Fork`—omitting inline Store/Category clutter unless needed.

### Explicit Non-Goals (Out of Scope for UX2-B)
- **Zero new Alembic migrations** (`enable_kid_forks` lives in existing `households.settings_json`).
- Do **NOT** modify Deals, Shopping List, or Staples pages (covered by `UX2-C`).

---

## 2. Backend Specification (`backend/`)

### 2.1 App-Wide `enable_kid_forks` Household Setting (`backend/app/households/`)
1. On `Household` (`backend/app/households/models.py`), add property:
   ```python
   @property
   def enable_kid_forks(self) -> bool:
       value = (self.settings_json or {}).get("enable_kid_forks", True)
       return bool(value) if isinstance(value, bool) else True
   ```
2. Expose `enable_kid_forks: bool = True` on `HouseholdOut` and optional `enable_kid_forks: bool | None = None` on `HouseholdUpdateRequest` (`backend/app/households/schemas.py`).
3. In `PATCH /api/v1/households/current` (`backend/app/households/router.py` / `service.py`), persist `enable_kid_forks` into `household.settings_json` (creating a fresh dict copy so SQLAlchemy tracks JSONB mutation).
4. In `backend/app/planner/engine.py`: when `not context.household.enable_kid_forks`, omit Kid Fork instructions from `_weekly_prompt()` / `_reroll_prompt()` and suppress generating `custom_kid_notes` on slots.

### 2.2 Meal Summary Preview Field (`backend/app/meals/schemas.py` + `service.py`)
- Add a computed, lightweight `recipe_summary: str | None = None` field to `MealSummaryOut` (derived cleanly from the main component's first sentence of `instructions`, or comma-joined component names, or `raw_input` truncated to ~140 chars—zero DB migration!). That guarantees every meal card on `/meals` immediately shows *what's actually involved in making the dish*!

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Global Kid Fork Toggle (`SettingsPage.tsx` + app-wide gating) (#24):**
   - Add a clear toggle in `SettingsPage.tsx` (inside Household & Planning Defaults): **`Enable Kid Fork notes`** *(helper text: "Show parallel kid-friendly meal variations on recipes and weekly plans. Turn off if your household doesn't use kid forks.")*.
   - Read `const kidForksEnabled = session?.household.enable_kid_forks ?? true` across `WeeklyPlanSection.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`, and `MealEditor`: when `false`, hide all `Kid Fork:` callouts, `kid_variation_notes` inputs, and `for_kid_variation` toggles cleanly.
3. **Standardized Meal Cards with Direct Actions & In-Place Expanded Editor (`frontend/src/pages/MealsPage.tsx` + shared `frontend/src/components/MealEditor.tsx`) (#21, #22, #23, #25, #26, #31):**
   - Extract the meal edit form into a clean reusable `MealEditor` component shared by both `MealsPage` and `MealDetailPage`.
   - On each card in `MealsPage`:
     - **Remove `"text casual"`, `"recipe url"`, `"ai discovered"`, `"meal helper"` pills.**
     - Lead with the **Meal Title** (links to `/meals/:id`), **total cook time** pill, **protein/method icon**, `SafetyBadge`, and the concise **`recipe_summary`** preview (2-line clamp) showing what's involved in cooking the meal.
     - Keep Kid Fork (only if `kidForksEnabled` and present) as a compact single-line muted hint below the summary—never dominating the card.
     - Add direct **`Edit`** and **`Delete`** buttons (with clean inline `"Delete? Confirm / Cancel"` confirmation) right in the card footer!
     - Clicking **`Edit`** expands `MealEditor` in-place (spanning full width `col-span-full` inside the grid or a spacious centered modal/sheet over `/meals`, fetching `GET /api/v1/meals/{id}` on open) so users can edit and save without navigating away from `/meals`.
4. **Compact Plain-Text Ingredients & Unburied Delete on Recipe Detail (`frontend/src/pages/MealDetailPage.tsx`) (#27, #28, #29, #30, #31):**
   - Remove `source_type` origin pills from the detail header (keep clickable `Open source recipe ↗` link when `source_url` exists).
   - Place **`Delete`** directly next to **`Edit Meal`** in the read-mode header (with confirmation).
   - Replace the checkboxed, bordered ingredient cards and stacked category pills with a **compact plain-text bulleted list** (e.g., `• 1.5 lb Chicken thighs`, `• 1 head Broccoli (optional)` — plus inline `(kid fork)` text only when `kidForksEnabled && for_kid_variation`).
   - In `MealEditor` (#30), keep each inline ingredient row crisp and scannable: `Ingredient name`, `Qty`, `Unit`, `Optional` checkbox, and (when `kidForksEnabled`) `Kid fork` checkbox, plus remove row `×` (preserving existing `category` and `default_store_id` silently on save without cluttering every row with extra dropdowns!).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. `PATCH /api/v1/households/current` with `{"enable_kid_forks": false}` persists to `settings_json` and returns `enable_kid_forks=False` on `GET /api/v1/auth/me` and `GET /api/v1/households/current`.
2. `GET /api/v1/meals` populates `recipe_summary` from main component instructions/components cleanly.
3. Planner omits Kid Fork prompt guidance when `enable_kid_forks=False`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `MealsPage` test: verifies `"text casual"` pills are absent, `recipe_summary` displays on cards, direct `Edit` expands the in-place `MealEditor` without route change, and direct `Delete` confirms & removes a meal.
- `MealDetailPage` test: verifies ingredients render as a compact text list with **zero checkboxes** and **zero stacked category pills**, and `Delete` is visible in read mode without entering Edit.
- Kid Fork toggle test: when `enable_kid_forks` is `false`, Kid Fork callouts and inputs do not render on `WeeklyPlanSection`, `MealsPage`, or `MealDetailPage`.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
