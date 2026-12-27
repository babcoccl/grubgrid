# Core Hardening Fix Sprint (`HARDEN-1` & `HARDEN-2`) — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** Merge **`QA-1`** (`test/qa-1-playwright-settings-matrix-e2e`) first, then **`QA-2`** (`test/qa-2-outpost-live-llm-audit`) into `main`.  
> **Execution Order:** Run **`HARDEN-1`** first (on GPU Outpost), merge it to `main`, then run **`HARDEN-2`** (standard workspace, unlocks all 4 `QA-1` `test.fixme` Playwright E2E tests to **31/31 green**!).

| Order | Spec ID | Spec File | Branch | Model Mode | Outpost Required? |
|---|---|---|---|---|---|
| **1** | `HARDEN-1` | `docs/specs/harden-1-backend-planner-and-llm-hardening.md` | `feat/harden-1-backend-planner-and-llm-hardening` | **Higher** | **Yes — attach GPU Outpost!** *(re-run `stress_test_llm.py` to confirm latency/quality improvements)* |
| **2** | `HARDEN-2` | `docs/specs/harden-2-frontend-mobile-a11y-and-ux-hardening.md` | `feat/harden-2-frontend-mobile-a11y-and-ux-hardening` | **Lite** | No *(100% offline Vitest + Playwright E2E)* |
| **3** | `HARDEN-3` | `docs/specs/harden-3-planner-warnings-and-llm-throughput.md` | `feat/harden-3-planner-warnings-and-llm-throughput` | **Lite** | No *(100% offline pytest + E2E; tiny backend/config polish)* |
| **4** | `HARDEN-4` | `docs/specs/harden-4-planner-fallback-references-and-compact-cards.md` | `feat/harden-4-planner-fallback-and-compact-cards` | **Lite** | No *(100% offline pytest + vitest + E2E; zero migrations)* |
| **5** | `HARDEN-5` | `docs/specs/harden-5-enrichment-steps-guard-and-fallback.md` | `fix/harden-5-enrichment-steps-regression` | **Lite** | **Yes — attach GPU Outpost!** *(live `Qwen3.6-27B` enrichment check with `LLM_DISABLE_THINKING=true`)* |
| **6** | `HARDEN-6` | `docs/specs/harden-6-within-week-similarity-and-ui-polish.md` | `fix/harden-6-weekly-similarity-and-ui-polish` | **Lite** | No *(deterministic Stage 4 logic + 2 small UI fixes; 100% offline)* |
| **7** | `HARDEN-7` | `docs/specs/harden-7-skip-night-shopping-quantities-and-dedup.md` | `fix/harden-7-skip-night-shopping-dedup-and-quantities` | **Devin SWE 2.1+** | **Yes — attach GPU Outpost!** *(live `Qwen3.6-27B` enrichment verification with `LLM_DISABLE_THINKING=true`)* |

---

## Prompt 1 — Launch `HARDEN-1` on Your GPU Outpost (Run After `QA-1` & `QA-2` Are Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-1
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-1` defined in:
- Spec: `docs/specs/harden-1-backend-planner-and-llm-hardening.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/specs/harden-1-backend-planner-and-llm-hardening.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-1-ui-settings-matrix-report.md` (Finding #1) and `docs/qa/qa-2-outpost-llm-and-smoke-report.md` (Findings F-1 through F-7, F-9, F-11, F-14)

## GPU Outpost & Delivery Rules
1. Start from the latest `main` branch (AFTER `QA-1` and `QA-2` are merged!) and create a new branch named:
   `feat/harden-1-backend-planner-and-llm-hardening`
2. NEVER commit directly to `main`.
3. **Zero Alembic migrations** — stay at Alembic `0018` (`enrichment_notice` is stored in existing `meals.tags` JSONB and projected on response schemas).
4. Keep `pytest` and CI Playwright `e2e` 100% offline with stub/fixture adapters.
5. Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types` in `frontend/` so `enrichment_notice` is synced cleanly.
6. Use the attached GPU Outpost (`LLM_BASE_URL` / `LLM_MODEL` against an isolated local throwaway DB — NEVER touch production!) to re-run `backend/scripts/stress_test_llm.py --scenarios A,B,C,D,E,F` and verify live improvements in latency, 3-week variety, Emma dairy swap notes, `<30m` pre-prep suppression, step newlines, and lowercase allergen flags.
7. **STRICT SANITIZATION:** NEVER include personal LAN IPs, GPU hostnames, credentials, or production URLs in any committed file or PR description!

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query includes `household_id` scoping from `AuthContext` (including `update_slot` safety lookup and orphaned-candidate check in `enrich_meal_task`).
- [ ] Zero Alembic migrations added; zero edits to `frontend/src/` UI components or `frontend/e2e/` (only generated API types in `frontend/src/api/`).
- [ ] All backend (`ruff`, `mypy`, `pytest`), frontend (`gen:api-types`, `lint`, `typecheck`, `test`, `build`), extension, and offline `scripts/run_e2e.sh` quality gates pass cleanly.
- [ ] Zero personal LAN IPs, hostnames, credentials, or temp JSON output files committed.

