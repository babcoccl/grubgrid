# SupperGrid — Devin.ai Execution Playbook & Prompt Template

> **Status:** Approved Baseline v2 (Added GPU Outpost Live-LLM Verification Policy)  
> **Repository:** `babcoccl/grubgrid`  
> **Last Updated:** 2026-12-11

---

## 1. Workflow Overview

Every implementation increment in SupperGrid follows a repeatable, human-gated loop:

1. **Spec Authoring:** Draft a focused, PR-sized specification in `docs/specs/<increment>.md` and commit it to `main` (or the planning branch).
2. **Launch Devin Session:** Select repository `babcoccl/grubgrid`, choose the recommended model tier (default: **Lite**; escalate to **Higher** only where marked), and paste the **Templated Devin Prompt** below with the bracketed fields filled in.
3. **Autonomous Build & Self-Review:** Devin creates a feature branch, implements strictly within spec, runs all quality gates, performs a thorough diff self-review, and opens a Pull Request targeting `main`—**without merging**.
4. **Human Approval & Merge:** The repository owner reviews the PR diff, CI output, and live behavior, then merges into `main` once satisfied.

---

## 2. Skills & Model Tier Matrix

| Skill | When to Enable | Purpose |
|---|---|---|
| `caveman` | Default (most Lite sessions) | Concise, low-token-overhead reasoning and communication |
| `caveman-compress` | Default for large diffs / multi-file sessions | Compresses verbose context/logs to stay sharp inside Lite context |
| `rtk` | Default whenever running tests, linters, or CLI commands | Reduces noisy terminal output and keeps command feedback crisp |
| `ponytail` | Multi-step implementation & cleanup/review passes | Keeps execution disciplined and tidy through final PR polish |

### Recommended Model Tier by Phase / Increment

| Increment | Recommended Model | Rationale |
|---|---|---|
| **Phase 0** — Foundation, Docker, Auth, CI, OpenAPI Codegen | **Higher** *(or Lite with close review)* | Establishes core scaffolding, security/auth, Alembic, and CI contracts everything else builds on |
| **Phase 1A** — Onboarding, Stores & Staples CRUD | **Lite** | Clean vertical CRUD, migrations, and React UI |
| **Phase 1B** — Meal Corpus & Background Auto-Enrichment | **Lite** | Standard CRUD + `recipe-scrapers` + scoped `LLMProvider` adapter call |
| **Phase 1C** — Weekly Flyers (`FlyerProvider` + Manual Fallback) | **Lite** *(escalate if Flipp parser proves tricky)* | Clean adapter + caching table + fallback UI |
| **Phase 1D** — Staged AI Weekly Planner & Reroll | **Higher** | Core prompt engineering, Pydantic JSON repair, search orchestration, and variety/cooldown logic |
| **Phase 1E** — Shopping List Aggregation, Hannaford Links & Feedback | **Lite** | Deterministic aggregation, store grouping, mobile check-off UI, 1-tap feedback |
| **Phase 1F** — MVP Functional Polish (Photos, `403` Fallbacks, Blogs) | **Higher** | Crosses LLM prompt tuning, HTTP/2 recipe fetching, Flipp images, SearXNG blog queries & Alembic data migration |
| **UX-1** — Warm Kitchen Design System, Shell, Settings Admin & 5-Step Onboarding | **Lite** | Pure frontend design tokens, reusable SVG emblems/badges, admin-to-Settings cleanup & 5-step onboarding on existing APIs |
| **UX-2** — Decluttered "This Week" Dinner Cards & Read-First Recipe Cards | **Higher** | Core UX centerpiece: split Reroll menu, progressive-disclosure `Edit Night`, staged shimmer loading & Read-First `/meals/:mealId` with Phase 1F fallbacks |
| **UX-3** — Staples Inline Edit & Grouping, Visual Deals Gallery & Shopping Polish | **Lite** | Focused frontend polish reusing UX-1 primitives across `/staples`, `/deals`, and `/shopping` |
| **Phase 2A** (`PHASE-2A`) — Chrome/Edge Companion Extension (Hannaford Helper + Recipe Clipper) & `sgc_` Tokens | **Higher** | MV3 Chromium extension architecture, secure Bearer companion auth, JSON-LD extraction, and CI wiring |
| **Phase 2B** (`PHASE-2B`) — Deterministic Allergen & Hidden-Ingredient Safety Engine | **Higher** | Safety-critical rule engine, taxonomy normalization, allergen-scoped negations, and exhaustive edge-case tests |
| **Phase 2C** (`PHASE-2C`) — Taste Profile & Weekly Deal Insights Dashboard | **Lite** | Clean tenant-scoped SQL aggregations + Warm Kitchen summary cards (zero DB migrations) |

