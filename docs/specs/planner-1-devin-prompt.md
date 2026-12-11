# `PLANNER-1` — Devin.ai Launch Prompt

> **Repository:** `babcoccl/grubgrid`  
> **Spec File:** `docs/specs/planner-1-variety-engine-and-ratio-slider.md`  
> **Prerequisites:** `QA-3` (`da0ded8`) and `ONBOARD-5` merged on `main` (Alembic `0022`).  
> **Branch:** `feat/planner-1-variety-engine-and-ratio-slider`  
> **Model Mode:** Higher *(LLM sampling controls, ratio-aware Stage 4 resolver, multi-cuisine Stage 2 retrieval, shopping allergen guard, and dual-surface slider UI)*  
> **Outpost Required:** Optional *(all CI tests are 100% offline; attach GPU Outpost only if you also want a live post-fix variety smoke run)*  
> **Migration:** *None (stay at Alembic `0022`)*

```markdown
Repository: babcoccl/grubgrid
Spec ID: PLANNER-1
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PLANNER-1` defined in:
- Spec: `docs/specs/planner-1-variety-engine-and-ratio-slider.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, adapter boundaries, and required quality gates)
2. `docs/qa/qa-3-variety-and-randomness-report.md` (empirical findings and proven defaults)
3. `docs/specs/planner-1-variety-engine-and-ratio-slider.md` (authoritative scope, backend/frontend details, and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `QA-3` and `ONBOARD-5` are merged, at Alembic `0022`) and create a new branch named:
   `feat/planner-1-variety-engine-and-ratio-slider`
2. NEVER commit or push directly to `main`.
3. **Zero Alembic migrations** (stay at Alembic `0022`) and **zero breaking OpenAPI schema changes**.
4. Implement ALL four pillars strictly per the spec:
   - **De-priming, Anti-Cliché & `Arm D` Sampling:** Rename `"American Classics"` -> `"American"`; add verbatim `P1` anti-cliché rule to `_planner_system_prompt()` (do NOT add a soft final-prompt rotated palette!); wire `temperature=0.85`, `presence_penalty=0.35`, `top_p=0.92`, `WEEKLY_LINEUP_MAX_TOKENS=1400`, truncation warning on `finish_reason == "length"`, and optional `LLM_MIN_P` (`extra_body`, unset by default for cloud OpenAI compatibility, forwarded in `infra/docker-compose.synology.yml` and documented in `.env.example`).
   - **Rich Multi-Cuisine Stage 2 Retrieval & Ratio-Aware Resolver (`backend/app/planner/engine.py`):** Skip discovery at `desired_new <= 0`; run up to 4 concurrent multi-cuisine/protein/deal queries targeting up to 8 fetches inside the existing `5s`/`8s` Stage 2 ceiling when `desired_new >= 3`, shuffling candidates; use weighted probabilistic fractional rounding in `desired_new_count()`; frame Stage 3 explicitly for `0%`, mixed, and `100%` (omitting favorite IDs at `100%`); and make `_resolve_weekly_choices()` strictly ratio-aware so rejected new meals repair with new meals first (never silently falling back to saved favorites at `100%` unless hard allergies exhaust every safe new option!).
   - **Shopping-List Allergen Safety Guard (`backend/app/shopping/router.py`):** In `POST /api/v1/shopping-lists/generate`, evaluate `assess_meal_safety()` on all planned dinner and prepared breakfast meals against current household + `block_household_plan` allergies (strictly scoped to `ctx.household_id`), returning `409 Conflict` naming the blocked meal(s) if any planned meal is `blocked_allergen`.
   - **0–100% New Meal Ratio Slider (`frontend/`):** Build reusable `NewMealRatioSlider` (`0`–`100`, step `5`, live label from `0% — Favorites only` to `100% — All new discoveries`), replace the 3 preset buttons in `SettingsPage.tsx`, add it as a per-week override inside `Customize this week` in `WeeklyPlanSection.tsx`, and update `harden2.test.tsx`, `planner.test.tsx`, and `frontend/e2e/03-settings-toggles-appliances-and-schedule.spec.ts`.
5. Keep all tests 100% offline and pass EVERY quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh` 31/31 green).
6. **STRICT SANITIZATION:** Never commit personal LAN IPs, GPU hostnames, credentials, or temporary benchmark JSON files.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query (including the new shopping-list allergen check across dinners + prepared breakfasts) filters strictly by `household_id` from `AuthContext`.
- [ ] `OpenAILLMAdapter` omits `min_p` / `extra_body` when `LLM_MIN_P` is unset and `LLM_DISABLE_THINKING=false`, preserving cloud OpenAI compatibility.
- [ ] Hard-allergen enforcement stays 100% intact across `0%`, mixed, and `100%` ratio paths; `_resolve_weekly_choices()` preserves `100%` non-favorites when safe new candidates exist.
- [ ] `POST /api/v1/shopping-lists/generate` returns `409 Conflict` when a planned dinner or prepared breakfast is `blocked_allergen`, while still allowing non-blocking per-person alerts (`block_household_plan=False`).
- [ ] Zero Alembic migrations; mobile `390px` has zero horizontal overflow; all backend (`ruff`, `mypy`, `pytest`), frontend (`lint`, `typecheck`, `test`, `build`), extension, and 31/31 Playwright E2E (`scripts/run_e2e.sh`) checks pass cleanly.

## Pull Request Output
1. Push branch `feat/planner-1-variety-engine-and-ratio-slider` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of `QA-3` winners implemented, ratio-aware resolver & shopping allergen guard details, slider UI updates, and all quality gate + E2E results.
```
