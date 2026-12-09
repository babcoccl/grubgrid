# Spec: PERF-1 — Fast Two-Phase Meal Planner, Parallel Discovery & LLM Hardening

> **Spec ID:** `PERF-1`  
> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/perf-1-fast-two-phase-meal-planner`  
> **Recommended Devin Model:** Higher *(concurrency/timeouts, two-phase planner + background enrichment wiring, `json_schema` structured decoding with fallback, allergy safety preservation, and live GPU Outpost benchmarking)*  
> **Prerequisites:** `UX2-C` merged (`main` at `cb18045`, Alembic `0015`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md`, `docs/adr/0014-fast-two-phase-meal-planning.md`

---

## 1. Objective

Eliminate Cloudflare 100-second timeouts (`net::ERR_CONNECTION_CLOSED`) on `POST /api/v1/meal-plans/generate` and make weekly planning & rerolls feel fast (~4–10 seconds on a local 27B `llama.cpp` server) by implementing **ADR-0014**:
1. **Two-Phase Planning (Slim Synchronous Lineup + Async Background Enrichment):**
   - Shrink `PlannedWeekDraft` and `SingleSlotProposal` so Stage 3 returns **only** a slim weekly lineup (`SlimProposedNewMeal` — title, `source_url`, brief description, times, proteins/methods, notes — **no** `components`, **no** `ingredients`, **no** multi-step instructions inside `/generate` or `/reroll`).
   - Persist new candidate meals immediately with `enrichment_status="pending"` (packing already-scraped recipe context into `raw_input` with `enrichment_skip_url_fetch=True` so background enrichment never re-fetches!) and enqueue existing `_enrich_meal_task()` via FastAPI `BackgroundTasks` right after commit.
   - Preserve 100% of deterministic allergy hard-blocking in Stage 2 & Stage 4 using `title + brief_description + scraped.raw_ingredients` before persisting.
2. **Parallel, Time-Boxed Stage 2 Discovery + In-Week Candidate Cache:**
   - Run SearXNG queries concurrently (`5s` timeout) and up to 5 distinct-domain recipe fetches concurrently (`5s` per-fetch timeout, **`8s` hard total Stage 2 budget**).
   - Add a bounded, tenant-scoped, 30-minute TTL in-memory discovery cache so repeated *Regenerate Week* / *Reroll* clicks spend `0ms` re-scraping.
   - Move `FOR UPDATE` row locking to the final DB persistence step only (never hold Postgres locks across SearXNG, HTTP scraping, or LLM calls!).
3. **Harden `OpenAILLMAdapter` for `llama.cpp` Speed & Reliability:**
   - Disable silent SDK retries (`max_retries=0`), enforce sensible per-call `max_tokens`, add native `response_format={"type": "json_schema", ...}` support with automatic fallback to `json_object`, route slim lineup/reroll calls to `LLM_FAST_MODEL` when set, and log structured per-stage latencies (`stage2_ms`, `stage3_ms`, `stage4_db_ms`, `total_ms`).
4. **Live GPU Outpost Benchmark Verification (`backend/scripts/benchmark_planner_llm.py`):**
   - Keep `pytest` **100% offline** per `AGENTS.md`.
   - Build a standalone opt-in CLI benchmark script and **run it against the user's GPU Outpost (`llama.cpp` server)** during verification to measure and tune real-world wall-clock latency (`< 12s` end-to-end target for weekly generation, zero schema repair retries) and include the measured benchmark output in the PR description!

### Explicit Non-Goals (Out of Scope for PERF-1)
- **Zero new Alembic migrations** (DB stays at `0015`).
- Do **NOT** weaken deterministic allergen safety (`PHASE-2B` / `PHASE-3A`) or novice-safe food-safety recipe instructions (`UX2-A` — those now run cleanly in background `_enrich_meal_task()`!).
- Do **NOT** commit personal LAN IPs, GPU Outpost hostnames, or API keys into git (`AGENTS.md` rule).

---

## 2. Backend Specification (`backend/`)

### 2.1 Harden `LLMProvider` & `OpenAILLMAdapter` (`backend/app/adapters/llm/`, `backend/app/core/config.py`)
1. **Protocol (`backend/app/adapters/llm/base.py` & `stub.py`):**
   - Add optional `max_tokens: int | None = None` to `complete_json(...)` and `complete_text(...)` on `LLMProvider` and `StubLLMProvider` (preserving default `None` for 100% backward compatibility).
