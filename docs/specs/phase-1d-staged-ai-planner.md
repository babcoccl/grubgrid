# Spec: Phase 1D — Staged AI Weekly Meal Planner, SearXNG Discovery & 1-Click Reroll

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-1d-staged-ai-planner`  
> **Recommended Devin Model:** Higher *(core AI orchestration, Qwen 27B prompt design, deterministic guardrails, and SearXNG integration)*  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0003-flexible-meal-and-kid-fork-model.md`, `docs/adr/0005-multi-tenant-and-allergy-readiness.md`, `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md`

---

## 1. Objective

Deliver the centerpiece of **Grubgrid**: a fast, low-friction **4-Stage Hybrid AI Weekly Meal Planner** tuned for **Qwen 27B** (and cloud OpenAI-compatible models) that blends proven family favorites with new, sale-inspired dinner ideas discovered via `SearchProvider` (SearXNG):
1. **Meal Plan Persistence (`meal_plans` & `meal_plan_slots`):** One plan per household per Sunday-anchored week, supporting 7 dinner slots (`0=Sun..6=Sat`), slot types (`planned_meal`, `leftovers`, `eat_out`, `skip`), per-night kid-fork and pre-prep overrides, reasoning badges, and matched weekly deal IDs.
2. **Real `SearXNGSearchAdapter` Behind `SearchProvider`:** Query local SearXNG JSON API for new family-friendly / sale-aligned recipes, degrading gracefully to `[]` if SearXNG is unreachable so planning never fails.
3. **4-Stage Hybrid Planning Pipeline:** Deterministic Python context assembly & safety/cooldown filtering → `SearchProvider` + bounded `RecipeFetcher` discovery → narrow Pydantic-validated `LLMProvider` draft synthesis → deterministic post-checks (tenant validation, allergy guard, anti-hallucinated-URL guard, candidate persistence).
4. **1-Click Single-Night Reroll & Plan Locking:** Swap any single night cleanly without regenerating the rest of the week, pick a specific corpus meal, edit kid-fork/pre-prep notes inline, and **Lock Plan** (promoting candidate meals to `active` and updating `last_planned_at` / `times_planned`).
5. **"This Week" Hero UI on `/` (`DashboardPage`):** Turn the `/` ("This Week") view into the family's weekly planning workspace while preserving existing welcome header, health badge, onboarding callout, weekly deals summary, household members, and owner invite management.

### Explicit Non-Goals (Out of Scope for Phase 1D)
Do **NOT** implement any of the following in this PR:
- No `shopping_lists` / `shopping_list_items` synthesis or Hannaford search deep-link export (Phase 1E).
- No `meal_feedback` post-meal rating flow (Phase 1E — Phase 1D simply reads existing `meal.avg_rating` if non-null!).
- No breakfast/lunch slot generation yet (`meal_period` defaults to `"dinner"`, schema stays extensible for Phase 3).
- No full deterministic hidden-ingredient allergen taxonomy engine (Phase 2 — Phase 1D enforces direct case-insensitive matching against `household.allergies` plus prompt constraints and the required `allergies_confirmed_at` gate).
- No live SearXNG, live HTTP recipe fetching, or live LLM calls inside `pytest`.

---

## 2. Database Schema & Migration (`backend/`)

### 2.1 Alembic Migration `0005_meal_plans.py`
- `revision = "0005"`, `down_revision = "0004"`.
- **Important:** Import `app.planner.models` in `backend/alembic/env.py` AND register the planner router in `backend/app/main.py` so both Alembic and `backend/tests/conftest.py` (`Base.metadata`) automatically track `meal_plans` and `meal_plan_slots`.

### 2.2 New Tables (`backend/app/planner/models.py`)
Both tables inherit `TenantMixin, TimestampMixin, Base`:

1. **`meal_plans`**
   - `id: UUID` PK (default `uuid.uuid4`)
   - `household_id: UUID` (from `TenantMixin`)
   - `week_start_date: Date` not null *(Sunday starting the planned week, reusing `current_week_start()` from `app.deals.service`)*
   - `status: String(24)` not null, default `"draft"`, server default `"draft"` (`"draft" | "locked" | "completed"`)
   - `locked_at: DateTime(timezone=True)` nullable
   - `generation_summary: JSONB` not null, default `dict`, server default `'{}'::jsonb`
     - Shape: `{"dinners_requested": int, "favorites_count": int, "new_meals_count": int, "deals_considered": int, "warnings": list[str]}`
   - `created_at`, `updated_at`
   - Unique constraint: `uq_meal_plans_household_week (household_id, week_start_date)`

