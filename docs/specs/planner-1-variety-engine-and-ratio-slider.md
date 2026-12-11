# Spec: PLANNER-1 — Empirical Recipe Variety Engine, 0–100% New Meal Ratio Slider & Shopping Allergen Guard

> **Spec ID:** `PLANNER-1`  
> **Status:** Ready for Devin.ai *(finalized from `QA-3` empirical report `da0ded8`)*  
> **Target Branch:** `feat/planner-1-variety-engine-and-ratio-slider`  
> **Recommended Devin Model:** Higher *(LLM sampling controls, ratio-aware Stage 4 resolver, multi-cuisine Stage 2 retrieval, shopping allergen safety guard, dual-surface 0–100% slider UI & E2E)*  
> **Prerequisites:** `QA-3` (`da0ded8`) and `ONBOARD-5` merged (`main` at Alembic `0022`; **zero DB migrations required!**)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-3-variety-and-randomness-report.md`, `docs/adr/0011-companion-extension-and-safety-engine.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Ship the empirically proven variety, anti-repetition, and ratio-adherence upgrades from `QA-3` (`docs/qa/qa-3-variety-and-randomness-report.md`), replace the 3 fixed New Meal Ratio preset buttons with a smooth **0–100% slider** in both **Settings** and **This Week**, and close the backend shopping-list allergen safety guard escalated during `ONBOARD-4`—with **zero database migrations**:

1. **Apply `QA-3`-Proven Variety & Sampling Winners (`backend/app/households/`, `backend/app/adapters/llm/`, `backend/app/planner/engine.py`):**
   - **De-prime `"Classic"`:** Rename `"american"` display label from `"American Classics"` → `"American"` in `CUISINE_LABELS` / `CUISINE_CATALOG`.
   - **Verbatim `P1` Anti-Cliché Prompt Rule:** Add the `QA-3`-winning rule (0% lead-clustered weeks, 80% 5-week uniqueness, 4.0 distinct proteins/week) to `_planner_system_prompt()`—and explicitly do **NOT** add a soft rotated palette to the final prompt (proven counterproductive in `QA-3` Experiment 3).
   - **`Arm D` Sampling Controls & Truncation Guard:** Use `temperature=0.85`, `presence_penalty=0.35`, `top_p=0.92` on weekly/reroll planner calls, plus opt-in `LLM_MIN_P` (default `None` for cloud OpenAI portability; configurable to `0.05` on Synology `llama.cpp` via `extra_body`!), raise `WEEKLY_LINEUP_MAX_TOKENS` from `1050` → `1400`, and log `finish_reason == "length"`.
   - **Rich Multi-Cuisine Stage 2 Retrieval:** When `desired_new >= 3`, run up to **4 concurrent queries** rotating across distinct preferred cuisines, proteins, and weekly deals, raising fetch attempts from `5` → `8` (strictly respecting the existing `5s` search / `8s` total Stage 2 budget) and interleaving/shuffling candidates per regeneration.
2. **True 0–100% Ratio Contract + Ratio-Aware Stage 4 Resolver (`backend/app/planner/engine.py`):**
   - Replace banker's rounding in `desired_new_count()` with **weighted probabilistic rounding** for fractional targets (e.g., `50%` of 5 nights alternates naturally between 2 and 3 new meals across regenerations when `rng` is supplied, deterministic when `rng=None`).
   - State the exact integer split in Stage 3 (`Pick exactly {fav_target} favorites and {desired_new} new meals`).
   - **`0%` (`ratio == 0.0`):** Skip Stage 2 web discovery completely when safe favorites `>= len(planned_days)`, omit new-meal creation in Stage 3, and stay strictly favorites-only.
   - **`100%` (`ratio >= 0.99`):** Omit `ELIGIBLE FAMILY FAVORITES` from Stage 3 selection choices (keeping only a compact taste/avoid note) AND make `_resolve_weekly_choices()` **ratio-aware** so rejected/missing new meals ALWAYS repair from scraped/discovered/relaxed new meals first—never silently falling back to saved favorites at `100%` unless hard allergies genuinely exhaust every safe new candidate!
   - **Mixed ratios (`1%–99%`):** Make `_resolve_weekly_choices()` preserve the requested favorite vs. new-meal split by repairing a rejected `new_meal` with another `new_meal` first (and a rejected favorite with another favorite first) rather than blindly substituting favorites for rejected new meals!