2. **Settings (`backend/app/core/config.py` + `.env.example` + `infra/docker-compose.synology.yml`):**
   - Add `llm_structured_output_mode: Literal["auto", "json_schema", "json_object"] = "auto"` (`LLM_STRUCTURED_OUTPUT_MODE`).
   - Add `llm_planner_max_tokens: int = 1200` and `llm_enrichment_max_tokens: int = 2600`.
   - Wire `LLM_STRUCTURED_OUTPUT_MODE` into `.env.example` and `infra/docker-compose.synology.yml`.
3. **`OpenAILLMAdapter` (`backend/app/adapters/llm/openai_adapter.py`):**
   - Pass **`max_retries=0`** to `AsyncOpenAI(base_url=base_url, api_key=api_key, timeout=timeout, max_retries=0)` so timed-out local requests NEVER silently retry 3× behind the scenes!
   - Support `structured_output_mode: Literal["auto", "json_schema", "json_object"] = "auto"` in `__init__` (passed from `get_llm_provider()` in `backend/app/core/deps.py`).
   - In `complete_json(...)`:
     - When mode is `"auto"` or `"json_schema"` (and fallback hasn't tripped on this adapter instance):
       - Send `response_format={"type": "json_schema", "json_schema": {"name": response_model.__name__, "schema": schema_dict}}` — and **omit** dumping the giant raw JSON schema string into `system_prompt` (saving ~1,500–2,500 prompt tokens per call while `llama.cpp` compiles the schema directly into a GBNF grammar!).
       - If the server raises `openai.BadRequestError` or `openai.UnprocessableEntityError` (HTTP `400`/`422`), log a single warning, switch this instance to `json_object` fallback, and retry immediately with `ResponseFormatJSONObject(type="json_object")` + compact schema instructions.
     - Pass `max_tokens=max_tokens` when `max_tokens is not None` (and omit / `NOT_GIVEN` when `None`).
     - Log elapsed latency, model name, output character length, and whether repair retry was needed (`logger.info("LLM complete_json model=%s schema=%s ms=%d repair=%s", ...)`).

### 2.2 Parallel, Time-Boxed Stage 2 Web Discovery + In-Week Cache (`backend/app/planner/engine.py`, `backend/app/adapters/recipes/http_fetcher.py`, `backend/app/adapters/search/searxng_adapter.py`)
1. **Per-Request Timeout Parameter on `RecipeFetcher` / `HttpRecipeFetcher`:**
   - Allow `HttpRecipeFetcher.fetch(url, timeout_seconds: float | None = None)` (defaulting to existing `FETCH_TIMEOUT_SECONDS = 15.0` for explicit user-pasted recipe URLs, while Stage 2 autonomous discovery passes **`timeout_seconds=5.0`** so one slow food blog never stalls planning!).
2. **Parallel Discovery & Hard 8-Second Budget (`discover_recipes()`):**
   - Run the up to 2 `search_provider.search(query, max_results=6)` calls **concurrently** via `asyncio.gather(..., return_exceptions=True)` wrapped in `asyncio.timeout(5.0)` (logging and continuing gracefully if one query times out).
   - Filter out domains in `recipe_domain_cooldowns` (single DB query, unchanged).
   - Select up to **`MAX_DISCOVERY_FETCH_ATTEMPTS = 5`** distinct-domain candidates from `open_candidates` (at most 1 URL per domain in the concurrent batch!) and fetch them **in parallel** using `asyncio.gather(..., return_exceptions=True)` inside a hard **`asyncio.timeout(8.0)`** budget (with per-fetch `timeout_seconds=5.0`), cancelling stragglers once the 8s ceiling hits (keeping any recipes that already finished!).
   - Persist `recipe_domain_cooldowns` updates cleanly after the concurrent batch completes (never sharing a single `AsyncSession` across concurrent coroutines—do all HTTP fetches concurrently in pure async tasks, then write cooldown rows sequentially on `db`!).
   - **Pre-Filter Hard-Allergy Scraped Recipes:** Immediately run `assess_meal_safety()` against each scraped recipe (`title + raw_ingredients`) using `context.allergies` + blocking `context.people`, dropping any `blocked_allergen` scraped recipe BEFORE handing candidates to Stage 3!
3. **Compact Stage 3 Candidate Prompt:**
   - Because full step-by-step enrichment now runs asynchronously in Phase 2, trim `_discovery_prompt_lines()` so Stage 3 sees ONLY concise decision signals: `title`, `url`, `prep`, `cook`, top 8 `ingredients` (or brief snippet if unscraped) — **no** 600-character raw instructions wall inside the weekly lineup prompt!
   - Also cap `[ELIGIBLE FAMILY FAVORITES]` prompt lines cleanly (e.g., top 25 prioritized favorites, compact single-line format) and `[FEATURED & WEEKLY DEALS]` (top 15 featured/meat/produce deals) so total Stage 3 input stays lean (~1,200–2,000 tokens).
4. **Tenant-Scoped In-Week Discovery Cache (`backend/app/planner/discovery_cache.py`):**
   - Lightweight in-memory TTL cache (TTL = `30 minutes`, max `100` entries LRU-evicted) keyed by `(ctx.household_id, context.week_start_date, query_signature, deal_focused)`.
   - On cache hit (e.g., clicking *Regenerate Week* or *Reroll* again within the same planning session), return the cached `DiscoveryContext` in `0ms` (re-filtering against current `context.allergies` / blocking people in case settings changed!).
   - Provide `clear_discovery_cache()` helper for clean test isolation.

### 2.3 Two-Phase Slim Planning & Background Enrichment (`backend/app/planner/`, `backend/app/meals/enrichment.py`)
1. **Slim LLM Output Schemas (`backend/app/planner/schemas.py`):**
   - Add `SlimProposedNewMeal`:
     ```python
     class SlimProposedNewMeal(BaseModel):
         title: str = Field(min_length=1, max_length=200)
         source_url: str | None = None
         brief_description: str | None = Field(default=None, max_length=300)
         prep_minutes: int | None = Field(default=None, ge=0, le=1440)
         cook_minutes: int | None = Field(default=None, ge=0, le=1440)
         pre_prep_notes: str | None = Field(default=None, max_length=300)
         kid_variation_notes: str | None = Field(default=None, max_length=300)
         proteins: list[str] = Field(default_factory=list, max_length=4)
         cooking_methods: list[str] = Field(default_factory=list, max_length=4)
     ```
   - Update `_ProposalBase.new_meal` to `SlimProposedNewMeal | None = None` (updating `default_planned_week_fixture()` and `default_single_slot_fixture()` in `backend/app/core/deps.py` to match cleanly!).
   - Add `enrichment_status: str = "ready"` (`"pending" | "ready" | "failed"`) to `PlanSlotMealOut` (`backend/app/planner/schemas.py`) and populate it in `hydrate_plan()` (`backend/app/planner/service.py`).
2. **Slim Stage 3 Prompt & Fast-Model Routing (`backend/app/planner/engine.py`):**
   - Update `PLANNER_SYSTEM_PROMPT` to focus purely on selecting a great, balanced weekly lineup: pick favorites by `existing_meal_id` and propose slim `new_meal` selections (strongly preferring exact `source_url` from `WEB-DISCOVERED RECIPE CANDIDATES`), respecting allergies, appliances, and day time budgets—with concise `reasoning_badge` (< 80 chars).
   - Call `llm.complete_json(..., model=settings.llm_fast_model or None, max_tokens=settings.llm_planner_max_tokens)` for weekly plans and `max_tokens=min(600, settings.llm_planner_max_tokens)` for single-slot rerolls!
3. **Lock-Free Network Execution (`generate_plan()` & `reroll_slot()`):**
   - Do **NOT** hold `FOR UPDATE` on `MealPlan` while running Stage 2 discovery or Stage 3 LLM inference!
   - Check read-only pre-conditions (`completed` / `replace_locked` guard) upfront, run Stage 1/2/3 completely outside any row lock, and acquire `get_existing_plan(..., for_update=True)` ONLY right before persisting slots and committing!
4. **Persist Candidate Meal as `pending` & Trigger Background Enrichment:**
   - When `_persist_candidate_meal(db, ctx, proposed, scraped)` saves a new `Meal`:
     - Set `status="candidate"`, `enrichment_status="pending"`.
     - Populate `tags={"proteins": proposed.proteins, "cuisines": [], "cooking_methods": normalize_methods(proposed.cooking_methods), "effort_level": None}` and `prep_minutes` / `cook_minutes` / `pre_prep_notes` / `kid_variation_notes` immediately so the dinner card looks rich right away!
     - **Reuse Already-Scraped Data:** If `proposed.source_url` exists in `discovery.scraped`, serialize the scraped title, raw ingredients, full scraped instructions, and fallback text into `meal.raw_input` (e.g., prefixed `"Scraped recipe context:\n..."`) and set `meal.enrichment_skip_url_fetch = True`! Otherwise pack `proposed.title + brief_description + notes` into `meal.raw_input` and set `meal.enrichment_skip_url_fetch = not bool(proposed.source_url)`.
     - Run `apply_safety_metadata()` immediately against `title + brief_description + (scraped.raw_ingredients if scraped else [])`.
     - Return the list of newly created `pending_meal_ids: list[uuid.UUID]` from `generate_plan()` and `reroll_slot()`.
   - In `backend/app/planner/router.py` (`POST /generate` and `POST /{plan_id}/slots/{slot_id}/reroll`):
     - Accept `background_tasks: BackgroundTasks` and `session_factory: SessionFactoryDep`.
     - For each newly created `pending_meal_id`, schedule `background_tasks.add_task(_enrich_meal_task, meal_id, ctx.household_id, session_factory, llm, recipe_fetcher, skip_url_fetch=skip_flag)`!
     - Ensure `_enrich_meal_task()` passes `max_tokens=get_settings().llm_enrichment_max_tokens`, preserves `meal.source_type = "ai_discovered"` (never overwriting it to `"text_casual"` when enriching a planner candidate!), preserves `meal.source_url`, and updates full novice-safe instructions + ingredients + `refresh_meal_safety()` cleanly.
     - Note on Stage 4 safety: if `_enrich_meal_task()` discovers a hard `blocked_allergen` on an unscraped title-only meal after background enrichment finishes, `SafetyBadge` immediately flags it via `safety.status == "blocked_allergen"` on the next poll!
5. **Stage Timing Instrumentation (`backend/app/planner/engine.py`):**
   - Log structured `INFO` timing summary on every `generate_plan()` and `reroll_slot()`:
     `Planner generate_plan household=%s stage1_ms=%d stage2_ms=%d cache_hit=%s stage3_ms=%d stage4_db_ms=%d total_ms=%d pending_enrich=%d`
6. **Shopping List Pending-Enrichment Awareness (`backend/app/shopping/`):**
   - Add `pending_enrichment_count: int = 0` to `ShoppingListOut` (computed in `_hydrate` by counting planned meals on the linked `MealPlan` whose `enrichment_status == "pending"`), so the UI can show a subtle non-blocking banner (*"1 new recipe is still finishing its ingredient list — click Refresh from This Week in a moment."*) if a user jumps straight to Shopping List 2 seconds after generating!

### 2.4 Live GPU Outpost Benchmark Script (`backend/scripts/benchmark_planner_llm.py`)
Create an opt-in developer/Devin benchmark script (NOT collected by `pytest`!) that exercises the **real** `OpenAILLMAdapter` + `SlimPlannedWeekDraft` + `_enrich_meal_task` prompt against any configured OpenAI-compatible server (`--base-url`, `--model`, `--api-key`, defaulting to env vars `LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY`):
- Runs 3 real benchmark phases with representative household fixtures (12 favorites, 10 deals, 3 scraped web candidates, 5 people, weekly schedule):
  1. **Weekly Lineup (`SlimPlannedWeekDraft`)** — prints latency (`ms`), output char/token estimate, `structured_output_mode` used (`json_schema` vs fallback), and whether schema validation succeeded on attempt #1.
  2. **Single-Slot Reroll (`SingleSlotProposal`)** — prints latency (`ms`) and validation result.
  3. **Background New-Meal Enrichment (`MealEnrichmentResult`)** — prints latency (`ms`), ingredient count, and confirms novice-safe temperature/time instructions are present.
- Exits non-zero if Weekly Lineup fails schema validation or exceeds configurable `--max-plan-seconds` (default `25.0`).
- **Devin Verification Requirement:** Use the connected **GPU Outpost** to run `python backend/scripts/benchmark_planner_llm.py` against the live local LLM server, verify the real timings & first-pass JSON schema success, tune prompt/schema details if any friction appears on Qwen 3.6, and paste the **sanitized** timing summary (with **NO** LAN IPs or secrets!) into the PR description!

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **This Week Pending-Enrichment Polish (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - Whenever any planned slot has `slot.meal?.enrichment_status === 'pending'`:
     - Show a subtle, warm animated pill on that dinner card: **`Preparing recipe & ingredients…`** (with a small spinning indicator).
     - Enable lightweight React Query polling (`refetchInterval: hasPendingMeals ? 2500 : false`) on the `['meal-plan', ...]` query so cards automatically flip to full cook-time/ready state the moment background enrichment completes, and stop polling immediately once zero slots are `pending`!
   - If a slot has `slot.meal?.enrichment_status === 'failed'`, show a quiet inline **`Recipe details unavailable — Retry`** link/button (calling existing `POST /api/v1/meals/{meal_id}/retry-enrichment` or linking to `/meals/:id`).
3. **Shopping List Pending Notice (`frontend/src/pages/ShoppingPage.tsx`):**
   - If `shoppingList.pending_enrichment_count > 0`, show a quiet amber info strip above the list: *"{N} new dinner recipe(s) are still finishing their ingredient list — refresh in a few seconds to include them."* (and auto-poll `['shopping-list', ...]` every `4000ms` until `pending_enrichment_count === 0` or prompt a quick refresh!).

---

## 4. Testing & Acceptance Criteria

### Automated Offline Suite (`pytest -q` & `vitest` — 100% Offline!)
1. **Two-Phase Slim Generation & Background Enrichment:**
   - `POST /api/v1/meal-plans/generate` uses `SlimPlannedWeekDraft`, creates new candidate meals with `enrichment_status="pending"` (copying scraped context into `raw_input` and setting `enrichment_skip_url_fetch=True`), returns immediately with `slot.meal.enrichment_status`, and schedules background enrichment.
   - Running `_enrich_meal_task()` on that candidate preserves `source_type="ai_discovered"` and `source_url`, extracts ingredients & novice-safe components, and flips `enrichment_status` to `"ready"`.
2. **Allergy Safety Preserved in Two-Phase Mode:**
   - A Stage 2 scraped recipe containing a hard household allergen (`peanuts`) is excluded before/during Stage 4 even though Stage 3 no longer outputs `ingredients`.
3. **Parallel Discovery, Time-Boxing & Caching:**
   - Slow mocked `RecipeFetcher` calls run **concurrently** (verified via wall-clock timing or concurrent-in-flight counter in an async test) and respect the per-fetch/total timeout ceiling without failing the entire plan.
   - Second `discover_recipes()` call for the same household & week hits the in-memory discovery cache (`search_provider` and `recipe_fetcher` call counts do NOT increase); a different household does NOT read Household A's cache entry.
4. **`OpenAILLMAdapter` Structured Output & Fallback:**
   - Uses `type="json_schema"` when mode is `"auto"`, falls back seamlessly to `type="json_object"` on HTTP `400`/`422` without crashing, passes `max_tokens`, and sets `max_retries=0`.
5. **Frontend (`vitest`):**
   - `WeeklyPlanSection` renders `"Preparing recipe & ingredients…"` when `enrichment_status === 'pending'` and hides it once `'ready'`.
   - `ShoppingPage` shows the pending-enrichment notice when `pending_enrichment_count > 0`.

### Live GPU Outpost Verification (Manual/Devin Outpost Run — NOT in CI)
- Run `python backend/scripts/benchmark_planner_llm.py` via the GPU Outpost against the real local Qwen 3.6 `llama.cpp` server.
- Confirm:
  - Weekly lineup (`SlimPlannedWeekDraft`) completes well under 15–20 seconds (targeting ~3–10s) with valid JSON on the first pass (`repair=False`).
  - Single-slot reroll completes rapidly (`< 10s`).
  - Background enrichment (`MealEnrichmentResult`) produces concrete novice-safe temperatures, cook times, and USDA internal temps.
  - Report sanitized latency numbers in the PR description (zero LAN IPs or secrets!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