2. **`meal_plan_slots`**
   - `id: UUID` PK (default `uuid.uuid4`)
   - `household_id: UUID` (from `TenantMixin`)
   - `meal_plan_id: UUID` FK → `meal_plans.id` (`ON DELETE CASCADE`), indexed, not null
   - `day_of_week: Integer` not null *(0 = Sunday, 1 = Monday, 2 = Tuesday, 3 = Wednesday, 4 = Thursday, 5 = Friday, 6 = Saturday — aligns 1:1 with `week_start_date + timedelta(days=day_of_week)`)*
   - `meal_period: String(24)` not null, default `"dinner"`, server default `"dinner"`
   - `slot_type: String(24)` not null, default `"planned_meal"`, server default `"planned_meal"` (`"planned_meal" | "leftovers" | "eat_out" | "skip"`)
   - `meal_id: UUID | None` FK → `meals.id` (`ON DELETE SET NULL`), indexed, nullable
   - `custom_kid_notes: Text` nullable
   - `custom_pre_prep_notes: Text` nullable
   - `reasoning_badge: String(160)` nullable
   - `matched_deal_ids: JSONB` not null, default `list`, server default `'[]'::jsonb` *(list of `StoreDeal` UUID strings belonging to this household & week)*
   - `created_at`, `updated_at`
   - Unique constraint: `uq_meal_plan_slots_plan_day_period (meal_plan_id, day_of_week, meal_period)`

---

## 3. `SearXNGSearchAdapter` & Dependency Wiring

### 3.1 `SearXNGSearchAdapter` (`backend/app/adapters/search/searxng_adapter.py`)
Implements `SearchProvider` (`async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]`):
- Calls `f"{self._base_url.rstrip('/')}/search"` with query params:
  - `q`: `query`, `format`: `"json"`, `categories`: `"general"`, `language`: `"en-US"`
- Accepts injectable `client: httpx.AsyncClient | None = None` / `transport: httpx.AsyncBaseTransport | None = None` and `timeout: float = 10.0` so unit tests use `httpx.MockTransport` offline!
- Pure parser helper `parse_searxng_results(payload: dict[str, Any], *, max_results: int = 5) -> list[SearchResult]`:
  - Validates `results` list, requires `http://` or `https://` URL and non-empty `title`.
  - Filters out non-recipe social/video domains (`youtube.com`, `youtu.be`, `pinterest.com`, `tiktok.com`, `instagram.com`, `facebook.com`) that fail recipe extraction.
  - Deduplicates by normalized URL and truncates `snippet` to 300 chars.
- **Resilient degradation:** On timeout, HTTP error, connection failure, or malformed JSON, log a warning and return `[]` rather than raising—weekly meal planning must still succeed without SearXNG!

### 3.2 Dependency Wiring (`deps.py`, `conftest.py`, `infra/docker-compose.synology.yml`)
- Add `get_search_provider() -> SearchProvider` and `SearchProviderDep` in `backend/app/core/deps.py`:
  - Returns `SearXNGSearchAdapter(base_url=settings.searxng_base_url)` when `settings.search_provider == "searxng"`, else `StubSearchProvider()`.
- Register default `PlannedWeekDraft` and `SingleSlotProposal` fixtures in `default_llm_fixtures` / `conftest.py` AND override `get_search_provider` with `StubSearchProvider` in `conftest.py` so every test runs 100% offline.
- Do **NOT** change `SEARXNG_SECRET` in `docker-compose.synology.yml` to a mandatory `${VAR:?}` error (Docker Compose evaluates interpolation across inactive profiles); instead keep a non-empty fallback note in `infra/README.md` reminding users to set `SEARXNG_SECRET` when enabling `--profile search`.

---

## 4. The 4-Stage Hybrid Meal Planning Engine (`backend/app/planner/engine.py`)

Keep prompts tight, concrete, and Pydantic-validated for reliable **Qwen 27B** execution.