3. **0–100% New Meal Ratio Slider on BOTH Settings & `Customize this week` (`frontend/`):**
   - **`SettingsPage.tsx`:** Replace the 3 `RATIO_PRESETS` buttons (`Mostly Favorites`, `Balanced`, `Adventurous`) with an accessible `0`–`100` range slider (step `5`, mapped to `0.00`–`1.00`) showing live numeric `%` + human label (`0% — Favorites only` → `100% — All new discoveries`).
   - **`WeeklyPlanSection.tsx` (`Customize this week`):** Add the same compact `0`–`100%` slider initialized from `session.household.default_new_meal_ratio`, sending `new_meal_ratio` as a per-week override on `POST /api/v1/meal-plans/generate` without altering the household's saved Settings default.
4. **Backend Shopping-List Allergen Safety Guard (`backend/app/shopping/router.py`):**
   - Right next to the existing `pending` / `failed` `409 Conflict` guards in `POST /api/v1/shopping-lists/generate`, evaluate `assess_meal_safety(...)` on all planned dinner meals and prepared breakfast meals against the household's current hard allergies and `block_household_plan` people—returning **`409 Conflict`** naming the conflicting meal(s) if any planned meal is now `blocked_allergen`!

### Explicit Non-Goals (Out of Scope for PLANNER-1)
- **Zero Alembic migrations** (stay at Alembic `0022`).
- **Zero OpenAPI schema breaking changes** (`default_new_meal_ratio` and `new_meal_ratio` already accept `float` `0.0..1.0`!).
- Do **NOT** add a soft rotated `(cuisine, format)` palette into the final Stage 3 prompt (`QA-3` proved `P2` regressed variety vs. `P1`).
- Do **NOT** change `LLM_DISABLE_THINKING` default (`false` in code, `true` on Synology).
- Keep `pytest`, `vitest`, and Playwright E2E 100% offline.

---

## 2. Backend Specification (`backend/`)

### 2.1 Cuisine Label De-Priming (`backend/app/households/schemas.py`, `presets.py`)
- Change `"american": "American Classics"` → **`"american": "American"`** in `CUISINE_LABELS` (and `CUISINE_CATALOG` if separately labeled) so `HouseholdProfile` and prompts stop priming the LLM with `"Classic"`.

### 2.2 Sampling Parameters, Optional `LLM_MIN_P` & Truncation Diagnostics (`config.py`, `deps.py`, `adapters/llm/`, `.env.example`, `infra/docker-compose.synology.yml`)
1. **`backend/app/core/config.py`:**
   - Add `llm_min_p: float | None = Field(default=None, ge=0.0, le=1.0)` (include `"llm_min_p"` in `_empty_to_none` validator so empty env var parses cleanly to `None`).
2. **`.env.example` & `infra/docker-compose.synology.yml`:**
   - Document `# LLM_MIN_P=0.05` (commented out by default) in `.env.example` under `# --- LLM`, noting it is an optional `llama.cpp`-specific sampling parameter (`extra_body`) that should remain unset for strict cloud OpenAI endpoints.
   - Forward `LLM_MIN_P: ${LLM_MIN_P:-}` in `infra/docker-compose.synology.yml`.
