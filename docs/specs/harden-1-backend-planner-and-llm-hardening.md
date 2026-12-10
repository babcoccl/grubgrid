# Spec: HARDEN-1 — Allergen Slot Safety, Live LLM Queue Priority, Prompt Speed & Planner/Shopping Polish

> **Spec ID:** `HARDEN-1`  
> **Status:** Ready for Devin.ai *(run AFTER `QA-1` and `QA-2` are merged to `main`)*  
> **Target Branch:** `feat/harden-1-backend-planner-and-llm-hardening`  
> **Recommended Devin Model:** Higher *(attach GPU Outpost to re-run `backend/scripts/stress_test_llm.py` and verify live before/after latency & quality)*  
> **Prerequisites:** `QA-1` and `QA-2` merged to `main` (`main` at Alembic `0018`)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-1-ui-settings-matrix-report.md`, `docs/qa/qa-2-outpost-llm-and-smoke-report.md`, `docs/adr/0013-phase-3-people-allergies-routines-and-store-badges.md`, `docs/adr/0014-fast-two-phase-meal-planner.md`

---

## 1. Objective

Resolve every backend, safety, LLM latency/quality, and shopping-dedup finding surfaced by `QA-1` and `QA-2`, with **zero database migrations** (staying at Alembic `0018`):

1. **Enforce Hard-Allergen Slot Safety (`QA-1 #1`, P1):** Reject assigning a `blocked_allergen` meal via `PATCH /api/v1/meal-plans/{plan_id}/slots/{slot_id}` with HTTP `400`.
2. **Eliminate Single-Slot LLM Queue Stalls (`QA-2 F-2`, P1):** Stop background meal enrichment from starving interactive **Regenerate Week** / **Reroll** calls on single-slot local `llama.cpp` servers, and cancel/skip enrichment for orphaned candidate meals that were replaced.
3. **Trim Lineup Prompt Bloat & Deduplicate Native `json_schema` Injection (`QA-2 F-1`, P1):** Stop appending raw JSON Schema text into `system_prompt` when native `response_format={"type": "json_schema"}` is used, tighten lineup prompt sections, and right-size `WEEKLY_LINEUP_MAX_TOKENS`.
4. **Fix Missing Per-Person Allergy Swap Notes & Sparse/Duplicated Kid Fork Notes (`QA-2 F-3` & `F-6`, P1/P2):** Remove the contradictory `"do not write ... kid variation notes"` sentence from `PLANNER_SYSTEM_PROMPT`, instruct meal-specific Kid Fork & named allergy swap notes, and add a deterministic Stage 4 safety guarantee so a non-blocking individual allergen slot never ships with a blank note.
5. **Break 2-Week Regeneration Oscillation (`QA-2 F-4`, P2):** Expand the planner's avoid list from 1 plan to recent plans across the last 2–3 weeks plus a lightweight per-household in-memory ring buffer of recently shown regenerations.
6. **Suppress Pre-Prep Notes Under 30 Minutes (`QA-2 F-5`, P2):** Deterministically strip non-slow-cooker/non-marinate `pre_prep_notes` whenever a meal's total time (`prep_minutes + cook_minutes`) is `< 30` minutes.
7. **Fix Shopping List Near-Duplicate Dedup Gaps (`QA-2 F-7`, P2):** Map `"whole"` → `"count"`, unify mixed `dozen` + `count` (e.g., eggs), split compound `"salt and pepper"`, and normalize `"yellow onion"` ↔ `"onion"` (while strictly protecting `red`/`green`/`sweet` onions).
8. **Auto-Fallback Blocked Recipe URLs to Title Enrichment (`QA-2 F-9`, P2), Normalize Enrichment Output (`QA-2 F-11`, P3) & Filter Non-Dinner Discovery Candidates (`QA-2 F-14`, P3):**
   - When a recipe site blocks fetching (`401`/`402`/`403`/`429`/fetch failure), automatically fall back to title-based enrichment (preserving `source_url`) and surface a clear `enrichment_notice` (`"This site was blocked — generating meal based on title…"` → `"This site was blocked — generated meal based on title."`).
   - Normalize `allergen_flags` to lowercase, split jammed single-line numbered steps onto separate lines, and exclude bread/dessert/baking discovery candidates from dinner planning.