### Pre-Flight Gate
- Verify `household.allergies_confirmed_at is not None`. If `None`, raise `400 Bad Request`: `"Confirm household allergies in Settings or Onboarding before generating a meal plan."`.

### Stage 1 — Deterministic Context Assembly (Python, 0 LLM tokens)
1. Load `Household` (`allergies`, `dislikes`, `dietary_notes`, `default_dinners_per_week`, `default_new_meal_ratio`, `timezone`).
2. Load active `StoreDeal` rows for `(ctx.household_id, week_start_date)` (only if `request.use_deals` is `True`), ordered `is_featured DESC, category ASC`, keeping dinner-relevant categories (`meat`, `produce`, `dairy`, `pantry`, `frozen`, `bakery`, `other`; skipping `household` paper towels/detergent) and capped at **25 deals** (all `is_featured=True` deals included first!).
3. Load household's `Meal` rows (`status == "active"`, joined/preloaded with ingredient canonical names), **strictly excluding** `status in {"blocked", "archived"}`.
4. **Deterministic Allergy & Dislike Filtering:**
   - Normalize `allergies = [a.strip().lower() for a in household.allergies if a.strip()]`.
   - Helper `meal_hits_allergen(title, allergen_flags, ingredient_names, allergies) -> str | None`: checks case-insensitive word-boundary/substring match against `allergen_flags`, `title`, and every ingredient name. Exclude any corpus meal matching an allergy from eligible favorites!
   - Compute repeat cooldown (`REPEAT_COOLDOWN_DAYS = 14`): partition eligible meals into *fresh* (`last_planned_at is None` or older than 14 days) and *recent* (within 14 days). Sort each bucket by `(avg_rating or 0.0) DESC, times_planned ASC, updated_at DESC`, capping prompt context at top **30 meals** (fresh first, filling from recent only if fewer than 30).
   - Build a compact **Taste Profile Summary** string from the corpus (top 5 proteins, top 5 cuisines, average cook time, whether household frequently uses kid forks) so even a household with 10 casual meals steers new suggestions accurately.

### Stage 2 — Target Slot Allocation & Bounded Discovery (Python + `SearchProvider` + `RecipeFetcher`)
1. Determine the 7 dinner slots (`day_of_week = 0..6`):
   - Default dinner day priority order when `request.days` is omitted: `[1, 2, 3, 4, 5, 0, 6]` (Mon–Fri first, then Sun, then Sat). Take the first `dinners_count` (default `household.default_dinners_per_week`, clamped `1..7`) as `"planned_meal"` slots and mark remaining days as `"skip"`.
   - Apply any explicit `request.slot_overrides` (e.g., `{3: "leftovers", 5: "eat_out"}`) — overridden days are NOT filled by the planner!
   - Compute `planned_days`: sorted list of days with `slot_type == "planned_meal"`. If `planned_days` is empty, return `400 Bad Request` (`"Select at least one dinner night to plan."`).
2. Calculate target mix:
   - `ratio = request.new_meal_ratio if request.new_meal_ratio is not None else household.default_new_meal_ratio`
   - `desired_new = round(len(planned_days) * ratio)` (if `len(eligible_favorites) < len(planned_days) - desired_new`, increase `desired_new` so every planned night can be filled!).
3. If `desired_new > 0`:
   - Build 1–2 concise search queries using top starred/meat/produce deals (if `use_deals` and deals exist, e.g., `"easy family weeknight dinner {deal_ingredient} recipe"`) or the household's taste profile (avoiding allergies/dislikes).
   - Call `await search_provider.search(query, max_results=4)`.
   - Deduplicate results; optionally fetch up to **2** top URLs via `await recipe_fetcher.fetch(url)` (wrapping each fetch in `try/except` with no fatal errors) so the LLM gets real scraped titles, ingredients, and verified URLs. Track `allowed_discovered_urls: set[str]`.