3. **`backend/app/adapters/llm/base.py`, `stub.py`, `openai_adapter.py`, `deps.py`:**
   - Extend `LLMProvider.complete_json(...)` and `StubLLMProvider.complete_json(...)` with optional keyword-only args:
     - `presence_penalty: float | None = None`
     - `top_p: float | None = None`
     *(Record both in `StubLLMProvider.calls` for deterministic unit test assertions!)*
   - Update `OpenAILLMAdapter.__init__(..., min_p: float | None = None)` and pass `min_p=settings.llm_min_p` from `get_llm_provider()` in `backend/app/core/deps.py`.
   - In `OpenAILLMAdapter._create_completion(...)`:
     - Forward `presence_penalty` and `top_p` to `self._client.chat.completions.create(...)` ONLY when not `None` (using `NOT_GIVEN` otherwise, keeping non-planner calls & cloud APIs unaffected).
     - Build `extra_body: dict[str, Any] = {}`:
       - If `self._disable_thinking and response_format is not NOT_GIVEN`: `extra_body["chat_template_kwargs"] = {"enable_thinking": False}`.
       - If `self._min_p is not None and temperature is not None`: `extra_body["min_p"] = self._min_p` *(applies only to tuned sampling calls like the planner, preserving deterministic extraction calls!)*.
       - Include `kwargs["extra_body"] = extra_body` ONLY when `extra_body` is non-empty!
     - Store `self.last_finish_reason = getattr(completion.choices[0], "finish_reason", None)` and log `logger.warning("LLM completion truncated at max_tokens=%s (model=%s)", max_tokens, model or self._model)` whenever `self.last_finish_reason == "length"`.

### 2.3 Variety Prompt, Rich Multi-Cuisine Stage 2 Retrieval & Ratio-Aware Resolver (`backend/app/planner/engine.py`)
1. **Constants & Planner Sampling (`Arm D`):**
   - Raise `WEEKLY_LINEUP_MAX_TOKENS` from `1050` → **`1400`**.
   - Define planner sampling constants:
     - `PLANNER_TEMPERATURE = 0.85`
     - `PLANNER_PRESENCE_PENALTY = 0.35`
     - `PLANNER_TOP_P = 0.92`
   - Pass `temperature=PLANNER_TEMPERATURE`, `presence_penalty=PLANNER_PRESENCE_PENALTY`, `top_p=PLANNER_TOP_P` on weekly lineup (`_complete_weekly_draft`) and single-slot reroll calls!
2. **Verbatim `P1` Anti-Cliché System Prompt Rule (`_planner_system_prompt`):**
   - Append the `QA-3`-validated rule into `_planner_system_prompt()`:
     `"Never start two dinner titles in the same week with the same opening word; avoid filler adjectives like Classic, Easy, Quick, Simple, Homemade; vary formats across the week—skillet, bowl/stir-fry, roasted/sheet-pan, soup/stew, pasta/noodle, tacos/wraps."`
   - Do **NOT** inject any soft rotated `(cuisine, format)` palette into the final prompt (`QA-3` proved `P2` regressed variety!).
3. **Rich Multi-Cuisine Stage 2 Retrieval (`_search_queries`, `discover_recipes`):**
   - When `desired_new <= 0`: return an empty `DiscoveryContext` immediately (zero SearXNG/HTTP overhead at `0%`!).
   - When `desired_new >= 3`:
     - Generate up to **4 distinct concurrent queries** rotating across *different* `preferred_cuisines` (sampling without replacement when multiple cuisines exist), distinct deal ingredients / proteins, and `search_query_themes` (never repeating the same single cuisine across all queries!).
     - Allow up to **`8`** concurrent fetch attempts (`max_fetches = 8 if desired_new >= 3 else 5`) across distinct non-cooled-down domains while strictly keeping `STAGE2_SEARCH_TIMEOUT_SECONDS = 5.0` and `STAGE2_TOTAL_TIMEOUT_SECONDS = 8.0`!
   - Shuffle/interleave candidate order in `_discovery_prompt_lines()` using the request's `rng` so consecutive regenerations don't anchor on identical top-1/top-2 candidates.