## Pull Request Output
1. Push branch `feat/harden-1-backend-planner-and-llm-hardening` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of fixes mapped to QA finding IDs, sanitized Outpost before-vs-after `stress_test_llm.py` metrics, and all quality gate results.
```

---

## Prompt 2 — Launch `HARDEN-2` (Run After `HARDEN-1` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-2
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-2` defined in:
- Spec: `docs/specs/harden-2-frontend-mobile-a11y-and-ux-hardening.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/harden-2-frontend-mobile-a11y-and-ux-hardening.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-1-ui-settings-matrix-report.md` (Findings #1–#4) and `docs/qa/qa-2-outpost-llm-and-smoke-report.md` (Smoke #1, F-8, F-9, F-10, F-12, F-13)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `HARDEN-1` is merged!) and create a new branch named:
   `feat/harden-2-frontend-mobile-a11y-and-ux-hardening`
2. NEVER commit directly to `main`.
3. **Frontend & E2E only:** Zero backend edits and zero Alembic migrations.
4. Flip ALL 4 `test.fixme` tests in `frontend/e2e/` (`QA-1 Findings #1–#4`) back to active `test(` assertions, update `01-onboarding-and-auth.spec.ts` for immediate `/onboarding` redirect after new-household registration, and verify all **31/31** Playwright E2E tests pass twice back-to-back with zero skipped/fixme/flaky tests!
5. Run all quality gates in `AGENTS.md` (`backend`, `frontend`, `extension`, and `scripts/run_e2e.sh`) cleanly.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] `Pick a saved meal…` hides `blocked_allergen` meals; new registrations redirect directly to `/onboarding`; Settings chips expose `aria-pressed`; `enrichment_notice` and `"Writing full recipe…"` display cleanly; mobile `390px` has zero horizontal scroll across all 7 signed-in pages; mobile tap targets and narrow-desktop lunch editor layout are fixed.
- [ ] Zero `test.fixme` markers remain in `frontend/e2e/`, and `scripts/run_e2e.sh` passes 31/31 cleanly (including Desktop + Mobile).
- [ ] Zero backend changes, secrets, personal data, or Playwright report artifacts committed.

## Pull Request Output
1. Push branch `feat/harden-2-frontend-mobile-a11y-and-ux-hardening` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of UI/mobile/a11y fixes mapped to QA finding IDs, Playwright E2E pass summary (31/31 active), and all quality gate results.
```

---

## Prompt 3 — Launch `HARDEN-3` (Run After `HARDEN-2` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-3
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-3` defined in:
- Spec: `docs/specs/harden-3-planner-warnings-and-llm-throughput.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/harden-3-planner-warnings-and-llm-throughput.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `HARDEN-2` is merged!) and create a new branch named:
   `feat/harden-3-planner-warnings-and-llm-throughput`
2. NEVER commit directly to `main`.
3. **Keep scope strictly tight:** Zero Alembic migrations, zero frontend UI changes, and do NOT refactor Stage 4 variety/fallback selection logic in `backend/app/planner/engine.py` — ONLY move the 3 internal repair warning strings to `logger.info(...)`, deduplicate remaining user warnings, add `LLM_ENRICHMENT_CONCURRENCY` (default `1`, range `1..8`), and add opt-in `LLM_DISABLE_THINKING` (default `false`) wired through `Settings`, `LLMCoordinator`, `OpenAILLMAdapter`, `deps.py`, `stress_test_llm.py`, `.env.example`, and `infra/docker-compose.synology.yml`.
4. Run all quality gates in `AGENTS.md` (`backend`, `frontend`, `extension`, and offline `scripts/run_e2e.sh`) cleanly.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Internal auto-repair messages (`"Rejected an invalid..."`, `"Rejected a recently shown..."`, `"Kept a recently shown..."`) are logged via `logger.info` and never placed in `generation_summary.warnings`; actionable user warnings remain and are deduplicated.
- [ ] `LLM_ENRICHMENT_CONCURRENCY` defaults to `1` and supports `1..8` cleanly in `LLMCoordinator` while preserving interactive planner priority gating.
- [ ] `LLM_DISABLE_THINKING` defaults to `False` (omitting `extra_body` when false, passing `extra_body={"chat_template_kwargs": {"enable_thinking": False}}` on JSON calls when true).
- [ ] Both variables are forwarded in `infra/docker-compose.synology.yml` and documented in `.env.example`.
- [ ] Zero migrations, zero frontend UI changes, zero secrets or personal IPs committed, and all CI gates pass (including 31/31 E2E).

## Pull Request Output
1. Push branch `feat/harden-3-planner-warnings-and-llm-throughput` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: concise summary of the 3 changes and all quality gate results.
```