### Explicit Non-Goals (Out of Scope for HARDEN-1)
- **Zero Alembic migrations.** Store `enrichment_notice` inside existing `meals.tags` JSONB (same pattern as `tags["summary"]`) and expose it on response schemas.
- Do **NOT** modify frontend UI layout/mobile CSS or flip `frontend/e2e/` `test.fixme` markers here (handled cleanly in `HARDEN-2`, except regenerating `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` so TypeScript types stay synced!).
- Do **NOT** wire up multi-model `LLM_FAST_MODEL` routing in this PR (keep current single-model `LLM_MODEL` configuration untouched).

---

## 2. Backend Specification (`backend/`)

### 2.1 Server-Side Hard-Allergen Guard on `update_slot` (`QA-1 #1`)
- File: `backend/app/planner/service.py` (`update_slot`).
- When `"meal_id" in fields` and `data.meal_id is not None`:
  - Load the `Meal` row (scoped by `Meal.household_id == ctx.household_id`), household allergies (`load_household_allergies`), people profiles (`load_household_people_profiles`), and meal safety texts (`load_meal_safety_texts`).
  - Run `assess_loaded_meal(...)`. If `assessment.status == "blocked_allergen"`, raise `HTTPException(status.HTTP_400_BAD_REQUEST, "This meal conflicts with a household allergen and cannot be planned.")`.
  - Keep `GET /api/v1/meals?status=active` unchanged so blocked meals remain visible (with their red `Allergen conflict` badge) in the Meals library for inspection or editing.

### 2.2 Interactive-Priority LLM Coordinator & Orphaned Enrichment Skip (`QA-2 F-2`)
- Create a small, clean module `backend/app/adapters/llm/coordinator.py` (with an application-scoped singleton or FastAPI app state helper, plus a reset helper for tests):
  - **Interactive Priority Gate:** Expose an async context manager `interactive_llm_priority(household_id)`:
    - Increments an active-interactive counter (and wakes waiters when decremented back to `0`).
    - Cancels any queued (not-yet-started) background enrichment tasks tracked for `household_id` when a new `generate_plan` or `reroll_slot` starts for that household.
    - Wrap `generate_plan` and `reroll_slot` LLM execution inside `interactive_llm_priority(ctx.household_id)`.
  - **Background Task Scheduling (`backend/app/meals/router.py` & `planner/router.py`):**
    - Replace raw uncoordinated `background_tasks.add_task(enrich_meal_task, ...)` for planner-triggered candidate enrichments (or route `schedule_enrichment` through the coordinator) so tasks are tracked per `(household_id, meal_id)` and deduplicated.
    - Before `enrich_meal_task` starts its `recipe_fetcher` / `llm.complete_json(...)` work:
      1. Wait until no interactive planner/reroll call is active (`wait_for_interactive_idle()`).
      2. Re-check DB: if `meal.status == "candidate"` and the meal is **no longer referenced by any `MealPlanSlot`** for `household_id`, mark/leave it cleanly (or skip without calling the LLM) and return immediately!
    - Also guard background enrichment with a small concurrency limit (`asyncio.Semaphore(1)`) so 2–3 new meals from one week plan enrich **one at a time** rather than flooding `llama.cpp` simultaneously—allowing any interactive click to slip in between them immediately!
  - Ensure all scheduled tasks are gracefully cancelled on FastAPI lifespan shutdown and never leak across `pytest` tests.