4. **Weighted Probabilistic Fractional Rounding (`desired_new_count`):**
   - Update `desired_new_count(planned_count: int, ratio: float, favorites_count: int, *, rng: random.Random | None = None) -> int`:
     - If `ratio <= 0.0`: `desired = 0`
     - Else if `ratio >= 0.99`: `desired = planned_count`
     - Else: `exact = planned_count * ratio`; `floor_val = math.floor(exact)`; `frac = exact - floor_val`; if `rng is not None`: `desired = floor_val + (1 if rng.random() < frac else 0)`; else `desired = round(exact)`.
     - Still bump `desired` up if `favorites_count < planned_count - desired` (cannot assign more favorites than safe favorites exist!), clamped to `0..planned_count`.
5. **Strict Stage 3 Prompt Framing for `0%`, Mixed, and `100%` (`_weekly_prompt`):**
   - Compute `desired_favorites = max(0, len(planned_days) - desired_new)`.
   - **When `desired_new == 0` (`0%` favorites-only):**
     - Instruct explicitly: `"Plan exactly these days: {target_days}. Pick ONLY from ELIGIBLE FAMILY FAVORITES (0 new_meal entries; set new_meal to null on every slot)."`
     - Omit `[WEB-DISCOVERED RECIPE CANDIDATES]` block.
   - **When `desired_favorites == 0` (`100%` non-favorites):**
     - Omit the `[ELIGIBLE FAMILY FAVORITES]` ID list from Stage 3 selection choices (keep ONLY the compact 1-line `Taste profile` summary + avoid list so the LLM cannot pick an `existing_meal_id`!).
     - Instruct explicitly: `"Plan exactly these days: {target_days}. Every single slot MUST be a fresh new_meal (set existing_meal_id to null on every slot); do NOT reuse saved favorites."`
   - **When mixed (`desired_new > 0` and `desired_favorites > 0`):**
     - Instruct explicitly: `"Plan exactly these days: {target_days}. Pick EXACTLY {desired_favorites} meals from ELIGIBLE FAMILY FAVORITES and EXACTLY {desired_new} new_meal choices."`
6. **Ratio-Aware Stage 4 Resolver (`_resolve_weekly_choices` — Critical `QA-3` Fix!):**
   - Pass `desired_new: int` (and `desired_favorites = len(planned_days) - desired_new`) into `_resolve_weekly_choices(...)`!
   - Enforce ratio discipline when accepting proposals AND when repairing rejected/missing slots:
     - **Cap enforcement:**
       - If `desired_favorites == 0` (`100%` new): reject any LLM `existing_meal_id` proposal (`meal_id = None`) so it repairs with a `new_meal`!
       - If `desired_new == 0` (`0%` new) and `len(context.eligible_favorites) >= len(planned_days)`: reject any LLM `new_meal` proposal (`new_meal = None`) so it repairs with a favorite!
       - At mixed ratios, track running `favorites_count` and `new_count` against `desired_favorites` and `desired_new`: if accepting a proposal would exceed its quota AND a valid meal of the under-quota kind is available, prefer repairing with the under-quota kind!
     - **Ratio-aware repair order when a slot is empty (`meal_id is None and new_meal is None`):**
       - Decide `prefer_new = (desired_favorites == 0) or (new_count < desired_new and (favorites_count >= desired_favorites or new_choice_rejected))` (and `prefer_favorite = not prefer_new`).
       - **When `prefer_new` is True:**
         1. Try fresh `_scraped_new_meal(...)` (excluding avoided + used)
         2. Try relaxed-avoid `_scraped_new_meal(...)` (excluding only used this week)
         3. Try `rejected_new_meal` (if not used this week)
         4. Try un-scraped safe `discovery.results` fallback (excluding only used this week)
         5. **ONLY if all safe new-meal options are genuinely exhausted** (and never before steps 1–4!): fall back to `_unused_favorite(...)` (fresh, then relaxed-avoid) so a night is never needlessly skipped when safe food exists!
       - **When `prefer_favorite` is True:**
         1. Try fresh `_unused_favorite(...)` (excluding avoided + used)
         2. Try relaxed-avoid `_unused_favorite(...)` (excluding only used this week)
         3. Only if safe favorites are exhausted: fall back to `_scraped_new_meal(...)` / `discovery.results`!
   - Hard-allergen enforcement remains 100% non-negotiable across every branch!