---

## Prompt 4 — Launch `HARDEN-4` (Run After `PHASE-4B2` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-4
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-4` defined in:
- Spec: `docs/specs/harden-4-planner-fallback-references-and-compact-cards.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/specs/harden-4-planner-fallback-references-and-compact-cards.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-4B2` is merged, at Alembic `0019`) and create a new branch named:
   `feat/harden-4-planner-fallback-and-compact-cards`
2. NEVER commit or push directly to `main`.
3. **Zero Alembic migrations** (stay at Alembic `0019`) and **zero breaking OpenAPI schema changes**.
4. Implement ALL three areas defined in the spec:
   - **Stage 4 Planner Fallback & Warning Copy (`backend/app/planner/engine.py`):** Remove the `existing_choice_rejected or new_choice_rejected` gate on `_scraped_new_meal(...)`, add relaxed-avoid scraped web fallback + safe `discovery.results` fallback before skipping a dinner night, and only mention `"safe"` in the fallback warning when hard household/blocking allergies are configured.
   - **Resilient References, 1-Click Photo Chaining & Favorite Auto-Backfill (`backend/app/meals/references.py`, `images.py`, `enrichment.py`, `router.py`, `planner/router.py`):** Raise SearXNG reference search timeout `4s` → `8s` with per-event-loop bounded concurrency (`Semaphore(2)`) and 1 retry on transient `TimeoutError`; use `per_page_timeout=3.5` and `max(image_download_timeout_seconds, 12.0)` total budget during enrichment; auto-fetch a linked photo inside `POST /{meal_id}/find-references` when `image_storage_key is None`; commit newly discovered `reference_recipes` before raising `404` on `POST /{meal_id}/refresh-image`; and auto-schedule background `schedule_media_backfill(...)` for placed `"active"` favorites missing `reference_recipes` or linked photos on `generate` and `reroll` (strictly `household_id`-scoped, never overwriting `"upload"` photos!).
   - **Compact Thumbs Up / Thumbs Down Weekly Cards (`frontend/src/components/FeedbackBar.tsx`, `WeeklyPlanSection.tsx`):** Add `variant?: 'full' | 'compact'` (default `'full'` on `MealDetailPage.tsx`). On weekly cards (`variant="compact"`), remove all individual household member names and per-person reaction rows completely (disabling the `household-people` query in compact mode) and render a single compact row inside `aria-label="Meal feedback"` with Lucide `ThumbsUp` (`rating: 'loved'`), `ThumbsDown` (`rating: 'skip_for_now'`), quiet `Add note` toggle, and post-thumbs-down inline `Block forever` (`rating: 'never_again'`). Update `shopping_and_feedback.test.tsx` and `ux4a.test.tsx` accordingly.
5. Keep all tests 100% offline and run EVERY quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh` — confirming all 31/31 Playwright E2E tests pass cleanly!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query and background media backfill strictly filters by `household_id` from `AuthContext`, and user `"upload"` photos are never overwritten.
- [ ] Stage 4 fills dropped/omitted days from scraped/discovered web recipes (still enforcing hard allergens!), and non-allergy households never see `"Not enough safe meals..."`.
- [ ] Weekly dinner cards (`WeeklyPlanSection.tsx`) show ONLY compact `Thumbs up` / `Thumbs down` icons (+ optional `Add note` / post-thumbs-down `Block forever`) with zero individual person rows, while `MealDetailPage.tsx` preserves full feedback controls.
- [ ] Zero Alembic migrations, zero secrets or personal IPs, and all backend (`ruff`, `mypy`, `pytest`), frontend (`lint`, `typecheck`, `test`, `build`), extension, and offline Playwright E2E (`scripts/run_e2e.sh`, 31/31) checks pass cleanly.