### Stage 3 — Structured Plan Synthesis (Narrow LLM Call → Pydantic JSON)
Define Pydantic output models:
- `ProposedNewMeal`:
  - `title: str` (`min_length=1, max_length=200`)
  - `source_url: str | None = None`
  - `prep_minutes: int | None = None` (`ge=0, le=1440`)
  - `cook_minutes: int | None = None` (`ge=0, le=1440`)
  - `pre_prep_notes: str | None = None`
  - `kid_variation_notes: str | None = None`
  - `tags: MealTags = Field(default_factory=MealTags)`
  - `allergen_flags: list[str] = Field(default_factory=list)`
  - `components: list[EnrichedComponent] = Field(default_factory=list)`
  - `ingredients: list[EnrichedIngredient] = Field(default_factory=list)` *(reusing schemas from `app.meals.enrichment`!)*
- `PlannedSlotDraft`:
  - `day_of_week: int` (`ge=0, le=6`)
  - `existing_meal_id: uuid.UUID | None = None`
  - `new_meal: ProposedNewMeal | None = None`
  - `custom_kid_notes: str | None = None`
  - `custom_pre_prep_notes: str | None = None`
  - `reasoning_badge: str = Field(max_length=160)`
  - `matched_deal_ids: list[uuid.UUID] = Field(default_factory=list)`
  - Model validator: exactly one of `existing_meal_id` or `new_meal` must be set.
- `PlannedWeekDraft`:
  - `slots: list[PlannedSlotDraft]`

Prompt guidelines for Qwen 27B:
- Clearly separate `[HARD ALLERGY EXCLUSIONS]`, `[OPTIONAL DISLIKES]`, `[FEATURED & WEEKLY DEALS]`, `[ELIGIBLE FAMILY FAVORITES]`, `[WEB-DISCOVERED RECIPE CANDIDATES]`, `[TARGET DAYS & MIX]`, and `[WEEK NOTES]`.
- Instruct: avoid consecutive identical main proteins; include practical shared-ingredient `kid_variation_notes` and realistic morning/night-before `pre_prep_notes`; only set `new_meal.source_url` to an exact URL from `[WEB-DISCOVERED RECIPE CANDIDATES]` (otherwise `null`); keep `reasoning_badge` crisp (<80 chars).
- On LLM failure (`LLMOutputError` or exception): raise `502 Bad Gateway` with an actionable message; never wipe an existing plan!

### Stage 4 — Deterministic Post-Checks & Atomic Persistence (Python)
Validate and sanitize every `PlannedSlotDraft` before writing to PostgreSQL:
1. **Strict Tenant & Status Check on `existing_meal_id`:** Must exist in our Stage 1 `eligible_favorites_by_id` map for `ctx.household_id`. If the LLM returned an unknown, cross-tenant, blocked, or duplicate `meal_id`, reject that choice and fall back cleanly (pick an unused eligible favorite if available, else add a warning and mark slot `skip` rather than crashing or leaking!).
2. **Allergy Post-Check on `new_meal`:** Run `meal_hits_allergen(...)` on every `new_meal`. If an allergen slipped through the LLM, **drop that `new_meal`**, record a warning (*"Skipped an AI suggestion that conflicted with household allergies"*), and substitute an unused safe favorite if available!
3. **Anti-Hallucinated-URL Guard:** If `new_meal.source_url` is set and NOT in `allowed_discovered_urls`, clear `source_url = None` (never save a made-up broken URL!).
4. **Strict Tenant Check on `matched_deal_ids`:** Filter `matched_deal_ids` to the set of `StoreDeal.id` values loaded for `(ctx.household_id, week_start_date)` in Stage 1.
5. **Candidate Meal Persistence:** For each accepted `new_meal`, insert a `Meal` row with `household_id=ctx.household_id`, `source_type="ai_discovered"`, `status="candidate"`, `enrichment_status="ready"`, plus its `MealComponent` and `MealIngredient` rows (all with `household_id=ctx.household_id` and `canonical_name=canonicalize(...)`).
6. **Plan & Slot Persistence:** Upsert the `MealPlan` row for `(ctx.household_id, week_start_date)` (`status="draft"`, `locked_at=None`), replace all 7 `MealPlanSlot` rows (`day_of_week = 0..6`, `meal_period="dinner"`), store `generation_summary`, and commit atomically.