### 2.4 Backend Shopping-List Allergen Safety Guard (`backend/app/shopping/router.py`)
- In `POST /api/v1/shopping-lists/generate`, right after checking `enrichment_counts` for `pending`/`failed` planned meals (`lines 420–431`):
  - Load all planned dinner `Meal` rows (`MealPlanSlot` with `slot_type == "planned_meal"`) and prepared breakfast `Meal` rows (`MealPlanDayBreakfast` with `mode == "prepared_meal"`) for `plan`, strictly scoped to `ctx.household_id`.
  - Load household `allergies`, active `people` (`load_household_people_profiles`), and `load_meal_safety_texts(db, planned_meals)`.
  - Evaluate `assess_meal_safety(...)` on each meal; collect titles where `assessment.status == "blocked_allergen"`.
  - If any blocked meals exist, raise:
    ```python
    raise HTTPException(
        status.HTTP_409_CONFLICT,
        f"One or more planned meals conflict with your household allergies ({', '.join(blocked_titles[:3])}). "
        "Swap or remove them on This Week before refreshing your shopping list.",
    )
    ```

---

## 3. Frontend Specification (`frontend/`)

### 3.1 Reusable `NewMealRatioSlider` Component (`frontend/src/components/NewMealRatioSlider.tsx`)
- Clean, accessible range slider (`<input type="range" min={0} max={100} step={5} ... />`):
  - Props: `{ id?: string; value: number /* 0..1 */; onChange: (ratio: number) => void; disabled?: boolean; compact?: boolean }`.
  - Displays live percentage + concise helper label:
    - `0%` → **`0% — Favorites only`**
    - `5–30%` → **`{pct}% — Mostly favorites`**
    - `35–65%` → **`{pct}% — Balanced mix`**
    - `70–95%` → **`{pct}% — Mostly new ideas`**
    - `100%` → **`100% — All new discoveries`**
  - Renders clean endpoint hints underneath (`0% Favorites` on left, `100% All new` on right) and converts smoothly `Math.round(value * 100)` ↔ `Number((pct / 100).toFixed(2))`.
  - Mobile-safe at `390px` (`w-full min-w-0 accent-emerald-600`).

### 3.2 Settings Page (`frontend/src/pages/SettingsPage.tsx`)
- Replace the 3 `RATIO_PRESETS` buttons (`Mostly Favorites (20%)`, `Balanced (35%)`, `Adventurous (60%)`) in **Household Defaults** with `<NewMealRatioSlider id="default-new-meal-ratio" value={form.default_new_meal_ratio} onChange={...} />`.
- Remove unused `RATIO_PRESETS` constant.