## Pull Request Output
1. Push branch `feat/harden-4-planner-fallback-and-compact-cards` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of fixes across planner fallback, reference/favorite auto-backfill, and compact card feedback, plus all quality gate results.
```

---

## Prompt 5 — Launch `HARDEN-5` (Regression Fix: Guaranteed Recipe Steps & Clean Fallback UI)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-5
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-5` defined in:
- Spec: `docs/specs/harden-5-enrichment-steps-guard-and-fallback.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/specs/harden-5-enrichment-steps-guard-and-fallback.md` (authoritative root cause, schema/prompt fixes, and UI fallback spec)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `PLANNER-2` is merged, at Alembic `0022`) and create a new branch named:
   `fix/harden-5-enrichment-steps-regression`
2. NEVER commit or push directly to `main`.
3. **Zero Alembic migrations** and **zero OpenAPI schema changes**.
4. Implement all three fixes strictly as specified:
   - **Structural Enforcement on `MealEnrichmentResult` (`backend/app/meals/enrichment.py`):** Remove `default_factory=list` from `components` and `ingredients` and enforce `min_length=1` so both appear in JSON Schema `"required"`; add `@model_validator(mode="after")` requiring at least one `role == "main"` component and non-empty `instructions` (`>= 15` chars) on every `role == "main"` / `prep_style == "from_scratch"` component. Update `default_meal_enrichment_fixture()` in `backend/app/core/deps.py` (and any affected test fixtures) so fixtures include real numbered instructions.
   - **Fix `complete_dinner_instruction` Ambiguity (`backend/app/meals/enrichment.py`):** Remove `"keep it as-is"` wording and explicitly instruct the LLM to ALWAYS output full ingredients and numbered cooking steps in `components` even for all-in-one meals, only adding extra `role='side'` components when a main dish lacks a vegetable or starch.
   - **Clean `MealDetailPage.tsx` Fallback:** Never leak raw `"AI-planned meal brief:"` text under `"Kitchen Notes"`; when `components.length === 0` and `raw_input` is an internal brief, show a plain-English message with a 1-click `Write full recipe` button wired to `enrich.mutate()` (while keeping `Kitchen Notes` for real user-written notes).
5. **Live GPU Outpost Verification (Required):** With the GPU Outpost attached (`LLM_BASE_URL` / `LLM_MODEL`, `LLM_DISABLE_THINKING=true`, isolated throwaway local DB — NEVER production!), run `backend/scripts/stress_test_llm.py --disable-thinking --scenarios A,B` and a targeted live enrichment check on all-in-one briefs (*Sheet Pan Honey Garlic Salmon* with carrots & broccoli; *One-Pot Creamy Tuscan Chicken* with sun-dried tomatoes & spinach) plus a standalone main (*Garlic Herb Pork Chops*) to confirm real `Qwen3.6-27B` emits full numbered cooking steps, ingredients, kid forks, and sides on standalone mains. **STRICT SANITIZATION:** Never commit LAN IPs, GPU hostnames, credentials, or temp output files!
6. Keep all automated tests (`pytest`, `vitest`, `scripts/run_e2e.sh`) 100% offline and pass EVERY quality gate in `AGENTS.md` (including 31/31 Playwright E2E green!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] `MealEnrichmentResult.model_json_schema()["required"]` includes both `"components"` and `"ingredients"`; empty components or blank main-component instructions raise `ValidationError`.
- [ ] `"keep it as-is"` is removed from `_enrichment_user_prompt()`.
- [ ] `MealDetailPage.tsx` never renders `"AI-planned meal brief:"` under `"Kitchen Notes"` and offers a working `Write full recipe` button when steps are missing.
- [ ] Live GPU Outpost verification passed on real `Qwen3.6-27B` (`LLM_DISABLE_THINKING=true`) for all-in-one briefs and standalone mains, with sanitized metrics/excerpts in the PR description.
- [ ] Zero Alembic migrations, zero secrets, personal LAN IPs, or hostnames, and all backend (`ruff`, `mypy`, `pytest`), frontend (`lint`, `typecheck`, `test`, `build`), extension, and 31/31 Playwright E2E checks pass cleanly.