### Mandatory GPU Outpost Live-LLM Verification Policy
Offline `StubLLMProvider` fixtures verify plumbing and schema contracts, **not** how our real local model (`Qwen3.6-27B`, `LLM_DISABLE_THINKING=true`) interprets prompt edits.

- **When to attach the GPU Outpost:** **ALWAYS** attach the local GPU Outpost to any Devin session that modifies:
  - LLM system/user prompts (`backend/app/planner/engine.py`, `backend/app/meals/enrichment.py`, `backend/app/households/profile.py`, or future Vision-LLM parsers),
  - Pydantic response schemas passed to `LLMProvider.complete_json(...)`,
  - Sampling parameters or `OpenAILLMAdapter` (`backend/app/adapters/llm/`).
- **Required Outpost Verification Before Opening PR:**
  1. Run against the live local `llama.cpp` endpoint using an **isolated throwaway local Postgres DB** (NEVER touch production Synology DB or `suppergrid.com`).
  2. Match production Synology flags (`LLM_DISABLE_THINKING=true`, and `LLM_MIN_P=0.05` if enabled) via `backend/scripts/stress_test_llm.py --disable-thinking` (and `backend/scripts/variety_bench_llm.py` when planner variety/ratio behavior changes) plus targeted live checks of the exact changed prompt/schema.
  3. Confirm real model output has valid JSON on first pass, non-empty recipe steps/ingredients, zero hard-allergen violations, and expected latency—and include a **sanitized** summary of observed live outputs/metrics in the PR description.
  4. **Never compromise CI determinism or sanitization:** `pytest` and Playwright CI stay 100% offline, and zero LAN IPs, GPU hostnames, credentials, or temp JSON output files may ever be committed.

---

## 3. Templated Devin.ai Task Prompt

Copy the block below into a new Devin session and replace each `<PLACEHOLDER>`.

```markdown
Repository: babcoccl/grubgrid
Spec ID: <SPEC_ID>
Model Mode: <Lite | Higher>
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `<SPEC_ID>` defined in:
- Spec: `docs/specs/<SPEC_FILENAME>.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/<SPEC_FILENAME>.md` (authoritative scope and acceptance criteria)
3. Relevant architecture sections in `docs/02-architecture-and-data-model.md` and referenced ADRs in `docs/adr/`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch and create a new feature branch named:
   `feat/<BRANCH_SLUG>`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/<SPEC_FILENAME>.md`. Do not refactor unrelated files or add unrequested features.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—regenerate OpenAPI TypeScript types if any API contract changed.
5. Ensure all unit and integration tests run fully offline using stub/fixture adapters (no live LLM, SearXNG, or grocery site calls in tests).
6. *(When modifying LLM prompts, LLM response schemas, or `OpenAILLMAdapter`)* Attach the GPU Outpost and run live verification (`backend/scripts/stress_test_llm.py --disable-thinking` and/or targeted live smoke tests against an isolated throwaway DB — NEVER production!) confirming real model output quality, non-empty steps/ingredients, and zero allergen regressions; report sanitized metrics in the PR description without committing any host/IP/temp files.
7. Run every applicable check listed in `AGENTS.md` (backend: `ruff`, `mypy`, `pytest`, Alembic migration check; frontend: `gen:api-types`, `lint`, `typecheck`, `test`, `build`) and fix all failures.

## Mandatory Self-Review Before Opening PR
Before creating the Pull Request, inspect your complete diff (`git diff main...HEAD`) and explicitly verify:
- [ ] Every acceptance criterion in `docs/specs/<SPEC_FILENAME>.md` is satisfied and tested.
- [ ] Every new/modified database query enforces `household_id` tenant scoping.
- [ ] All external integrations go through adapter interfaces in `backend/app/adapters/`.
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.
- [ ] Code is clean, minimal, typed, and well-structured with no dead code or unintended edits.

## Pull Request Output
1. Push branch `feat/<BRANCH_SLUG>` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. In the PR description, include:
   - Summary of changes mapped to the spec's acceptance criteria
   - Commands run and pass/fail results for all quality gates
   - Notes from your self-review (any edge cases, assumptions, or follow-up items)
   - Any suggested ADR updates if an architectural trade-off emerged
```

---

## 4. Human PR Review Checklist (Before Merging to `main`)

- [ ] Scope matches `docs/specs/<SPEC_FILENAME>.md` (no surprise edits).
- [ ] Alembic migration is clean, backward-safe, and does not break existing tables.
- [ ] `household_id` isolation is enforced on every endpoint and query.
- [ ] All CI checks pass (`ruff`, `mypy`, `pytest`, `tsc`, `vitest`, `vite build`).
- [ ] *(If PR changes LLM prompts, schemas, or sampling)* Sanitized live GPU Outpost verification results are included in the PR description.
- [ ] Frontend UX remains low-friction and clean on both mobile and desktop widths.
- [ ] Any architectural or schema deviations are documented back into `docs/` or a new ADR.