### 3.3 This Week — `Customize this week` Per-Week Override (`frontend/src/components/WeeklyPlanSection.tsx`)
- Add local state `newMealRatio` initialized from `session?.household.default_new_meal_ratio ?? 0.35` (syncing cleanly when session loads if not yet customized by the user).
- Inside the collapsible **`Customize this week`** panel, add `<NewMealRatioSlider id="planner-new-meal-ratio" value={newMealRatio} onChange={(ratio) => { setNewMealRatio(ratio); setRatioCustomized(true) }} compact />`.
- Include `new_meal_ratio: newMealRatio` in the `POST /api/v1/meal-plans/generate` request body when generating/regenerating (without modifying the saved household Settings default!).
- Show the active % cleanly in the collapsed summary subtitle: e.g. `{plannedDays.length} dinners · {Math.round(newMealRatio * 100)}% new · Deals {useDeals ? 'on' : 'off'}`.

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Cuisine Label & Prompt:** `"american"` renders as `"American"` (not `"American Classics"`); `_planner_system_prompt()` includes the verbatim `P1` anti-cliché rule.
2. **Sampling Controls & `LLM_MIN_P`:**
   - Planner calls pass `temperature=0.85`, `presence_penalty=0.35`, `top_p=0.92`, and `max_tokens=1400` to `LLMProvider.complete_json()`.
   - `OpenAILLMAdapter(..., min_p=0.05)` includes `"min_p": 0.05` in `extra_body` when `temperature` is set; `min_p=None` omits `min_p` (and omits `extra_body` entirely when `disable_thinking=False`).
   - Truncated completion (`finish_reason="length"`) logs a warning.
3. **Rich Multi-Cuisine Stage 2 Discovery:**
   - At `desired_new == 0`, Stage 2 makes zero search calls.
   - At `desired_new >= 3` with multiple `preferred_cuisines`, `_search_queries()` produces up to 4 distinct queries covering multiple cuisines (not repeating a single cuisine).
4. **Ratio-Aware Resolver & Fractional Rounding (`0%`, `50%`, `100%`):**
   - `desired_new_count(5, 0.5, 5, rng=...)` returns both `2` and `3` across random seeds (weighted probabilistic rounding) and stays `0` at `0.0` / `5` at `1.0`.
   - At `ratio = 0.0` (with 5+ safe favorites), `_resolve_weekly_choices()` returns 5 favorites and 0 new meals (even if a stub LLM proposes a `new_meal`).
   - At `ratio = 1.0`, Stage 3 omits `[ELIGIBLE FAMILY FAVORITES]` selection IDs AND `_resolve_weekly_choices()` repairs rejected new meals using scraped/discovered new meals rather than falling back to saved favorites (returning 5 new meals, 0 favorites!).
   - At `ratio = 0.4`–`0.6`, rejecting a `new_meal` repairs with another `new_meal` first rather than converting it into a favorite!
   - Hard-allergen exclusions stay 100% enforced across all ratios.
5. **Shopping-List Allergen Guard (`409 Conflict`):**
   - If a household adds a new hard allergy (`peanuts`) or `block_household_plan=True` person allergy after a meal containing peanuts is already on This Week's plan (dinner OR prepared breakfast), `POST /api/v1/shopping-lists/generate` returns **`409 Conflict`** naming the blocked meal and does NOT add its ingredients to the shopping list!
   - Safe plans (and non-blocking person alerts with `block_household_plan=False`) still generate shopping lists cleanly (`201 Created`).
   - Strictly tenant-scoped to `ctx.household_id`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- Update `frontend/src/tests/harden2.test.tsx` (replacing `Adventurous (60%)` button assertion with `NewMealRatioSlider` value/accessibility checks!).
- Update `frontend/src/tests/planner.test.tsx` to verify the per-week `New meal ratio` slider inside `Customize this week` passes `new_meal_ratio` to `POST /api/v1/meal-plans/generate`.
- Update `frontend/e2e/03-settings-toggles-appliances-and-schedule.spec.ts` to test setting and persisting the `0–100%` New Meal Ratio slider in Settings!
- Verify all **31/31** Playwright E2E tests (`scripts/run_e2e.sh`) pass cleanly (including Desktop + Mobile `390px` zero horizontal overflow!).

### Optional Live GPU Outpost Verification (If Outpost Attached)
- Re-run `python -m scripts.variety_bench_llm` (or smoke check) on the GPU Outpost to confirm real-world `0%`/`50%`/`100%` resolved ratio adherence and low lead-word clustering; never commit temporary benchmark JSON or host details!

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green).