## Pull Request Output
1. Push branch `fix/harden-5-enrichment-steps-regression` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: root-cause summary, schema/prompt/UI changes, and all quality gate + E2E results.
```

---

## Prompt 6 — Launch `HARDEN-6` (Within-Week Similarity Guard, Consecutive-Protein De-Clustering & UI Polish)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-6
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-6` defined in:
- Spec: `docs/specs/harden-6-within-week-similarity-and-ui-polish.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/specs/harden-6-within-week-similarity-and-ui-polish.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `HARDEN-5` is merged, at Alembic `0022`) and create a new branch named:
   `fix/harden-6-weekly-similarity-and-ui-polish`
2. NEVER commit or push directly to `main`.
3. **Zero Alembic migrations, zero OpenAPI schema changes, and zero LLM prompt/schema changes.**
4. Implement all three fixes strictly as specified:
   - **Deterministic Within-Week Similarity & Consecutive-Protein Guard (`backend/app/planner/engine.py`):** Add `_meal_similarity_signature()` (`protein`, `archetype`, `core_tokens`) and `_is_too_similar_in_week()` rejecting same `(protein, archetype)` pairs (e.g., two pork taco dishes), repeated distinct archetypes (`tacos`, `curry`, `stir_fry`, `pizza_flatbread`, `burgers_sandwiches`), and high core-token Jaccard overlap (`>= 2` shared core tokens & Jaccard `>= 0.5`) during `_resolve_weekly_choices()` (relaxing only as a last resort if zero distinct safe meals remain, never surfacing internal repair noise in user `warnings`). Add schedule-safe `_decluster_consecutive_proteins()` swapping day slots (respecting `max_active_minutes` budgets) so identical main proteins never sit on sequential nights, emitting day-specific warnings after final day assignment.
   - **Remove `"Candidate"` Status Pill (`frontend/src/pages/MealDetailPage.tsx`):** Hide the status pill completely when `meal.status === 'candidate'` (keeping `Save to Favorites`), and display `'Favorite'` / `'Blocked'` / `'Archived'` for other statuses.
   - **Clear Step 2 Meal List During Step 1 (`frontend/src/components/WeekGenerationProgress.tsx` & `WeeklyPlanSection.tsx`):** Gate Step 2's meal list and ready-count badge on `!planning && meals.length > 0`, pass `meals={generate.isPending ? [] : generationMeals}` from `WeeklyPlanSection.tsx`, and soften the progress subtitle to `"Getting your dinners and recipes ready."`.
5. Keep all tests 100% offline and pass EVERY quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh` 31/31 green!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Two pork taco proposals in the same week are deterministically de-duplicated when safe alternatives exist, and adjacent identical main proteins are separated across days without violating day time budgets.
- [ ] Hard-allergen enforcement and ratio-aware Stage 4 resolution remain 100% intact.
- [ ] `MealDetailPage.tsx` never displays a `"Candidate"` badge; `WeekGenerationProgress` never shows prior week's meals in Step 2 while Step 1 (`planning === true`) is running.
- [ ] Zero Alembic migrations, zero LLM prompt edits, zero secrets or personal data, and all backend (`ruff`, `mypy`, `pytest`), frontend (`lint`, `typecheck`, `test`, `build`), extension, and 31/31 Playwright E2E checks pass cleanly.

