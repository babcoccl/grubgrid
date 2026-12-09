# Spec: UX3-A — This Week Card Polish, True Plan Variety, Parallel Discovery & Similar Recipe Citations

> **Spec ID:** `UX3-A`  
> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/ux3-a-this-week-variety-cards-and-citations`  
> **Recommended Devin Model:** Higher *(planner variety/sampling, parallel 8s-capped Stage 2 discovery, SearXNG similar-recipe citations, prompt tuning for strict pre-prep, and This Week card UX polish)*  
> **Prerequisites:** `CHORE-CD` merged (`main` at `ee66fd1`, Alembic `0015`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0014-fast-two-phase-meal-planning.md`

---

## 1. Objective

Address all post-`PERF-1` live-testing feedback on **This Week**, meal citations, and regeneration variety—while closing the remaining parallel Stage 2 scraping gap (`PERF-1B`) and our `0016` standalone shopping-list unique index:
1. **Strict Ahead-of-Time Pre-Prep Definition (#1):** Reserve `pre_prep_notes` strictly for genuine hours-ahead / night-before actions (*marinating overnight, thawing protein in the fridge, chopping veggies in the morning, loading a slow cooker / Instant Pot morning-of*). Explicitly forbid in-the-moment cooking steps (*patting meat dry, preheating the oven, boiling water*) and require `null` whenever a meal doesn't genuinely benefit from ahead-of-time prep.
2. **Description-First This Week Cards, Loading Shimmer & Compact Icon Popovers (#2 & #4):**
   - Display an animated `skeleton-shimmer` body + pulse indicator on cards with `enrichment_status === 'pending'` (and an inline `Retry` button if `enrichment_status === 'failed'`).
   - Lead each dinner card with a concise 1–2 line `recipe_summary` explaining what the meal actually is.
   - Move **Kid Fork** and **Pre-Prep** (only shown when non-empty!) into compact clickable/hoverable icon badges on the card that reveal the note cleanly on click/hover, saving substantial vertical real estate.
   - Remove the standalone `Edit Night` button & drawer; fold quick night actions (*Pick a saved meal…*, *Switch to Leftovers*, *Switch to Eat Out*, *Skip night*) cleanly into the `Reroll ▾` dropdown so each card has a single clean action control.
3. **Similar Online Recipes & Citations (`meals.reference_recipes`) (#3):**
   - Use our existing SearXNG `SearchProvider` during background meal enrichment (and via an on-demand `"Find similar recipes"` endpoint/button) to attach **2–3 verified online recipe references** (`title`, `url`, `domain`, `snippet`) to every meal—even casual ones like *"Spaghetti & Meatballs"*—displayed cleanly in a **Similar Recipes & Citations** section on `/meals/:mealId`.
4. **True Variety on Regenerate Week + Parallel 8s-Capped Stage 2 Discovery (#6 + `PERF-1B`):**
   - Stop `Regenerate Week` from returning the exact same 3 favorites + 2 deal ideas every click: apply weighted-random ordering to eligible favorites, weighted sampling across the full list of weekly `StoreDeal`s (rotating past the first 2 deals on regenerate), pass the current week's existing meals to Stage 3 as *"prefer fresh alternatives than currently shown"*, rotate/bypass the discovery cache on regeneration, and pass `temperature=0.7` on slim lineup & reroll calls.
   - Parallelize Stage 2 SearXNG queries (`5s` timeout) and up to 5 distinct-domain recipe fetches (`5s` per-fetch timeout, **`8s` hard total Stage 2 ceiling**) using `asyncio.gather` so cold-cache deal rotations stay fast—and log per-stage latencies (`stage2_ms`, `stage3_ms`, `total_ms`).
5. **Small Cleanup:**
   - Remove the stale `"Import Flyer Text"` mention in the empty-state helper text of `frontend/src/pages/DealsPage.tsx`.
   - Include the belt-and-suspenders `uq_shopping_lists_household_week_standalone` partial unique index in Alembic `0016`.

### Explicit Non-Goals (Out of Scope for UX3-A)
- Do **NOT** implement Pexels/Pixabay food photography (`ImageProvider`) yet (scheduled for Phase 4).
- Do **NOT** weaken deterministic allergen safety (`PHASE-2B` / `PHASE-3A`) or novice-safe food-safety recipe instructions (`UX2-A`).
- Do **NOT** make live internet/SearXNG/LLM calls inside `pytest`.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0016_meal_reference_recipes_and_list_index.py`
- `revision = "0016"`, `down_revision = "0015"`.
- `upgrade()`:
  1. Add column **`reference_recipes`** to **`meals`** (`backend/app/meals/models.py`):
     - `reference_recipes: JSONB`, not null, server default `'[]'::jsonb` *(stores `list[{"title": str, "url": str, "domain": str, "snippet": str | None}]`, max 5 items).*
  2. Add partial unique index **`uq_shopping_lists_household_week_standalone`** on `shopping_lists (household_id, week_start_date) WHERE meal_plan_id IS NULL`:
     - Before creating the index, safely deduplicate any rare legacy duplicate standalone lists per `(household_id, week_start_date)` (keeping the newest `created_at` row and reassigning or removing empty older duplicates if any exist) so `upgrade()` is guaranteed safe on production Postgres!
- `downgrade()`:
  - Drop index `uq_shopping_lists_household_week_standalone` and drop column `reference_recipes` from `meals`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Strict Pre-Prep Prompt Rules (`backend/app/planner/engine.py` + `backend/app/meals/enrichment.py`)
- Update both `PLANNER_SYSTEM_PROMPT` and `_enrich_meal_task()` prompts with an explicit rule for `pre_prep_notes`:
  - *"Set `pre_prep_notes` ONLY for genuine hours-ahead or night-before preparation (such as marinating meat overnight, thawing frozen protein in the fridge, chopping vegetables in the morning, or loading a slow cooker or Instant Pot earlier in the day). NEVER put active in-the-moment cooking steps like preheating the oven, patting meat dry, boiling water, or seasoning right before cooking into `pre_prep_notes`. If a meal does not genuinely benefit from ahead-of-time prep, set `pre_prep_notes` to null."*

### 3.2 Similar Online Recipes & Citations (`backend/app/meals/`)
1. **Schema (`backend/app/meals/schemas.py`):**
   - Add `ReferenceRecipeOut(BaseModel)`: `title: str`, `url: str`, `domain: str`, `snippet: str | None = None`.
   - Include `reference_recipes: list[ReferenceRecipeOut] = Field(default_factory=list)` on `MealDetailOut`.
2. **Lookup Helper (`backend/app/meals/references.py` or inside `backend/app/meals/enrichment.py`):**
   - `async def find_reference_recipes(search_provider: SearchProvider, *, title: str, exclude_url: str | None = None, preferred_sites: list[str] | None = None, limit: int = 3) -> list[dict[str, str | None]]`:
     - Builds a focused recipe query (e.g., `f"{title} recipe"`, optionally prioritizing `preferred_sites[:4]` if configured and falling back to general `f"{title} recipe"` if fewer than 2 hits).
     - Wraps `search_provider.search(..., max_results=6)` in `asyncio.timeout(4.0)` — catches any search error/timeout gracefully and returns `[]` (never failing meal enrichment!).
     - Deduplicates by normalized URL and skips any URL matching `exclude_url` (the meal's own `source_url`), rejects non-`http(s)` URLs, extracts clean `domain` (stripped of `www.`), trims `snippet` to 200 chars, and returns up to `limit` (3) items.
3. **Automatic Enrichment Wiring + On-Demand Endpoint:**
   - Pass `SearchProvider` into `_enrich_meal_task()` (optional parameter defaulting to `None` so existing unit tests keep working cleanly; pass `search_provider` from `meals/router.py` and `planner/router.py`!). When `search_provider` is provided and `meal.reference_recipes` is empty, populate `meal.reference_recipes` during enrichment.
   - Add **`POST /api/v1/meals/{meal_id}/find-references`** (`backend/app/meals/router.py`): tenant-scoped, runs `find_reference_recipes()` for that meal (using household's `preferred_recipe_sites`), saves `meal.reference_recipes`, and returns updated `MealDetailOut`.

### 3.3 True Variety on Regenerate Week (`backend/app/planner/engine.py` + `backend/app/adapters/llm/`)
1. **Optional `temperature` Parameter on `LLMProvider.complete_json()`:**
   - Add optional `temperature: float | None = None` to `LLMProvider.complete_json()`, `OpenAILLMAdapter.complete_json()`, and `StubLLMProvider.complete_json()`. Pass `temperature=temperature` to OpenAI client when not `None` (default `None` preserves existing behavior on enrichment; planner lineup & reroll pass `temperature=0.7`!).
2. **Weighted-Random Favorite Ordering (`_order_favorites_for_prompt()`):**
   - Replace strictly deterministic `_sort_favorites()` prompt ordering with a weighted-random ordering (`random.Random()` when no explicit seed is injected, or injectable RNG for deterministic unit tests!):
     - Weight each eligible favorite by rating (`1.0 + (avg_rating or 3.5) * 0.4`), staleness bonus (`1.5x` if not planned in 14+ days, `0.35x` if currently on this week's existing plan!), and small random jitter (`random.uniform(0.6, 1.4)`), so great favorites still appear frequently while the top-of-list order genuinely varies across clicks!
3. **Deal Rotation & Variety (`_sample_deal_ingredients()`):**
   - Instead of always slicing `ingredients[:2]` from `_deal_ingredients()`, randomly sample 2–3 distinct ingredients across prioritized deals (weighted toward featured + meat/produce deals, avoiding the previous call's top deals on regeneration when more deals are available!) and also shuffle/vary the `[FEATURED & WEEKLY DEALS]` slice (keeping featured deals + a varied sample up to 15 deals).
4. **Explicit "Avoid Current Week" Signal on Regenerate (`generate_plan()`):**
   - On `MealPlanGenerateRequest`, add optional `avoid_current_plan: bool = True` (default `True`!).
   - When an existing plan exists for `week` and `data.avoid_current_plan` is `True`:
     - Collect `previous_meal_ids` and their `previous_meal_titles`.
     - Add a concise `[CURRENTLY ON THIS WEEK — CHOOSE FRESH ALTERNATIVES]` section to `_weekly_prompt()` listing those titles/IDs and instructing Stage 3 to pick different favorites and fresh deal-inspired ideas whenever alternatives exist.
     - Bypass/rotate the Stage 2 discovery cache when regenerating over an existing plan (or key the cache by sampled deal query so new sampled deals naturally discover fresh recipes!).
5. **Expose `recipe_summary` on `PlanSlotMealOut` (`backend/app/planner/schemas.py` + `service.py`):**
   - Add `recipe_summary: str | None = None` to `PlanSlotMealOut` and populate it in `hydrate_plan()` using `derive_recipe_summary()` + `load_meal_components()` from `backend/app/meals/service.py` (single batched query for all planned meals!).

### 3.4 Parallel, Time-Boxed Stage 2 Web Discovery (`PERF-1B` inside `backend/app/planner/engine.py`)
- Upgrade `discover_recipes()` so cold-cache runs and deal-rotated regenerations NEVER stall sequentially:
  1. Run the up to 2 `search_provider.search(query, max_results=6)` calls **concurrently** via `asyncio.gather(..., return_exceptions=True)` inside `asyncio.timeout(5.0)`.
  2. Pick up to **5 distinct-domain** `open_candidates` (at most 1 URL per domain in the concurrent batch) and fetch them **in parallel** via `asyncio.gather(..., return_exceptions=True)` with **`asyncio.wait_for(recipe_fetcher.fetch(url), timeout=5.0)`** per fetch inside a **hard `8.0s` total Stage 2 budget** (`asyncio.timeout(8.0)` — cancelling stragglers cleanly and keeping every recipe that already finished!).
  3. Perform all `recipe_domain_cooldowns` DB updates **sequentially AFTER** the concurrent HTTP fetch batch completes (NEVER sharing `AsyncSession` across concurrent tasks!).
  4. Emit a structured `INFO` stage-timing log on every `generate_plan()` and `reroll_slot()`:
     `Planner generate_plan household=%s stage1_ms=%d stage2_ms=%d cache_hit=%s stage3_ms=%d stage4_db_ms=%d total_ms=%d`

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **This Week Dinner Cards Overhaul (`frontend/src/components/WeeklyPlanSection.tsx`) (#2 & #4):**
   - **Pending Loading Animation:** When `meal.enrichment_status === 'pending'`, display a crisp animated loading skeleton block (`skeleton-shimmer` lines) inside the card body alongside a pulsing `"Preparing recipe details…"` indicator so users unmistakably see live background generation (not an empty/broken card!).
   - **Failed Enrichment Inline Retry:** When `meal.enrichment_status === 'failed'`, render a quiet inline red pill with a **`Retry`** button calling `POST /api/v1/meals/{meal.id}/retry-enrichment` and invalidating `['meal-plan']`.
   - **Description-First Card Body:** When `meal.enrichment_status !== 'pending'` and `meal.recipe_summary` exists, render `meal.recipe_summary` as a clean 2-line muted description right below the meal title/badges.
   - **Compact Kid Fork & Pre-Prep Icon Triggers:**
     - Remove the large colored `callout-kid` and `callout-prep` banner blocks from dinner cards!
     - Instead, render compact, high-clarity icon pills **only when non-empty** (and honoring `enable_kid_forks` for Kid Fork):
       - e.g., `[Baby icon] Kid Fork` and `[Clock icon] Pre-Prep` with native `title` hover text AND click-to-toggle a compact inline note drawer directly below the pills!
   - **Remove `Edit Night` Button & Fold Night Actions into `Reroll ▾` Dropdown (#4):**
     - Remove the `Edit Night` button and `editOpen` note-editing drawer from `DinnerSlotCard`!
     - Inside `RerollSplitButton`'s dropdown menu (still ONE compact control on the card!), keep the 4 reroll modes (`Any idea`, `Family Favorite`, `New Idea`, `On Sale`), followed by a subtle separator and:
       - **`Pick a saved meal…`** (toggles a compact inline `<select>` right on the card to swap to any active favorite immediately)
       - **`Switch to Leftovers`**
       - **`Switch to Eat Out`**
       - **`Skip night`**
     - Keep compact `Unplanned nights` cards able to pick a meal or switch back to Dinner cleanly.
3. **Similar Recipes & Citations on Meal Detail (`frontend/src/pages/MealDetailPage.tsx`) (#3):**
   - Add a clean Warm Kitchen **"Similar Recipes & Citations"** card on `/meals/:mealId`:
     - Lists `meal.reference_recipes` as clean clickable external links (`target="_blank" rel="noopener noreferrer"`) with title, domain badge (e.g., `budgetbytes.com`), and optional 1-line snippet.
     - Include a compact **`Find similar recipes`** (or `Refresh`) button calling `POST /api/v1/meals/{mealId}/find-references` so older meals without references can populate them in 1 click!
4. **Deals Empty-State Copy Fix (`frontend/src/pages/DealsPage.tsx`):**
   - Remove the stale `"Import Flyer Text"` reference from the zero-deals empty-state paragraph (point to `Refresh Weekly Ads` or `+ Quick Add` instead).
5. **Viewport-Sticky Desktop Sidebar (`frontend/src/components/AppShell.tsx`):**
   - Pin the desktop `<aside>` sidebar to the viewport (`sticky top-0 h-dvh overflow-y-auto`) so `mt-auto` anchors `Insights`, `Settings`, `ThemeToggle`, and `Sign out` at the bottom of the **visible viewport** rather than stretching to the bottom of long scrolling pages like Weekly Deals.

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** (zero live SearXNG, HTTP, or LLM calls in `pytest`).

### Backend (`pytest -q`)
1. **Pre-Prep Prompt Precision:** Unit test asserts both planner and enrichment prompts explicitly restrict `pre_prep_notes` to ahead-of-time prep and forbid in-the-moment steps (`preheat`, `pat dry`), instructing `null` when unnecessary.
2. **Similar Recipe Citations:**
   - `find_reference_recipes()` returns up to 3 deduplicated links, excludes `meal.source_url`, extracts clean `domain`, and degrades cleanly to `[]` on search error/timeout.
   - `POST /api/v1/meals/{meal_id}/find-references` persists `reference_recipes`, returns them on `MealDetailOut`, and enforces `household_id` tenant scoping (`404` cross-tenant).
   - `_enrich_meal_task()` populates `reference_recipes` when `search_provider` is supplied.
3. **Regeneration Variety & Parallel Discovery:**
   - Weighted favorite ordering & deal sampling produce varied orderings/selections across calls when multiple favorites/deals exist (and deprioritize current week's existing meals when regenerating with `avoid_current_plan=True`).
   - `_weekly_prompt()` includes `[CURRENTLY ON THIS WEEK — CHOOSE FRESH ALTERNATIVES]` when regenerating over an existing week.
   - `discover_recipes()` fetches distinct-domain candidates **concurrently** (verified via concurrent-in-flight counter / elapsed time in an async test) and respects the per-fetch/8s ceiling without failing plan generation.
   - `OpenAILLMAdapter.complete_json()` passes `temperature` when provided.
4. **Alembic Migration `0016`:**
   - `alembic upgrade head`, `alembic downgrade -1`, `alembic upgrade head` succeed cleanly; partial unique index `uq_shopping_lists_household_week_standalone` blocks duplicate standalone lists per `(household_id, week_start_date)` while still permitting plan-linked lists.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `WeeklyPlanSection` test:
  - Renders animated skeleton loading block when `enrichment_status === 'pending'` and `Retry` button when `'failed'`.
  - Renders `recipe_summary` on cards; Kid Fork & Pre-Prep notes are hidden by default behind compact icon pills and expand cleanly on click.
  - Verifies `Edit Night` button is removed and `Reroll ▾` dropdown contains `Pick a saved meal…`, `Switch to Leftovers`, `Switch to Eat Out`, and `Skip night`.
- `MealDetailPage` test: renders **Similar Recipes & Citations** links from `reference_recipes` and triggers `POST /api/v1/meals/{id}/find-references` when clicking `Find similar recipes`.
- `DealsPage` test: verifies empty state no longer mentions `"Import Flyer Text"`.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
