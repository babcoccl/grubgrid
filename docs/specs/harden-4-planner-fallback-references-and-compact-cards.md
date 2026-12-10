# Spec: HARDEN-4 — Planner Slot Fallback Reliability, Favorite Reference/Photo Backfill & Compact Thumbs Feedback Cards

> **Spec ID:** `HARDEN-4`  
> **Status:** Ready for Devin.ai *(run on current `main` after `PHASE-4B2`)*  
> **Target Branch:** `feat/harden-4-planner-fallback-and-compact-cards`  
> **Recommended Devin Model:** Lite *(tightly scoped backend + `FeedbackBar` polish; zero DB migrations; zero OpenAPI breaking changes; 100% offline tests)*  
> **Prerequisites:** `PHASE-4B2` (`a23b6e0`) merged (`main` at Alembic `0019`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0016-linked-recipe-thumbnails-and-future-ai-imagery.md`, `docs/specs/phase-4b2-recipe-link-photos-and-attribution.md`

---

## 1. Objective

Resolve three real-world usability and reliability issues observed immediately after deploying `HARDEN-3` and `PHASE-4B2`, with **zero database migrations** (staying at Alembic `0019`):

1. **Prevent Dropped Dinner Nights & Fix Misleading `"safe meals"` Warning (`backend/app/planner/engine.py`):**
   - Fix Stage 4's `_resolve_weekly_choices()` fallback so a dinner night (such as Friday) is never dropped to `"skip"` when the LLM omits a day, hallucinates an unknown UUID, or repeats an earlier meal while scraped web candidates are available.
   - Replace the hardcoded `"Not enough safe meals were available to fill every dinner night"` catch-all string so `"safe"` is ONLY used when hard allergies actually excluded meals.
2. **Make Similar-Recipe & Linked-Photo Discovery Reliable for Both New Meals and Favorites (`backend/app/meals/`, `backend/app/planner/router.py`):**
   - Eliminate silent SearXNG timeouts under parallel enrichment / bulk refresh (`4.0s` → `8.0s` timeout + bounded SearXNG concurrency + single retry on transient timeout).
   - Give multi-reference photo lookup enough total time (`3.5s`/page, `12.0s` total during enrichment) so stalling on references #1–#2 doesn't starve reference #3.
   - Auto-backfill missing `reference_recipes` and linked photos in the background whenever an existing `"active"` favorite is placed on This Week (`generate` / `reroll`), and auto-fetch a linked photo in the same click when a user clicks **"Find similar recipes"** (`POST /{meal_id}/find-references`).
   - Persist newly discovered `reference_recipes` even when `POST /{meal_id}/refresh-image` returns `404`.
3. **Slim Down Tall Weekly Dinner Cards — Simple Thumbs Up / Thumbs Down (`frontend/`):**
   - Remove the multi-row per-person member names and `Loved / OK / Skipped` reaction matrix from weekly dinner cards (`WeeklyPlanSection.tsx`), replacing it with a compact single-row **Thumbs Up / Thumbs Down** icon bar (+ optional `Add note` toggle and post-thumbs-down `Block forever` option).
   - Preserve full feedback controls (and per-person reactions) on `MealDetailPage.tsx` so zero backend capabilities or detail-page workflows are lost.

### Explicit Non-Goals (Out of Scope for HARDEN-4)
- **Zero Alembic migrations** (stay at Alembic `0019`).
- **Zero OpenAPI schema breaking changes** (existing feedback ratings `loved` | `ok` | `skip_for_now` | `never_again` and `person_reactions` remain untouched on the backend).
- Do **NOT** touch Onboarding Wizard UI (`/onboarding` is the next dedicated sprint).
- Do **NOT** make live internet/SearXNG/LLM calls inside `pytest`, `vitest`, or Playwright E2E.

---

## 2. Backend Specification (`backend/`)

### 2.1 Stage 4 Slot Fallback & Accurate Warning Copy (`backend/app/planner/engine.py`)
1. **Always Allow Web-Scraped Fallback for Empty Days (`_resolve_weekly_choices`):**
   - Remove the `and (existing_choice_rejected or new_choice_rejected)` guard on the `_scraped_new_meal(...)` fallback (around line 1744). Whenever `meal_id is None and new_meal is None` and no fresh unused favorite is available, Stage 4 MUST try `_scraped_new_meal(...)` regardless of whether the LLM omitted the day (`proposal is None`), hallucinated an unknown UUID (`candidate is None`), or duplicated an earlier meal.
2. **Relaxed-Avoid Web Fallback Before Ever Skipping a Night:**
   - If still empty after trying fresh favorites, fresh scraped web meals, relaxed-avoid favorites, and `rejected_new_meal`:
     1. Try `_scraped_new_meal(...)` relaxing the recent-regeneration `avoid` list (excluding ONLY `used_title_keys` and `used_source_urls` from the current week!) and validate through `_sanitize_new_meal(...)` so hard allergies remain 100% enforced.
     2. If still empty, try an unused `discovery.results` search result (building a safe `SlimProposedNewMeal` from `result.title`, `result.snippet`, and `result.url`, passing through `_is_non_dinner_candidate` and `_sanitize_new_meal(...)`!) excluding only `used_title_keys` and `used_source_urls`.
   - Only if every single safe favorite and discovered candidate is genuinely exhausted does the slot become `slot_type = "skip"`.
3. **Accurate User-Facing Warning Copy:**
   - Check whether hard blocking allergies are active for the household (`has_hard_allergies = bool(context.allergies) or any(person.block_household_plan and person.allergies for person in context.people)`).
   - When a slot still cannot be filled:
     - If `has_hard_allergies`: append `"Not enough safe meals were available to fill every dinner night"`.
     - Otherwise: append `"Could not find enough distinct meals to fill every dinner night."`

### 2.2 Resilient SearXNG Reference Search & Photo Headroom (`references.py`, `images.py`, `enrichment.py`)
1. **`backend/app/meals/references.py`:**
   - Add a lightweight per-event-loop bounded semaphore (`max_concurrency = 2`, keyed via `WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]` so pytest's fresh event loops never hit bound-loop errors!) around SearXNG queries inside `find_reference_recipes()` so parallel enrichments and bulk refreshes don't stampede SearXNG.
   - Increase `_search()` timeout from `4.0` seconds to **`8.0`** seconds.
   - On `TimeoutError` in `_search()`, retry once (with a short `0.5s` backoff when `get_settings().app_env != "test"`, `0s` in tests) before returning `[]`.
2. **`backend/app/meals/images.py` & `backend/app/meals/enrichment.py`:**
   - Default `per_page_timeout` in `fetch_recipe_link_photo()` to **`3.5`** seconds so up to 3 reference pages can be attempted cleanly.
   - In `_enrich_meal_task()`, bound `fetch_recipe_link_photo()` with `timeout=max(settings.image_download_timeout_seconds, 12.0)` so stalling on reference #1 and #2 doesn't starve reference #3.

### 2.3 Auto-Backfill Favorites & 1-Click Reference → Photo Chaining (`meals/router.py`, `planner/router.py`)
1. **Auto-Fetch Photo on `POST /api/v1/meals/{meal_id}/find-references` (`backend/app/meals/router.py`):**
   - Inject `recipe_fetcher: RecipeFetcherDep` (note `image_provider` and `storage` are already injected!).
   - After saving `meal.reference_recipes`, if `get_settings().allow_recipe_image_import` is `True` and `meal.image_storage_key is None` and `meal.reference_recipes`:
     - Best-effort call `fetch_recipe_link_photo(...)` (bounded by `max(settings.image_download_timeout_seconds, 12.0)`, wrapped in `try/except` logging at `INFO` so photo failure never fails reference discovery!), and if a photo resolves, call `await apply_resolved_recipe_photo(storage, meal, photo)` before `await db.commit()`.
2. **Persist Discovered References Before Raising `404` on `POST /api/v1/meals/{meal_id}/refresh-image` (`backend/app/meals/router.py`):**
   - If `find_reference_recipes(...)` populated new `meal.reference_recipes`, call `await db.commit()` BEFORE raising `HTTPException(404)` when `photo is None` so the user keeps the newly discovered similar recipes instead of losing them.
3. **Shared Background Media/Reference Backfill for Placed Favorites (`meals/router.py` & `planner/router.py`):**
   - In `backend/app/meals/router.py`, reduce `_bulk_refresh_photos_task` concurrency from `Semaphore(3)` to **`Semaphore(2)`** (matching SearXNG friendliness) and update its per-meal logic so:
     - For `scope == "missing_or_legacy"`:
       - If `not meal.reference_recipes` and `search_provider is not None`, find & persist `meal.reference_recipes` even when the meal already has a photo (e.g., an uploaded photo!).
       - If `meal.image_storage_key is None` and `meal.image_source != "upload"` and `get_settings().allow_recipe_image_import`: fetch and cache a linked recipe photo (re-checking `meal.image_source != "upload"` under `FOR UPDATE` before applying!).
   - In `POST /api/v1/meals/photos/refresh` (`scope == "missing_or_legacy"`): query active/candidate meals where `(Meal.image_storage_key.is_(None)) | (Meal.image_source == "pixabay") | (Meal.reference_recipes == [])` (using portable JSONB length/empty check `func.jsonb_array_length(Meal.reference_recipes) == 0` or `Meal.reference_recipes == cast([], JSONB)`), still never clearing or overwriting `"upload"` photos!
   - Expose a clean helper `schedule_media_backfill(background_tasks, meal_ids, household_id, session_factory, recipe_fetcher, image_provider, storage, search_provider)` from `backend/app/meals/router.py`.
   - In `backend/app/planner/router.py` (`generate()` and `reroll()`):
     - Collect placed meal IDs from the plan/slot that are NOT in `pending_enrichment` (i.e., existing `"active"` favorites placed on This Week).
     - Query which of those favorites (strictly scoped to `Meal.household_id == ctx.household_id`) need backfill: empty `reference_recipes` OR (`settings.allow_recipe_image_import` and `Meal.image_storage_key.is_(None)`).
     - If any exist, call `schedule_media_backfill(...)` (zero LLM calls, zero HTTP latency added!).

---

## 3. Frontend Specification (`frontend/`)

### 3.1 Compact Thumbs Up / Thumbs Down `FeedbackBar` on Weekly Cards (`FeedbackBar.tsx`, `WeeklyPlanSection.tsx`)
1. **`frontend/src/components/FeedbackBar.tsx`:**
   - Add prop `variant?: 'full' | 'compact'` (default `'full'`).
   - Gate the `['household-people']` query with `enabled: variant === 'full'` so compact weekly cards do not render or subscribe to per-person rows.
   - **When `variant === 'compact'`:**
     - Render **zero** individual household member names or per-person reaction buttons.
     - Keep `aria-label="Meal feedback"` on the outer wrapper so existing accessibility landmarks and E2E positioning assertions (`03-settings-toggles-appliances-and-schedule.spec.ts`) remain intact.
     - Render one sleek horizontal row (`flex flex-wrap items-center gap-1.5`):
       - **Thumbs Up button:** Lucide `<ThumbsUp className="size-4" aria-hidden="true" />`, `aria-label="Thumbs up"`, `title="Loved it"`, `aria-pressed={saved === 'loved'}`, `min-h-9 min-w-9` accessible tap target (`inline-flex items-center justify-center rounded-full`), emerald active style when `saved === 'loved'`, submitting `rating: 'loved'`.
       - **Thumbs Down button:** Lucide `<ThumbsDown className="size-4" aria-hidden="true" />`, `aria-label="Thumbs down"`, `title="Skip next time"`, `aria-pressed={saved === 'skip_for_now' || saved === 'never_again'}`, `min-h-9 min-w-9` accessible tap target, amber/red active style when `saved === 'skip_for_now'` or `'never_again'`, submitting `rating: 'skip_for_now'`.
       - **Quiet `Add note` toggle button** (`muted px-1 text-xs underline`, `aria-expanded={noteOpen}`) opening the existing `aria-label="Feedback note"` input when clicked.
       - **Post-Thumbs-Down `Block forever` button:** Only when `saved === 'skip_for_now'` (and not yet `blocked`), show a tiny inline text button (`text-xs font-medium text-red-600 hover:underline dark:text-red-400`) labeled `Block forever` that calls `submit.mutate('never_again')`.
       - Keep existing `Blocked from future plans` confirmation text and error alert intact.
   - **When `variant === 'full'` (`MealDetailPage.tsx`):**
     - Keep existing full controls (`Loved`, `OK`, `Skip`, `Never Again`, `Add note`, and optional per-person reactions) unchanged.
2. **`frontend/src/components/WeeklyPlanSection.tsx`:**
   - Pass `variant="compact"` to `<FeedbackBar ... variant="compact" />` on dinner cards.
   - Keep `<FeedbackBar />` as the bottommost section of every planned dinner card (below `DayBreakfastLunchFooter`).

### 3.2 Update Vitest Unit Tests
- **`frontend/src/tests/shopping_and_feedback.test.tsx`:** Update the weekly-plan 1-tap feedback test to click `Thumbs up` (verifying `rating: 'loved'`), click `Thumbs down` (verifying `rating: 'skip_for_now'`), verify per-person rows are NOT rendered on weekly cards, and click `Block forever` with a note (verifying `rating: 'never_again'` + `"Blocked from future plans"`). Keep the `MealDetailPage` feedback history test verifying full `Loved` controls intact!
- **`frontend/src/tests/ux4a.test.tsx`:** Update line 176 (`within(monday).getByText('Loved', ...)`) to locate the bottommost `FeedbackBar` via `within(monday).getByLabelText('Meal feedback')` (or `getByRole('button', { name: 'Thumbs up' })`) while still asserting `DayBreakfastLunchFooter` sits above `FeedbackBar` and `FeedbackBar` is the bottommost element!

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Stage 4 Fallback Never Drops Friday When Web Candidates Exist:**
   - When the LLM omits Friday (`slots` has 4 days instead of 5) or hallucinates an unknown UUID AND the household has fewer than 5 favorites, Stage 4 fills Friday from `discovery.scraped` instead of setting `slot_type = "skip"`.
   - When all scraped web meals are in `avoid_entries` from earlier regenerations, Stage 4 relaxes `avoid` for scraped web meals (still deduplicating within the current week and enforcing hard allergies!) rather than skipping the night.
   - When a household with **no** allergies still genuinely has zero available meals, the warning does **not** use the word `"safe"` (`"Could not find enough distinct meals..."`); when hard allergies are configured, `"Not enough safe meals..."` is preserved.
2. **Reference Search Resilience & 1-Click Photo Chaining:**
   - `find_reference_recipes()` retries once after a transient `TimeoutError` and returns results cleanly.
   - `POST /api/v1/meals/{id}/find-references` populates `reference_recipes` AND automatically caches a linked recipe photo when `meal.image_storage_key is None` (and preserves existing `"upload"` photos untouched).
   - `POST /api/v1/meals/{id}/refresh-image` preserves newly discovered `reference_recipes` in the DB even when `photo is None` (`404`).
3. **Favorite Auto-Backfill on Weekly Plan & Bulk Refresh:**
   - `POST /api/v1/meal-plans/generate` (and `POST /reroll`) automatically schedules background reference + linked-photo backfill for placed `"active"` favorites missing `reference_recipes` or `image_storage_key`, strictly scoped to `ctx.household_id` and never overwriting `"upload"` photos.
   - `POST /api/v1/meals/photos/refresh` backfills missing `reference_recipes` even on meals with uploaded photos without overwriting their uploaded photo.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- Weekly dinner cards render `Thumbs up` and `Thumbs down` icon buttons + `Add note`, with **zero** individual household member names/reaction rows.
- Clicking `Thumbs up` submits `loved`; clicking `Thumbs down` submits `skip_for_now` and reveals `Block forever` (`never_again`).
- `MealDetailPage` retains full feedback buttons + history.
- Offline Playwright E2E (`scripts/run_e2e.sh`): confirm all **31/31** tests pass cleanly (including Desktop + Mobile `390px` zero horizontal overflow and `03-settings-toggles-appliances-and-schedule.spec.ts` feedback-bar positioning!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (31/31 green).