### 2.3 Slimmer Lineup Prompts & Native `json_schema` Deduplication (`QA-2 F-1`)
- File: `backend/app/adapters/llm/openai_adapter.py`:
  - In `complete_json()` / `_complete()`:
    - When sending native `response_format=_json_schema_format(response_model)`, do **NOT** append the full serialized `response_model.model_json_schema()` JSON string to `system_prompt`! Use a crisp 1-line instruction (`"Output ONLY valid JSON matching the requested schema. No markdown fences or commentary."`).
    - Only append the full serialized JSON Schema string if `_complete()` falls back to `json_object` mode (when `_json_schema_unsupported(exc)` is true) or on a `repair` retry.
- File: `backend/app/planner/engine.py`:
  - Trim `_meal_prompt_lines`, `_deal_prompt_lines`, and `_discovery_prompt_lines`:
    - Omit empty/default fields (e.g., omit `protein=unknown`, `methods=untagged`, `rating=None`, `has_pre_prep=no`, `featured=False`, `valid_through=unknown`).
    - When `eligible_favorites` has more than 20 meals, send a weighted varied top-20 subset (prioritizing unrecently-planned and non-avoided favorites so variety isn't truncated).
    - Cap discovery candidates sent to Stage 3 to the top 8 clean candidates, with concise snippets (`<= 140` chars) and top 5 ingredients (`<= 160` chars).
    - Tune `WEEKLY_LINEUP_MAX_TOKENS` from `1400` down to `1050` (plenty for 7 slim `SlimPlannedSlot` objects while cutting runaway tail generation).

### 2.4 Per-Person Allergy Swap Notes & Meal-Specific Kid Fork Notes (`QA-2 F-3` & `F-6`)
- File: `backend/app/planner/engine.py`:
  - **Fix `PLANNER_SYSTEM_PROMPT`:** Remove `"or kid variation notes"` from the `"do not write..."` sentence! Make `_planner_system_prompt(context)` conditional on `context.household.enable_kid_forks` and whether any household member has a non-blocking allergy:
    - If any person has a non-blocking allergy: add explicit rule with a concrete 1-line example — *"Whenever a chosen meal contains an allergen matching a non-blocking household member allergy (e.g., `Emma: milk`), set `custom_kid_notes` to a short practical swap naming that person (e.g., `'Make a milk-free portion for Emma by skipping cheddar and using olive oil.'`)."*
    - If `context.household.enable_kid_forks` is `True`: instruct *"When helpful (meals with sauces, spice, or mixed textures), write a short, meal-specific `custom_kid_notes` tip tailored to that exact dish; NEVER repeat the same generic sentence across multiple nights."*
    - If `context.household.enable_kid_forks` is `False` AND no person has a non-blocking allergy: instruct *"Leave `custom_kid_notes` null."*
  - **Deterministic Stage 4 Safety Fallback (both `generate_plan` and `reroll_slot`):**
    - After resolving each planned slot's meal (existing or newly proposed), evaluate its `person_alerts` (non-blocking allergen hits).
    - For every alert where `person_name.lower()` is **not** already mentioned in `custom_kid_notes` (or `custom_kid_notes` is empty), prepend/set a clear deterministic note: e.g., `"Dairy-free / {allergen}-free portion for {person_name}: omit or swap {matched_ingredient}."` (formatted cleanly as `"Allergy swap for {person_name}: make a {allergen}-free portion (omit or swap {matched_ingredient})."`).
    - **Within-week Kid Note Deduplication:** Track normalized `custom_kid_notes` already assigned across slots in the same week. If a second slot repeats an identical generic `custom_kid_notes` (and has no unique person allergy alert requiring it), substitute that meal's saved distinct `meal.kid_variation_notes` if available and non-duplicate, otherwise clear the duplicate boilerplate to `None`.

### 2.5 Multi-Week Variety Avoid History (`QA-2 F-4`)
- File: `backend/app/planner/engine.py`:
  - Add a lightweight per-household recent-regeneration ring buffer (keyed by `household_id`, TTL 30 minutes, max 15 `(meal_id, title)` entries) populated whenever `generate_plan` commits a week.
  - When building the avoid list for `generate_plan`, combine:
    1. Meals from the current week's existing plan (if regenerating),
    2. Meals planned in the **2 most recent other `MealPlan` weeks** for that household in PostgreSQL, and
    3. Recent entries from that household's in-memory regeneration ring buffer (deduplicated, capped at ~15 most recent).
  - Pass these cleanly into `[RECENTLY PLANNED OR SHOWN — CHOOSE FRESH ALTERNATIVES]` so Week 3 does not oscillate back to Week 1!

### 2.6 Suppress Pre-Prep Notes Under 30 Minutes (`QA-2 F-5`)
- File: `backend/app/meals/pre_prep.py`:
  - Extend `sanitize_pre_prep_notes(value: str | None, *, total_minutes: int | None = None, cooking_methods: Iterable[str] | None = None) -> str | None`:
    - Keep all existing active-cooking sentence stripping (`Preheat`, `Bring to boil`, `Pat dry`, etc.).
    - Add a short-meal guard: if `total_minutes is not None and total_minutes < 30`, suppress the pre-prep note (`return None`) **unless** either `cooking_methods` includes a slow method (`slow_cooker`) OR the kept note explicitly mentions an essential ahead-of-time method (`slow cooker`, `crockpot`, `crock-pot`, `marinate`, `brine`, `thaw`, `defrost`, `overnight`, `night before`). *(Plain morning veggie chopping on a 20–25 min stir-fry is suppressed!)*
- Update `PRE_PREP_PROMPT_RULE` in `backend/app/meals/enrichment.py` to add: *"Do NOT add `pre_prep_notes` for quick meals under 30 minutes total time unless they require marinating, thawing, or a slow cooker."*
- Pass `total_minutes` and `cooking_methods` into `sanitize_pre_prep_notes(...)` in `backend/app/meals/enrichment.py`, `backend/app/planner/engine.py`, and `backend/app/planner/service.py` (`hydrate_plan`).

### 2.7 Shopping List Near-Duplicate Dedup Polish (`QA-2 F-7`)
- File: `backend/app/shopping/aggregator.py`:
  - **Compound Seasonings Split:** Before grouping in `aggregate_items()`, expand entries whose normalized base matches `"salt and pepper"`, `"salt & pepper"`, `"salt and black pepper"`, `"salt & black pepper"`, `"kosher salt and black pepper"` into two separate `IngredientInput` entries (`"Salt"` and `"Black pepper"`, preserving source meal IDs / store / category `"pantry"`).
  - **Generic Yellow Onion Normalization:** In `grocery_merge_key()`, normalize `"yellow onion"` → `"onion"` (e.g., `"Yellow Onion, Diced"` and `"Onion (Diced)"` both yield `"onion"`), while **strictly preserving** `"red onion"`, `"green onion"`, `"sweet onion"`, `"white onion"`, and `"vidalia onion"` as distinct keys!
  - **Unit Normalization & Egg Count Unification:**
    - Add `"whole"`, `"piece"`, `"pieces"`, `"pc"`, `"pcs"` → `"count"` in `UNIT_ALIASES`.
    - When a grouped item has **both** `"dozen"` and `"count"` buckets (e.g., `2 whole` eggs from a recipe + `1 dozen` eggs from staples), convert `"dozen"` (`× 12`) into `"count"` so they combine cleanly (e.g., `14 count`, `quantity=14.0`, `unit="count"`), while leaving standalone `1 dozen` untouched as `"1 dozen"`!

### 2.8 Blocked-URL Title Fallback, Enrichment Hygiene & Non-Dinner Filter (`QA-2 F-9`, `F-11`, `F-14`)
- **Automatic Blocked-URL Title Fallback (`QA-2 F-9`):**
  - File: `backend/app/meals/enrichment.py` & `backend/app/meals/schemas.py` & `backend/app/planner/schemas.py`:
  - Add a helper `_title_from_url(url: str) -> str | None` that extracts a readable dish name from a recipe URL path slug (e.g. `.../honey-garlic-salmon-recipe/` → `"Honey Garlic Salmon"`, ignoring meaningless numeric/generic slugs like `index`, `recipe`, `12345`).
  - In `_enrich_meal_task()`, when `source_url` fetch fails (`recipe_fetcher.fetch(source_url)` raises):
    - Determine `fallback_title`: use `meal.title` if it is not a raw URL/domain placeholder, otherwise `_title_from_url(source_url)`.
    - If `fallback_title` is available:
      1. Persist `meal.tags = {**(meal.tags or {}), "enrichment_notice": "This site was blocked — generating meal based on title…"}` and commit immediately (so polling clients inform the user right away!).
      2. Proceed directly to LLM enrichment using `title=fallback_title` and `raw_input=raw_input or fallback_title` (keeping `meal.source_url` intact!).
      3. When enrichment succeeds (`enrichment_status = "ready"`), set `tag_data["enrichment_notice"] = "This site was blocked — generated meal based on title."` (and clear any prior `enrichment_notice` when a scrape succeeds or when `skip_url_fetch=True` with user-pasted recipe text!).
    - If no usable title can be derived or the LLM fails, format raw HTTP status errors (`"Recipe fetch failed with status 403"`) into friendly plain English (`"This recipe site blocked automatic import. Use Enrich from Title or Paste Recipe Text to finish this meal."`).
  - Expose `enrichment_notice: str | None = None` on `MealSummaryOut`, `MealDetailOut`, and `PlanSlotMealOut` (populated from `(meal.tags or {}).get("enrichment_notice")`).
- **Enrichment Output Normalization (`QA-2 F-11`):**
  - Lowercase & deduplicate `meal.allergen_flags` (`[flag.strip().lower() for flag in result.allergen_flags if flag.strip()]` preserving order).
  - Add `_normalize_instruction_steps(text: str | None) -> str | None` so jammed single-line numbered steps (`"1. Preheat... 2. Toss... 3. Bake..."`) are split with `\n` before step numbers (`(?<!\n)\s+(?=\d+\.\s+)` when at least `1. ` and `2. ` appear on the same line).
  - For ingredients with `quantity is None and unit is None` whose name indicates seasoning/oil/garnish (`salt`, `pepper`, `oil`, `cooking spray`, `herbs`, `parsley`, `cilantro`), default `unit = "to taste"` cleanly.
- **Dinner Course Filter in Discovery (`QA-2 F-14`):**
  - In `backend/app/planner/engine.py` Stage 2 discovery filtering: add a deterministic `_is_non_dinner_candidate(title: str, url: str, scraped: ScrapedRecipe | None) -> bool` filter that drops clearly non-dinner recipes (e.g., `\b(sourdough bread|banana bread|bread recipe|cake|cupcakes?|cookies?|brownies?|cheesecake|pie crust|frosting|icing|muffins?|pancakes?|waffles?|smoothie|milkshake|cocktail|margarita|lemonade|granola)\b` unless paired with savory dinner cues like `meatloaf`, `chicken pot pie`, `shepherd's pie`, `savory`, `flatbread pizza`).
- **OpenAPI Type Sync:** Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types` in `frontend/` so `enrichment_notice` is available to `HARDEN-2` and `tsc --noEmit` stays green.

---

## 3. Testing & Verification Criteria

### Offline Automated Tests (`pytest -q` — 100% deterministic, zero network)
1. **Hard-Allergen Slot Rejection (`QA-1 #1`):** `PATCH /api/v1/meal-plans/{plan}/slots/{slot}` with a meal carrying a household hard allergen returns HTTP `400` and leaves the slot unchanged; assigning a non-blocking person-alert meal (e.g., `Emma: milk`) still returns `200`.
2. **LLM Coordinator Priority & Orphan Skip (`QA-2 F-2`):**
   - Starting an interactive planner call waits/prioritizes ahead of queued background enrichment tasks.
   - An enrichment task for a `candidate` meal that was replaced/unlinked from all `MealPlanSlot`s exits early without calling `llm.complete_json`.
3. **Native `json_schema` Prompt Deduplication (`QA-2 F-1`):** Verify `OpenAILLMAdapter.complete_json()` does NOT embed `model_json_schema()` JSON text in the `system` message when native `json_schema` succeeds, and DOES embed it when falling back to `json_object`.
4. **Allergy Swap Fallback & Kid Note Dedup (`QA-2 F-3` & `F-6`):**
   - If the LLM schedules a dairy meal when `Emma` has a non-blocking `milk` allergy and returns `custom_kid_notes=None`, Stage 4 deterministically populates a swap note naming `Emma`.
   - Duplicate identical generic `custom_kid_notes` across multiple nights in the same week are deduplicated.
5. **Multi-Week Variety Avoid List (`QA-2 F-4`):** Regenerating 3 times in a row populates the avoid list with titles from prior runs (not just the single immediately preceding plan), preventing Week 3 from repeating Week 1.
6. **Pre-Prep < 30 Min Suppression (`QA-2 F-5`):**
   - `sanitize_pre_prep_notes("Chop veggies in the morning.", total_minutes=25)` returns `None`.
   - `sanitize_pre_prep_notes("Chop veggies in the morning.", total_minutes=40)` preserves the note.
   - `sanitize_pre_prep_notes("Marinate chicken overnight.", total_minutes=20)` preserves the note (essential marinate/thaw/slow-cooker cue).
7. **Shopping Dedup Polish (`QA-2 F-7`):**
   - `"Onion (Diced)"` + `"Yellow Onion, Diced"` merge into one `"onion"` item; `"Red Onion"` and `"Green Onion"` stay separate.
   - `"Salt and Pepper"` splits and merges cleanly with `"Salt"` and `"Black Pepper"`.
   - `"2 whole"` eggs + `"1 dozen"` eggs merge into `"14 count"` (while standalone `"1 dozen"` stays `"1 dozen"`).
8. **Blocked-URL Title Fallback & Output Hygiene (`QA-2 F-9`, `F-11`, `F-14`):**
   - Stub `recipe_fetcher` raising `403` on `https://example.com/recipes/honey-garlic-salmon/` falls back automatically to title `"Honey Garlic Salmon"`, reaches `enrichment_status="ready"`, keeps `source_url`, and sets `enrichment_notice="This site was blocked — generated meal based on title."`.
   - Mixed-case `["Gluten", "DAIRY", "gluten"]` normalizes to `["gluten", "dairy"]`.
   - Single-line `"1. Preheat oven. 2. Toss potatoes. 3. Bake 25 min."` splits onto 3 lines.
   - `"Slow Cooker No-Oven Sourdough Bread"` is filtered out of dinner discovery candidates, while `"Chicken Pot Pie"` and `"Flatbread Pizza"` are kept.

### Live GPU Outpost Verification (`stress_test_llm.py`)
- Against the isolated local Outpost stack (`LLM_BASE_URL` / `LLM_MODEL`), re-run:
  ```bash
  cd backend
  LLM_BASE_URL=<outpost-endpoint> LLM_MODEL=<model-id> \
    python scripts/stress_test_llm.py --scenarios A,B,C,D,E,F --output /tmp/harden1-stress.json
  ```
- Report **sanitized** before-vs-after numbers in the PR description (prompt size, median lineup latency, Scenario A 3-week overlap, Scenario B Emma dairy swap note pass rate, Scenario D `<30m` pre-prep suppression, Scenario F step splitting & lowercase flags). **NEVER commit `/tmp/harden1-stress.json` or any endpoint/IP/credential.**

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Offline Playwright E2E (`scripts/run_e2e.sh`): confirm zero regressions across existing passing tests.