## Pull Request Output
1. Push branch `fix/harden-6-weekly-similarity-and-ui-polish` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of the 3 fixes, unit tests added, and all quality gate + E2E results.
```

---

## Prompt 7 — Launch `HARDEN-7` on Your GPU Outpost (Skip-Night Controls, Shopping Embedded-Quantity Dedup & Quantities — Devin SWE 2.1+)

```markdown
Repository: babcoccl/grubgrid
Spec ID: HARDEN-7
Model: Devin SWE 2.1+
Outpost: Attach GPU Outpost (required for live Qwen3.6-27B enrichment verification!)
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `HARDEN-7` defined in:
- Spec: `docs/specs/harden-7-skip-night-shopping-quantities-and-dedup.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/04-devin-execution-playbook.md` (Mandatory GPU Outpost Live-LLM Verification Policy)
3. `docs/specs/harden-7-skip-night-shopping-quantities-and-dedup.md` (authoritative backend + frontend + GPU Outpost verification scope)
4. `backend/app/shopping/aggregator.py`, `backend/app/meals/enrichment.py`, and `frontend/src/components/WeeklyPlanSection.tsx`

## Branch, Outpost & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `fix/harden-7-skip-night-shopping-dedup-and-quantities`
2. NEVER commit or push directly to `main`.
3. Stay strictly within `HARDEN-7` (zero DB migrations, zero API schema breaking changes).
4. Implement all three fixes cleanly:
   - **Backend Shopping Dedup & Quantities (`backend/app/shopping/aggregator.py`):** Add `extract_embedded_quantity()` (stripping/rescuing leading numbers, fractions, ranges, package sizes, leading units, and size words like `"1 large Yellow onion"` while protecting `"2% milk"`, `"80/20 ground beef"`, `"half and half"`), run it in both `grocery_merge_key()` and `aggregate_items()`, pick cleaner representative display names, unify compatible unit buckets (`None` + `count`, `oz` + `lb`, `tsp` + `tbsp`, `tbsp` + `cup`), and provide honest unquantified fallbacks (`"as needed"` for pantry/seasonings, `"for N meal(s)"` for unquantified meal groceries).
   - **Backend Enrichment Cleanup & Prompt (`backend/app/meals/enrichment.py`):** Run `extract_embedded_quantity()` inside `_normalize_enrichment_result()` AND add the two crisp rules to `_enrichment_user_prompt()` requiring clean item names in `display_name` and realistic approximate `quantity` + canonical `unit` for every grocery ingredient.
   - **Frontend Weekly Night Skip & Restore (`frontend/src/components/WeeklyPlanSection.tsx`):** Add a visible `Trash2` icon button (`Skip {Day} dinner`, `min-h-11 min-w-11`) beside `Reroll` and `▾` on planned dinner cards with a floating `Undo` snackbar restoring the exact previous meal, AND add a visible 1-tap `+ Plan dinner` button (`Plan dinner for {Day}`) on skipped (`Unplanned nights`) cards calling `onReroll(slot, 'any')`.
5. **Mandatory Live GPU Outpost Verification:** Against the attached GPU Outpost (`LLM_PROVIDER=openai`, `LLM_DISABLE_THINKING=true`, isolated throwaway local Postgres DB — NEVER touch production!), enrich 3 realistic dinners and verify: (a) full numbered cooking steps pass (zero `HARDEN-5` regression), (b) clean `display_name` with approximate quantities populated on grocery items, and (c) zero duplicate onion/garlic rows on shopping list aggregation. Keep `pytest` and Playwright E2E 100% offline!
6. Run all quality gates in `AGENTS.md`:
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero Alembic migrations added; zero missing `household_id` filters.
- [ ] `"Yellow onions"` (`qty=2, unit="count"`) + `"1 large Yellow onion"` (`qty=None`) deterministically merge into ONE row with clean display name and combined total `3`, while `"red onion"` / `"green onion"` / `"2% milk"` / `"80/20 ground beef"` remain protected.
- [ ] Live GPU Outpost verification ran on 3 dinners with `LLM_DISABLE_THINKING=true`, confirming full cooking steps + clean names + approximate quantities; sanitized summary included in PR description (zero LAN IPs, hostnames, or credentials!).
- [ ] Planned dinner cards show the `Trash2` skip button (with working Undo toast restoring the exact previous meal) and skipped cards in `Unplanned nights` show `+ Plan dinner` (`375px` & `390px` mobile zero horizontal overflow!).
- [ ] All backend, frontend, and offline Playwright E2E checks pass 100% green.

## Pull Request Output
1. Push branch `fix/harden-7-skip-night-shopping-dedup-and-quantities` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of all 3 fixes, sanitized GPU Outpost enrichment verification table, new unit/E2E tests, and quality gate results.
```
