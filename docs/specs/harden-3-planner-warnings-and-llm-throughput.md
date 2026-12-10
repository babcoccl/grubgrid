# Spec: HARDEN-3 — Clean Planner Warnings, Parallel Enrichment Concurrency & Optional Qwen Thinking Toggle

> **Spec ID:** `HARDEN-3`  
> **Status:** Ready for Devin.ai *(run on current `main` after `HARDEN-2`)*  
> **Target Branch:** `feat/harden-3-planner-warnings-and-llm-throughput`  
> **Recommended Devin Model:** Lite *(tiny, tightly scoped backend/config PR; zero DB migrations; zero frontend edits; ~15 min scope)*  
> **Prerequisites:** `HARDEN-1` (`a608835`) and `HARDEN-2` (`48c6622`) merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/specs/harden-1-backend-planner-and-llm-hardening.md`

---

## 1. Objective

Resolve three sharp operational & UX friction points observed immediately after deploying `HARDEN-1` & `HARDEN-2`, with **zero database migrations** and **zero frontend changes**:

1. **Remove Internal Auto-Repair Messages From User-Facing Planner Warnings:**
   - Stop surfacing raw internal repair strings (`"Rejected an invalid, duplicate, or recently shown meal choice from the planner"`, `"Rejected a recently shown new meal choice from the planner"`, `"Kept a recently shown new meal because no fresh alternative was available"`) inside `plan.generation_summary.warnings` (which renders in an amber banner above the Pre-Prep strip on This Week).
   - Log those internal planner repair events via `logger.info(...)` instead, and keep only **actionable, deduplicated** user warnings in `generation_summary.warnings` (allergen skip, unowned appliance, over time budget, not enough safe meals).
2. **Unlock Multi-Slot Local LLM Concurrency (`LLM_ENRICHMENT_CONCURRENCY`):**
   - Replace the hard-coded `asyncio.Semaphore(1)` in `backend/app/adapters/llm/coordinator.py` with a configurable setting `LLM_ENRICHMENT_CONCURRENCY` (default `1`, range `1..8`).
   - Setting `LLM_ENRICHMENT_CONCURRENCY=2` on a 2-slot `llama.cpp` server lets 2 newly generated dinner cards enrich concurrently (cutting full-card enrichment wall-clock roughly in half) while preserving interactive planner priority gating (`wait_for_interactive_idle`) and orphan-candidate cancellation!
3. **Add Opt-In `LLM_DISABLE_THINKING` Flag for Local Thinking Models (Qwen 3 / 3.6):**
   - Add `LLM_DISABLE_THINKING: bool = False` to `Settings` and `OpenAILLMAdapter`.
   - When `True`, pass `extra_body={"chat_template_kwargs": {"enable_thinking": False}}` on `complete_json()` requests (supported natively by `llama.cpp` server and vLLM) so local reasoning models skip hundreds of hidden `<think>` tokens and emit structured JSON directly.
   - Forward both new env vars in `infra/docker-compose.synology.yml` and document them in `.env.example`.

### Explicit Non-Goals (Out of Scope for HARDEN-3)
- **Zero Alembic migrations.**
- **Zero frontend UI or E2E test changes** (API schema is unchanged; `generation_summary.warnings` keeps the exact same `list[str]` shape).
- Do **NOT** refactor Stage 4 variety/fallback selection logic in `backend/app/planner/engine.py` — ONLY move the 3 internal repair warning strings from `warnings.append(...)` to `logger.info(...)` and deduplicate remaining user warnings!

---

## 2. Backend & Infra Specification

### 2.1 Move Internal Repair Diagnostics Out of `generation_summary.warnings` (`backend/app/planner/engine.py`)
- In `_resolve_weekly_choices()` (`backend/app/planner/engine.py`):
  - Replace these three `warnings.append(...)` calls with `logger.info(...)` (logging `household_id`, `day`, and reason without leaking sensitive data):
    1. `"Rejected an invalid, duplicate, or recently shown meal choice from the planner"`
    2. `"Rejected a recently shown new meal choice from the planner"`
    3. `"Kept a recently shown new meal because no fresh alternative was available"`
  - **Keep** all actionable user-facing warnings intact:
    - `"Skipped AI suggestion '...' because it conflicts with household allergies (...)"`
    - `"Not enough safe meals were available to fill every dinner night"`
    - `"{Day} dinner '...' requires unowned specialized appliance: ..."`
    - `"{Day} dinner '...' needs about ... active minutes, over the ...-minute budget."`
  - Deduplicate `warnings` preserving insertion order (`warnings = list(dict.fromkeys(warnings))`) before returning from `_resolve_weekly_choices()`.
- Update `backend/tests/test_planner.py` (around line 893 where `"no fresh alternative"` was asserted in `warnings`) so it verifies `warnings` stays clean for end users while the fallback meal is still selected (and optionally checks `caplog` for the `logger.info` diagnostic).

### 2.2 Configurable Background Enrichment Concurrency (`config.py`, `coordinator.py`, `main.py`)
- **`backend/app/core/config.py`:**
  - Add `llm_enrichment_concurrency: int = Field(default=1, ge=1, le=8)`.
  - Add `llm_disable_thinking: bool = False`.
- **`backend/app/adapters/llm/coordinator.py`:**
  - Accept `max_concurrency: int | None = None` in `LLMCoordinator.__init__` and `reset(max_concurrency: int | None = None)`.
  - Resolve the semaphore lazily (or via `configure_llm_coordinator(max_concurrency)` called during FastAPI startup / when first needed from `get_settings().llm_enrichment_concurrency`, clamped to `max(1, min(8, value))`) so test overrides and `.env` changes take effect cleanly without stale import-time state.
  - Keep all existing behavior unchanged: interactive priority (`interactive_llm_priority` / `wait_for_interactive_idle`), queued task cancellation for the household on Regenerate/Reroll, duplicate deduplication, and clean lifespan shutdown.

### 2.3 Opt-In `LLM_DISABLE_THINKING` on Structured JSON Calls (`openai_adapter.py`, `deps.py`, `stress_test_llm.py`)
- **`backend/app/adapters/llm/openai_adapter.py`:**
  - Add `disable_thinking: bool = False` parameter to `OpenAILLMAdapter.__init__` (stored as `self._disable_thinking = disable_thinking`).
  - In `_create_completion(...)`: when `self._disable_thinking` is `True` and `json_mode` is `True` (i.e. `response_format is not NOT_GIVEN`), include `extra_body={"chat_template_kwargs": {"enable_thinking": False}}` in the `self._client.chat.completions.create(...)` kwargs!
  - When `self._disable_thinking` is `False` (the default), do **NOT** send `extra_body` at all (preserving 100% compatibility with strict OpenAI/Anthropic/Groq/third-party endpoints).
- **`backend/app/core/deps.py` (`get_llm_provider`):**
  - Pass `disable_thinking=settings.llm_disable_thinking` to `OpenAILLMAdapter(...)`.
- **`backend/scripts/stress_test_llm.py`:**
  - Add optional `--disable-thinking` CLI flag (defaulting to env var `LLM_DISABLE_THINKING` truthy check) passed into `OpenAILLMAdapter(..., disable_thinking=...)` so the owner can benchmark thinking ON vs OFF with one flag!

### 2.4 Environment Template & Synology Compose Forwarding
- **`.env.example`:** Add commented defaults under `# --- LLM`:
  ```dotenv
  # Number of background meal enrichments allowed to run concurrently (match llama.cpp --parallel).
  # LLM_ENRICHMENT_CONCURRENCY=1
  # Set true for local Qwen 3/3.6 thinking models on llama.cpp/vLLM to skip hidden thinking tokens on JSON calls.
  # LLM_DISABLE_THINKING=false
  ```