### Single-Night Reroll (`reroll_slot`)
- Schema `SingleSlotProposal`: same shape as `PlannedSlotDraft` (without `day_of_week`).
- Accepts `SlotRerollRequest`: `{mode: Literal["any", "favorite", "new", "deal_focused"] = "any", notes: str | None = None}`.
- Loads the plan's OTHER slots' meals (so the prompt explicitly excludes meals already in this week's plan + avoids repeating adjacent days' proteins!), runs the same Stage 1 filtering (and bounded `SearchProvider` query if `mode in {"new", "deal_focused"}` or `mode == "any"` with small corpus), calls `LLMProvider.complete_json(..., response_model=SingleSlotProposal)`, applies identical Stage 4 deterministic safety/tenant/URL post-checks, and updates ONLY the target `MealPlanSlot`!

---

## 5. Backend API Specification (`/api/v1/meal-plans`)

Register router in `backend/app/main.py` at `/api/v1/meal-plans` (`tags=["planner"]`). Every endpoint requires `CurrentContext` and enforces `household_id == ctx.household_id`.

1. **`GET /api/v1/meal-plans/current`** → `CurrentMealPlanResponse` (`{week_start_date: date, plan: MealPlanOut | None}`)
   - Query param: `week_start: date | None = None` (defaults to household's current Sunday via `current_week_start()`).
   - Hydrates each of the 7 slots (`day_of_week` 0..6) with:
     - `id`, `day_of_week`, `slot_date` (`week_start_date + timedelta(days=day_of_week)`), `meal_period`, `slot_type`, `meal_id`
     - `meal: PlanSlotMealOut | None` (`id`, `title`, `source_type`, `source_url`, `status`, `prep_minutes`, `cook_minutes`, `kid_variation_notes`, `pre_prep_notes`, `tags`, `ingredient_count`)
     - `custom_kid_notes`, `custom_pre_prep_notes`, `reasoning_badge`
     - `matched_deals: list[SlotDealBadgeOut]` (`id`, `store_name`, `item_name`, `sale_price_text`)

2. **`GET /api/v1/meal-plans`** → `list[MealPlanSummaryOut]`
   - Lists up to 12 most recent plans for `ctx.household_id` ordered `week_start_date DESC` (`id`, `week_start_date`, `status`, `locked_at`, `planned_dinner_count`, `created_at`).

3. **`POST /api/v1/meal-plans/generate`** (`201`) → `MealPlanOut`
   - Body `MealPlanGenerateRequest`:
     - `week_start_date: date | None = None`
     - `dinners_count: int | None = Field(default=None, ge=1, le=7)`
     - `days: list[int] | None = None` *(each `0..6`, unique)*
     - `new_meal_ratio: float | None = Field(default=None, ge=0.0, le=1.0)`
     - `slot_overrides: dict[int, Literal["leftovers", "eat_out", "skip"]] = Field(default_factory=dict)`
     - `use_deals: bool = True`
     - `notes: str | None = Field(default=None, max_length=500)`
     - `replace_locked: bool = False`
   - Rejects with `400` if `allergies_confirmed_at is None`.
   - Rejects with `409` if an existing plan for `(ctx.household_id, week_start_date)` has `status in {"locked", "completed"}` and `replace_locked` is `False`.

4. **`PATCH /api/v1/meal-plans/{plan_id}/slots/{slot_id}`** → `MealPlanSlotOut`
   - Verifies both `plan_id` and `slot_id` belong to `ctx.household_id` and `slot.meal_plan_id == plan.id` (`404` otherwise).
   - Rejects with `409` if `plan.status == "completed"`.
   - Body `SlotUpdateRequest`: `slot_type?`, `meal_id?`, `custom_kid_notes?`, `custom_pre_prep_notes?`, `reasoning_badge?` (using `model_fields_set` explicit-null clearing!).
   - If `meal_id` is set, verify `Meal` exists with `Meal.household_id == ctx.household_id` (`400` otherwise!). If `slot_type` changes to `"leftovers" | "eat_out" | "skip"`, clear `meal_id = None` and `matched_deal_ids = []`.

5. **`POST /api/v1/meal-plans/{plan_id}/slots/{slot_id}/reroll`** → `MealPlanSlotOut`
   - Verifies tenant ownership (`404` across tenants); rejects with `409` if `plan.status != "draft"`.
   - Runs single-night reroll and returns hydrated `MealPlanSlotOut`.

6. **`POST /api/v1/meal-plans/{plan_id}/lock`** → `MealPlanOut`
   - Verifies tenant ownership (`404` across tenants).
   - Idempotent: if already `"locked"`, returns hydrated `MealPlanOut` without double-incrementing `times_planned`.
   - Transitions `"draft"` → `"locked"`, sets `locked_at = datetime.now(UTC)`.
   - For every distinct `meal_id` in `planned_meal` slots belonging to `ctx.household_id`: if `meal.status == "candidate"`, promote to `meal.status = "active"`; set `meal.last_planned_at = now` and `meal.times_planned += 1`.

7. **`POST /api/v1/meal-plans/{plan_id}/unlock`** → `MealPlanOut`
   - Verifies tenant ownership (`404` across tenants); transitions `"locked"` → `"draft"` so nights can be edited/rerolled again (rejects `"completed"` with `409`).

---

## 6. Frontend Requirements (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types`!

### 6.1 Upgrade `/` (`DashboardPage.tsx` — "This Week")
Keep the existing `Welcome to {household.name}` header, `HealthBadge`, Onboarding callout card (when `allergies_confirmed_at === null`), `WeeklyDealsCard`, `Household Members` section, and owner `InviteCard` so **all existing Phase 0 / 1A / 1C tests remain green** (update `auth.test.tsx` mock routes to include `'GET /api/v1/meal-plans/current'` cleanly!).

Place the new **`WeeklyPlanSection`** (clean modular component in `frontend/src/components/WeeklyPlanSection.tsx` + slot picker/reroll controls) prominently near the top of `/` right under the header / onboarding prompt:
- **Week Navigation & Controls Bar:**
  - Prev Week / Next Week arrows + formatted week label (e.g., *"Week of Dec 6"*), plus plan status pill (`Draft` / `Locked` / `No Plan Yet`).
  - Primary **"Plan My Week"** button (when no plan exists) or **"Regenerate Draft"** (when draft exists) — disabled with an inline prompt linking to `/onboarding` if `allergies_confirmed_at === null`.
  - When a `"draft"` plan exists: prominent **"Lock Plan"** button (`POST /api/v1/meal-plans/{id}/lock`). When `"locked"`: crisp emerald banner (*"This week's plan is locked"*) + **"Unlock to Edit"** secondary button.
  - Collapsible **"Customize this week"** toggle (collapsed by default for zero clutter!): adjust dinner count (`1–7`), toggle *"Use weekly store deals"*, optional week notes input (*"e.g., quick 30-min meal Tuesday"*), and quick day toggles (*Dinner / Leftovers / Eat Out / Skip*).
- **7-Day Dinner Cards (`Sun`–`Sat`):**
  - Clean, scannable cards for each day showing Day + Date (e.g., **Monday, Dec 7**):
    - For `planned_meal`:
      - Meal title (clickable link to `/meals/:mealId`), total time pill (`prep + cook` min), source badge (`Favorite` vs `New Idea` when `status === "candidate"`).
      - **Reasoning / Deal badge** (emerald pill showing `reasoning_badge` and/or matched deal sale price!).
      - **Kid Fork** line (displays `custom_kid_notes ?? meal.kid_variation_notes`) and **Pre-Prep** line (displays `custom_pre_prep_notes ?? meal.pre_prep_notes`).
      - Draft-mode actions: **Reroll** button (with quick option for *Any / Favorite / New / On Sale*), **Swap Meal** picker (dropdown/modal of household's active meals from `/api/v1/meals`), **Edit Notes** inline editor for `custom_kid_notes` & `custom_pre_prep_notes`, and quick slot-type toggle (*Leftovers / Eat Out / Skip*).
    - For `leftovers` / `eat_out` / `skip`:
      - Compact muted card with label (*Leftovers*, *Eat Out*, *Unplanned / Skip*) and 1-click button to assign a meal or switch type when unlocked.
- **Surface Planner Warnings:** If `plan.generation_summary.warnings` is non-empty, display a clean subtle amber notice banner.

---

## 7. Required Tests

### Backend (`backend/tests/test_planner.py` + additions to `test_adapters.py`)
Must run 100% offline with `StubLLMProvider`, `StubSearchProvider`, `StubRecipeFetcher`, and `httpx.MockTransport`:
1. **`SearXNGSearchAdapter` unit tests (`test_adapters.py`):**
   - `parse_searxng_results` extracts valid results, filters out social/video domains (`youtube.com`, `pinterest.com`, `tiktok.com`), dedupes URLs, and respects `max_results`.
   - `SearXNGSearchAdapter.search` via `httpx.MockTransport` returns `[]` cleanly on HTTP 500, timeout, or malformed JSON (never crashes).
2. **4-Stage Planner & Guardrails (`test_planner.py`):**
   - Rejects `POST /api/v1/meal-plans/generate` with `400` when `allergies_confirmed_at` is `None`.
   - Generates a 7-slot weekly draft mixing existing household favorites + AI-discovered `candidate` meal (`status="candidate"`, with components & ingredients persisted), respecting `slot_overrides` (`leftovers`, `eat_out`) and `matched_deal_ids`.
   - **Allergy safety post-check:** Excludes allergen-matching corpus meals in Stage 1 AND drops any AI-suggested `new_meal` containing a household allergen in Stage 4, logging a warning!
   - **Anti-hallucinated-URL guard:** Strips any `new_meal.source_url` not returned by `SearchProvider`.
   - **LLM resilience:** Returns `502` on `LLMOutputError` without deleting an existing plan; succeeds cleanly even when `SearchProvider` returns `[]`.
   - **1-click Reroll:** `POST .../slots/{slot_id}/reroll` swaps only the target night without altering the other 6 slots; rejects reroll on a locked plan (`409`).
   - **Manual Slot Edit:** `PATCH .../slots/{slot_id}` switches slot type (`leftovers` clears `meal_id`), assigns a household meal, updates & explicit-null clears `custom_kid_notes` / `custom_pre_prep_notes`.
   - **Lock & Unlock:** `POST .../lock` promotes `"candidate"` meals to `"active"`, sets `last_planned_at`, increments `times_planned` exactly once (idempotent on repeated lock!), blocks accidental regenerate (`409` unless `replace_locked=True`); `POST .../unlock` re-enables editing/rerolling.
3. **Multi-tenant isolation (MANDATORY):**
   - Household B cannot view, edit (`404`), reroll (`404`), lock (`404`), or unlock (`404`) Household A's plan/slots.
   - Household B cannot assign Household A's `meal_id` to a slot via `PATCH` (`400`), AND even if a buggy LLM stub returns Household A's `meal_id` or `deal_id` during generation, Stage 4 strictly rejects/strips it!
4. Alembic `upgrade head` → `downgrade -1` (`0004`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/planner.test.tsx`)
1. Renders `/` with no plan yet → clicks **"Plan My Week"** → displays generated week with meal titles, deal/reasoning badges, kid-fork notes, and pre-prep hints.
2. Clicks **Reroll** on a night and verifies the updated night renders cleanly.
3. Edits a night's custom kid-fork note and switches another night to **Leftovers**.
4. Clicks **"Lock Plan"** and verifies locked banner & **"Unlock to Edit"** control appear.
5. Disables **"Plan My Week"** with onboarding link when `allergies_confirmed_at` is `null`.
6. All existing Phase 0, 1A, 1B, and 1C tests remain green (`auth.test.tsx` updated cleanly for the `/api/v1/meal-plans/current` query).

---

## 8. Acceptance Criteria

1. Alembic `0005_meal_plans.py` upgrades and downgrades cleanly against PostgreSQL 16; `app.planner.models` is imported in `backend/alembic/env.py` and `Base.metadata`.
2. `SearXNGSearchAdapter` cleanly implements `SearchProvider` and degrades gracefully on errors.
3. 4-stage hybrid planner enforces allergy gate, excludes blocked/archived/allergen-conflicting meals, leverages weekly & starred deals, prevents hallucinated URLs and cross-tenant IDs, and persists AI-discovered meals as `"candidate"` until locked.
4. Single-night reroll, manual slot editing (swap meal, leftovers/eat-out/skip, kid-fork & pre-prep notes), and idempotent lock/unlock work end-to-end.
5. Strict multi-tenant isolation is verified across all planner endpoints and even against adversarial/buggy LLM output referencing another household's UUIDs.
6. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated and pass CI drift checks.
7. Every backend and frontend quality gate in `AGENTS.md` passes with zero errors.
