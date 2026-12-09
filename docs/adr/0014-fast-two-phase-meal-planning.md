# ADR-0014: Fast Two-Phase Meal Planning, Parallel Time-Boxed Discovery & Background Recipe Enrichment

- **Status:** Accepted
- **Date:** 2026-12-09
- **Extends:** [ADR-0006](./0006-staged-llm-pipeline-and-provider-abstraction.md), [ADR-0012](./0012-selective-retailer-integrations-and-product-memory.md)

## Context
Live testing of `POST /api/v1/meal-plans/generate` behind Cloudflare Tunnel against a local 27B model (`llama.cpp` running `Qwen3.6-27B`) triggered Cloudflare's hard **100-second synchronous HTTP timeout** (`net::ERR_CONNECTION_CLOSED` / `Failed to fetch`) while the LLM server continued generating tokens in the background.

Root-cause profiling of the codebase revealed four compounding bottlenecks inside a single synchronous HTTP request:
1. **Sequential Stage 2 Web Discovery:** `discover_recipes()` ran 2 SearXNG searches sequentially and then up to 6 HTTP recipe fetches sequentially (each with a 15-second timeout), burning 25–50+ seconds before LLM inference even began—while holding a PostgreSQL `FOR UPDATE` row lock open.
2. **Monolithic Synchronous LLM Output:** Stage 3 forced the LLM to pick 5 dinners **and** generate full novice-safe multi-step instructions, oven/pan temperatures, USDA internal temps, components, and full ingredient arrays for every `new_meal` in one giant nested JSON payload (~5–7k input tokens + ~1.5–2.5k output tokens).
3. **Unconstrained JSON Mode & Silent Retries:** `OpenAILLMAdapter` used loose `type="json_object"` instead of native `json_schema` grammar-constrained decoding (triggering costly 2× full repair calls on minor Pydantic mismatches), lacked a `max_tokens` ceiling, and inherited `AsyncOpenAI`'s default `max_retries=2`.
4. **Redundant Work on Regenerate/Reroll:** Every click on *Regenerate Week* or *Reroll* re-scraped the web from scratch and generated full recipe details for candidate meals the user might immediately swap away.

## Decision
Split weekly meal planning into a **fast two-phase pipeline** targeting **< 10 seconds end-to-end synchronous latency** (well inside Cloudflare's 100-second edge ceiling):

1. **Phase 1 — Slim Synchronous Weekly Lineup Selection (`SlimPlannedWeekDraft`):**
   - Stage 3 returns **only** the lightweight weekly lineup: favorite `existing_meal_id` selections plus slim metadata for new meals (`title`, `source_url`, `brief_description`, `prep_minutes`, `cook_minutes`, `proteins`, `cooking_methods`, `pre_prep_notes`, `kid_variation_notes`, `reasoning_badge`, `matched_deal_ids`)—**zero** `components`, **zero** `ingredients`, and **zero** multi-step instructions during `/generate` or `/reroll`.
   - Stage 4 still deterministically enforces hard allergy exclusions (evaluating `title` + `brief_description` + Stage 2 `scraped.raw_ingredients` before persisting!), time budgets, and appliance warnings.
   - New candidate `Meal` rows persist immediately with `enrichment_status="pending"` and pre-populated scraped context in `raw_input` (`enrichment_skip_url_fetch=True` when already scraped), and `/generate` returns the complete week's lineup to the browser right away.
2. **Phase 2 — Asynchronous Background Recipe Enrichment (Reusing `_enrich_meal_task`):**
   - Immediately after committing the plan (or single-slot reroll), FastAPI `BackgroundTasks` enqueues `_enrich_meal_task()` for each newly created `pending` candidate meal to generate full novice-safe numbered steps (with explicit heat/oven temps, cook times, USDA internal temps), structured `MealComponent`s, `MealIngredient`s, and `refresh_meal_safety()`.
   - `PlanSlotMealOut` exposes `enrichment_status`; `WeeklyPlanSection` displays a crisp *"Preparing recipe & ingredients…"* indicator on any pending card and auto-polls gently until enrichment finishes.
3. **Parallel, Time-Boxed Stage 2 Discovery + In-Week Candidate Cache:**
   - Run SearXNG queries concurrently (`5s` timeout) and candidate scrapes concurrently across distinct domains (`5s` per-fetch timeout, **`8s` hard total Stage 2 budget**).
   - Cache discovered/scraped candidates in a bounded, tenant-scoped, 30-minute TTL in-memory cache keyed by `(household_id, week_start_date, query_signature)` so repeated *Regenerate Week* and *Reroll* clicks spend `0ms` re-scraping.
   - Acquire the Postgres `FOR UPDATE` row lock only during the final DB persistence transaction—never across web scraping or LLM calls.
4. **Hardened `OpenAILLMAdapter` & Live GPU Outpost Benchmark Harness:**
   - Disable silent SDK retries (`max_retries=0`), enforce explicit per-call `max_tokens`, support `llama.cpp`-compatible `response_format={"type": "json_schema", ...}` with automatic fallback to `json_object`, route slim lineup/reroll calls to `LLM_FAST_MODEL` when configured, and emit structured per-stage timing logs (`stage2_ms`, `stage3_ms`, `total_ms`).
   - Keep `pytest` 100% offline/deterministic (`AGENTS.md`), and add an opt-in live benchmark CLI (`backend/scripts/benchmark_planner_llm.py`) that Devin and developers can run against the local GPU Outpost (`llama.cpp`) to verify real-world wall-clock latency and zero schema retries.

## Alternatives Considered
- **Converting `/meal-plans/generate` into a polling job (202 Accepted):** Avoids Cloudflare's 100s timeout, *but* still leaves the user staring at a spinner for 60–90 seconds and wastes tokens enriching candidate meals the user immediately rerolls. Two-phase slim lineup + background enrichment solves both timeout *and* perceived latency (10× faster!).
- **Raising Cloudflare timeout / bypassing proxy:** Not possible on Cloudflare Free/Pro plans (100s hard cap) and does not fix poor user wait times.

## Consequences
- **Positive:** Drops weekly plan generation and single-slot rerolls from 60–120s+ timeouts to ~4–10s perceived latency; eliminates Cloudflare `ERR_CONNECTION_CLOSED`; preserves full novice-safe recipe quality & deterministic allergy safety via background enrichment; stops holding DB row locks across external network I/O.
- **Negative:** Newly discovered candidate meals have a brief ~5–15s `"pending"` window before their full ingredients are ready for Shopping List generation (mitigated cleanly with auto-polling on This Week and a clear pending-enrichment notice on Shopping List).