- **`infra/docker-compose.synology.yml`:** Forward both variables in `suppergrid-api.environment`:
  ```yaml
  LLM_ENRICHMENT_CONCURRENCY: ${LLM_ENRICHMENT_CONCURRENCY:-1}
  LLM_DISABLE_THINKING: ${LLM_DISABLE_THINKING:-false}
  ```

---

## 3. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend Unit Tests (`pytest -q`)
1. **Clean User Warnings:**
   - When the planner rejects an invalid/duplicate/recently-shown choice and auto-repairs it with a fallback meal, `plan["generation_summary"]["warnings"]` contains **zero** `"Rejected an invalid..."`, `"Rejected a recently shown..."`, or `"Kept a recently shown..."` messages (and the diagnostic is logged at `INFO`).
   - Actionable warnings (household allergen skip, unowned appliance, over time budget, not enough safe meals) still appear in `generation_summary.warnings` and are deduplicated.
2. **Configurable Concurrency:**
   - With `max_concurrency=2`, two background enrichment slots can execute concurrently while `interactive_count == 0`, and both still pause behind `interactive_llm_priority(...)`.
   - Default `llm_enrichment_concurrency == 1` preserves single-slot serialization.
3. **`LLM_DISABLE_THINKING` Toggle:**
   - `OpenAILLMAdapter(..., disable_thinking=True).complete_json(...)` passes `extra_body={"chat_template_kwargs": {"enable_thinking": False}}` to the OpenAI client.
   - `OpenAILLMAdapter(..., disable_thinking=False).complete_json(...)` omits `extra_body`.
   - `complete_text(...)` omits `extra_body` regardless (or only applies on JSON calls).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` *(confirm zero regressions)*.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Offline Playwright E2E (`scripts/run_e2e.sh`): confirm all 31/31 tests stay green.
