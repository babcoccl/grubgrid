# Spec: UX4-A — Card Layout Hierarchy, Unified Breakfast/Kid-Lunch Shopping Editor & Post-Deploy Resilience

> **Spec ID:** `UX4-A`  
> **Status:** Ready for Devin.ai *(run after `PHASE-4B` merges to `main`)*  
> **Target Branch:** `feat/ux4-a-card-hierarchy-lunches-and-resilience`  
> **Recommended Devin Model:** Lite *(zero DB migration; focused backend 500 CORS handler, polling backoff, unified card breakfast/kid-lunch item editors, and clean card layout ordering)*  
> **Prerequisites:** `PHASE-4B` merged (`main` at Alembic `0018`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`, `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md`

---

## 1. Objective

Resolve four live-testing issues spotted while testing `PHASE-4A` and automated deploys—with **zero database migrations**:
1. **Post-Redeploy CORS / Infinite Polling Resilience (#1):**
   - Add a clean global exception handler in `backend/app/main.py` so unexpected `500` responses always pass through `CORSMiddleware` (returning JSON with `Access-Control-Allow-Origin` instead of masquerading as a CORS block in Chrome).
   - Prevent `WeeklyPlanSection.tsx`'s 2-second pending-enrichment polling from spinning forever on transient network/redeploy `502` errors: stop polling after 3 consecutive fetch errors, surface a clear inline *"Connection briefly interrupted — click Retry"* banner with a 1-click **Retry** button, and auto-recover cleanly once the API is reachable.
2. **Unified, Shopping-Connected Breakfast & Individualized Kid-Lunch Editors Right on Each Card (#2):**
   - Give **Lunches** the same `✎` edit control as **Breakfast**, opening a compact inline editor right on the card where parents can configure **each individual child's** lunch items (`Main (Pack)` like `"Sandwich bread"`, `"Peanut butter"` + `Snacks (Pack & School)` like `"Apples"`, `"Pretzel packs"`) alongside their `Pack` / `School + snacks` / `Off` mode—automatically creating/updating that child's `school_lunch` `RoutineMealTemplate` so those items **immediately flow into the weekly Shopping List**!
   - Make **Breakfast's** `✎` editor consistent: show and let the user quickly add/remove weekday breakfast shopping items (backing the active `breakfast` `RoutineMealTemplate`, e.g., `"Cereal"`, `"Milk"`, `"Yogurt & Granola"`) **OR** assign a **Prepared Meal** (e.g., *Breakfast Casserole*) for that day!
3. **Compact `+ Favorite` Pill at the Top of the Card (#3):**
   - Remove the large bottom `Save Favorite` button next to `Reroll ▾`, and place a compact **`+ Favorite`** pill button (`Heart` icon `size-3`, `text-xs`, emerald tint) up in the **top header / badge row** of `status === 'candidate'` (`New Idea`) cards!
4. **Card Vertical Hierarchy — Breakfast & Lunches Above Feedback (#4):**
   - Reorder `DinnerSlotCard` top-to-bottom so **Feedback (`Loved` / `OK` / `Skip` / `Never Again`)** is always the **bottommost** section of the card (`mt-auto`), with the quiet **Breakfast & Lunches** section sitting cleanly *above* Feedback!

### Explicit Non-Goals (Out of Scope for UX4-A)
- **Zero new Alembic migrations** (reuses existing `routine_meal_templates`, `routine_meal_items`, `meal_plan_day_breakfasts`, and `meal_plan_day_lunches`).
- Do **NOT** implement deferred Phase 5 integrations (`4C` Receipts, `4D` School Calendar PDF import, `4E` DAKboard feeds).

---

## 2. Backend Specification (`backend/`)

### 2.1 Global Unhandled Exception Handler Preserving CORS (`backend/app/main.py`)
- Ensure unexpected exceptions inside FastAPI routes return a sanitized JSON `500` (`{"detail": "Internal server error"}`) **inside** `CORSMiddleware` (registering an `@app.exception_handler(Exception)` handler that logs the traceback via `logger.exception(...)` and returns `JSONResponse(status_code=500, content={"detail": "Internal server error"})`, verifying that `CORSMiddleware` attaches `Access-Control-Allow-Origin` for allowed origins even on `500`!).
- Preserve FastAPI's normal `HTTPException` and `RequestValidationError` responses untouched.

### 2.2 Quick Kid-Lunch & Breakfast Routine Upsert Convenience (`backend/app/routines/router.py` — Optional Helper or Existing CRUD)
- Existing `GET / POST / PATCH /api/v1/routines` already supports per-person `school_lunch` (`person_id`) and `breakfast` templates with `items` (`display_name`, `quantity`, `unit`, `item_role`, `per_occurrence`).
- Verify `POST /api/v1/routines` and `PATCH /api/v1/routines/{template_id}` cleanly accept minimal quick-add items (e.g. `display_name="Peanut butter"`, `quantity=None`, `unit=None`, `category="pantry"`, `item_role="main"`, `per_occurrence=False`) with zero friction, and add a tiny convenience query on `GET /api/v1/meal-plans/current` (or fetch `GET /api/v1/routines` lazily when the user opens `✎` on the card!).

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types` (if any schema changed).
2. **Polling Resilience & Clean Recovery (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - In `planQuery`:
     - Set `retry: 1` (single quick retry on transient network hiccup).
     - In `refetchInterval(query)`: stop polling (`return false`) if `query.state.errorUpdateCount >= 3` (preventing infinite console-flood loops during a server restart!).
   - When `planQuery.error` or `generate.error` occurs with a network error (`Failed to fetch` / `Load failed`), show a clear, calm banner: *"Could not reach SupperGrid right now (the server may be restarting). Try again in a few seconds."* paired with a 1-click **`Retry`** button (`planQuery.refetch()` / clear mutation error) so the user never has to manually reload the browser tab!
3. **Top-to-Bottom `DinnerSlotCard` Hierarchy (`frontend/src/components/WeeklyPlanSection.tsx`):**
   Reorder planned dinner cards strictly as follows:
   1. **Top Header Row:** `DayBadge` on left; on right: cook-time pill (`35 min`) + compact **`+ Favorite`** pill button (`Heart` `size-3`, `px-2 py-0.5 text-xs`, calling `saveFavorite.mutate()`) ONLY when `meal.status === 'candidate'`! *(Remove `Save Favorite` from the bottom action area!)*
   2. **Dinner Hero Body:** Optional `MealPhoto` (from `PHASE-4B`), Title link, `New Idea`/`Favorite` + `SafetyBadge` + pending/failed shimmer/retry, 1-sentence `recipe_summary`, single-row Deal pill + `+N` overflow, compact Kid Fork / Pre-Prep icon pills, and **`Reroll ▾`** split button (with inline `mealPicker` when opened).
   3. **Quiet Breakfast & Lunches Section (`DayBreakfastLunchSection`):** Rendered cleanly **above** `FeedbackBar` (`border-t border-stone-200/70 pt-2.5 mt-3 text-xs`).
   4. **Feedback Section (`FeedbackBar`):** Rendered **last / bottommost** on the card (`mt-auto border-t border-stone-200 pt-2.5`), keeping ratings aligned at the bottom edge across cards!
4. **Unified Inline `✎` Editors for Breakfast AND Individualized Kid Lunches (`WeeklyPlanSection.tsx`):**
   - **Breakfast row (`☀ Breakfast` + `✎`):**
     - Clicking `✎` opens a compact inline panel with two clear modes:
       1. **`Options & Shopping Items`:** Displays quick-options summary + the household's weekday breakfast routine shopping items (loaded from `GET /api/v1/routines?period=breakfast`) as removable chips (e.g., `Cereal ×`, `Milk ×`, `Yogurt & Granola ×`) with a 1-line inline `+ Add shopping item` input (`e.g. "Oatmeal"`) that immediately saves to the household's `breakfast` routine (creating one automatically if none exists!) so it flows into the weekly Shopping List!
       2. **`Prepared Meal`:** Pick a saved meal (e.g., *Breakfast Casserole*) for this day (or `Skip`).
   - **Lunches row (`🎒 Lunches` + per-kid 1-tap pills + `✎`):**
     - Keep the 1-tap `Emma: Pack ⇄` / `Leo: School + snacks ⇄` pills right on the line for instant weekly toggling.
     - Add a matching **`✎`** button at the right end of the `Lunches` row (exact same pattern as Breakfast!).
     - Clicking `✎` opens a compact inline panel where the parent selects a kid tab (e.g., `Emma` | `Leo` | `Household`) and sees/edits:
       - That kid's mode for this day (`Pack`, `School + snacks`, `Off`)
       - **Their packed-lunch shopping items** (loaded from that kid's `school_lunch` routine, or auto-creating `"Emma's School Lunch"` on first item add!):
         - Chip list showing each item + compact `Main` / `Snack` role badge + remove `×`
         - Quick 1-line inline add row: `Item name (e.g. Peanut butter, Sandwich bread, Apples)` + `Main (Pack)` / `Snack (Pack & School)` selector + `Add` button!
         - Quiet helper note: *"Items added here automatically populate your weekly Shopping List based on each kid's Pack vs. School + snacks days."* + link to `Manage all routines →` (`/staples?tab=routines`).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **CORS Preserved on Unhandled `500`:** Triggering an unhandled exception on an endpoint with a valid `Origin` header returns HTTP `500`, sanitized `{"detail": "Internal server error"}`, AND includes `Access-Control-Allow-Origin`!
2. **Quick Routine Item Creation:** Creating a per-kid `school_lunch` routine with minimal items (`"Sandwich bread"` `item_role="main"`, `"Peanut butter"` `item_role="main"`, `"Apples"` `item_role="snack"`) via `POST /api/v1/routines` flows directly into `POST /api/v1/shopping-lists/generate` and scales cleanly when that kid flips to `school_plus_snacks`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `WeeklyPlanSection` test:
  - Verifies `+ Favorite` renders as a compact pill in the **top** card header for `candidate` meals (not next to `Reroll ▾` at the bottom).
  - Verifies DOM order inside `DinnerSlotCard`: **Breakfast & Lunches** appears **before** `FeedbackBar`, and `FeedbackBar` is the **last** section in the card.
  - Verifies clicking `✎` on `Lunches` lets the user select a child (e.g., `Emma`), add `"Peanut butter"` (`Main`), and calls `POST`/`PATCH /api/v1/routines` with `person_id = emma.id` and `period = 'school_lunch'`.
  - Verifies clicking `✎` on `Breakfast` allows adding a breakfast shopping item (updating the `breakfast` routine) OR switching to a Prepared Meal.
  - Verifies network-error state shows a friendly retry banner with a clickable `Retry` button instead of spinning forever.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
