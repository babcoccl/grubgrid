# Core Hardening & QA Sprint — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Strict Rule for All QA PRs:** **Report-only!** Do **NOT** edit `backend/app/`, `frontend/src/`, or `extension/`. Surface all bugs, measurements, and UX/LLM findings in `docs/qa/` so the human owner + architect can review and prescribe exact fixes.

| Order | Spec ID | Spec File | Branch | Model Mode | Outpost Required? |
|---|---|---|---|---|---|
| **1** | `QA-1` | `docs/specs/qa-1-playwright-settings-matrix-e2e.md` | `test/qa-1-playwright-settings-matrix-e2e` | **Higher** | No *(100% offline stubs + CI job)* |
| **2** | `QA-2` | `docs/specs/qa-2-outpost-live-llm-and-full-app-audit.md` | `test/qa-2-outpost-live-llm-audit` | **Higher** | **Yes — attach GPU Outpost!** *(local throwaway Postgres + live `llama.cpp`)* |
| **3** | `QA-3` | `docs/specs/qa-3-outpost-variety-and-randomness-benchmark.md` | `test/qa-3-outpost-variety-benchmark` | **Higher** | **Yes — attach GPU Outpost!** *(live `llama.cpp` multi-arm variety & ratio benchmark)* |
| **4** | `QA-4` | `docs/specs/qa-4-mobile-ux-and-usability-audit.md` | `test/qa-4-mobile-ux-audit` | **Astra 6.3** | No *(100% offline local Postgres + stub FastAPI + Playwright mobile)* |
| **5** | `QA-5` | `docs/specs/qa-5-visual-craft-and-motion-audit.md` | `test/qa-5-visual-craft-and-motion-audit` | **Astra 6.3** | No *(100% offline local Postgres + stub FastAPI + Playwright visual audit)* |
| **6** | `QA-6` | `docs/specs/qa-6-outpost-multiweek-variety-and-flavor-audit.md` | `test/qa-6-outpost-multiweek-variety-audit` | **Astra 6.3** | **Yes — attach GPU Outpost!** *(live `llama.cpp` 6-week 100%-new variety & flavor-clone audit)* |

---

## Prompt 1 — Launch `QA-1` (Run After `UX4-A` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: QA-1
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `QA-1` defined in:
- Spec: `docs/specs/qa-1-playwright-settings-matrix-e2e.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/qa-1-playwright-settings-matrix-e2e.md` (authoritative scope and acceptance criteria)

## Strict Report-Only & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX4-A` is merged!) and create a new branch named:
   `test/qa-1-playwright-settings-matrix-e2e`
2. NEVER commit directly to `main`.
3. **REPORT-ONLY:** Do **NOT** modify any application code under `backend/app/` or `frontend/src/`. If a real bug causes a test assertion to fail, mark that specific test `test.fixme('QA-1 Finding #N: ...')` and document complete repro details in `docs/qa/qa-1-ui-settings-matrix-report.md`.
4. Run exclusively against an isolated local Postgres 16 + FastAPI (`APP_ENV=test`, 100% offline stub adapters) + Vite preview stack — NEVER touch production.
5. Add the new `e2e` Playwright job to `.github/workflows/ci.yml` and ensure all CI jobs (`backend`, `frontend`, `extension`, `e2e`) pass cleanly.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files inside `backend/app/` or `frontend/src/` were modified.
- [ ] All Settings configuration matrix combinations (allergies, people, Kid Fork toggle, Breakfast/Lunch toggle, appliances, schedules, stores/deals/dedup/product memory, sticky sidebar, Light/Dark, Desktop + Mobile) are exercised and summarized in `docs/qa/qa-1-ui-settings-matrix-report.md`.
- [ ] Playwright suite asserts zero uncaught page errors, zero console errors, and zero unexpected 5xx responses, and passes in CI `.github/workflows/ci.yml`.
- [ ] No Playwright artifacts (`playwright-report/`, `test-results/`), secrets, personal data, or hardcoded IPs are committed.

## Pull Request Output
1. Push branch `test/qa-1-playwright-settings-matrix-e2e` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of Settings matrix coverage, count of findings by severity (`P0`–`P3`), and CI gate results.
```

---

## Prompt 2 — Launch `QA-2` on Your GPU Outpost (Run After `QA-1` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: QA-2
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Execute Spec ID `QA-2` defined in:
- Spec: `docs/specs/qa-2-outpost-live-llm-and-full-app-audit.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/qa-2-outpost-live-llm-and-full-app-audit.md` (authoritative scope and acceptance criteria)
3. `backend/scripts/benchmark_planner_llm.py`

## GPU Outpost Live LLM & Isolated Local Stack Rules
This session is attached to the GPU Outpost connected to the local `llama.cpp` server (`LLM_BASE_URL` / `LLM_MODEL`).
- Spin up a **100% isolated local PostgreSQL database + FastAPI (`LLM_PROVIDER=openai`) + Vite frontend** inside the Outpost — **NEVER connect to or touch the production DS920+ database or `suppergrid.com`!**
- Run `backend/scripts/stress_test_llm.py` across all 6 Scenarios (A–F) against the real `llama.cpp` server, AND perform a live Playwright full-app smoke walkthrough of every user-facing tab/flow against that local Outpost stack.
- Keep CI `pytest` and Playwright `e2e` 100% offline (`stress_test_llm.py` is an opt-in CLI under `backend/scripts/`).

## Strict Report-Only & Delivery Rules
1. Start from the latest `main` branch (AFTER `QA-1` is merged!) and create a new branch named:
   `test/qa-2-outpost-live-llm-audit`
2. NEVER commit directly to `main`.
3. **REPORT-ONLY:** Do **NOT** modify any application code under `backend/app/` or `frontend/src/`. Commit ONLY `backend/scripts/stress_test_llm.py` and the sanitized findings report `docs/qa/qa-2-outpost-llm-and-smoke-report.md`.
4. **STRICT SANITIZATION:** NEVER include personal LAN IPs, GPU hostnames, tokens, passwords, or raw private URLs in any script, report, or PR text!
5. Run all quality gates in `AGENTS.md` (`ruff`, `mypy`, offline `pytest`, `frontend`, `extension`, offline `e2e`) and confirm zero regressions.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files inside `backend/app/` or `frontend/src/` were modified.
- [ ] `docs/qa/qa-2-outpost-llm-and-smoke-report.md` includes sanitized timing tables across Scenarios A–F, real good-vs-weak LLM output excerpts, full-app smoke walkthrough results, and prioritized hardening findings (`P0`–`P3`).
- [ ] Zero personal LAN IPs, hostnames, credentials, or production URLs appear anywhere in the diff or PR description.

## Pull Request Output
1. Push branch `test/qa-2-outpost-live-llm-audit` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: sanitized LLM timing highlights, smoke-test summary, and finding counts by severity.
```

---

## Prompt 3 — Launch `QA-3` on Your GPU Outpost (Variety, Anti-Repetition & Ratio Adherence Benchmark)

```markdown
Repository: babcoccl/grubgrid
Spec ID: QA-3
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `QA-3` defined in:
- Spec: `docs/specs/qa-3-outpost-variety-and-randomness-benchmark.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/qa-3-outpost-variety-and-randomness-benchmark.md` (authoritative experiments, metrics, and report format)
3. `backend/scripts/stress_test_llm.py` and `backend/app/planner/engine.py`

## GPU Outpost Execution Rules
This session is attached to the GPU Outpost connected to the local `llama.cpp` server (`LLM_BASE_URL` / `LLM_MODEL`).
- Run ALL 5 experiments in `backend/scripts/variety_bench_llm.py` against the live local `llama.cpp` endpoint with `LLM_DISABLE_THINKING=true` (matching production Synology, plus the baseline thinking-ON comparison in Experiment 1) — **NEVER connect to or touch any production database or `suppergrid.com`!**
- Keep `pytest` and CI 100% offline (`variety_bench_llm.py` is an opt-in CLI script only).

## Strict Report-Only & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `test/qa-3-outpost-variety-benchmark`
2. NEVER commit directly to `main`.
3. **REPORT-ONLY:** Do **NOT** modify any application code under `backend/app/`, `frontend/src/`, or `extension/`. Commit ONLY `backend/scripts/variety_bench_llm.py` and the sanitized empirical report `docs/qa/qa-3-variety-and-randomness-report.md`.
4. **STRICT SANITIZATION:** NEVER include personal LAN IPs, GPU hostnames, tokens, passwords, or raw private URLs in any script, report, or PR text!
5. Run all quality gates in `AGENTS.md` (`ruff check .`, `ruff format --check .`, `mypy app`, offline `pytest -q`, frontend, extension, and offline `scripts/run_e2e.sh`) and confirm zero regressions.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/`, `frontend/src/`, or `extension/` were modified.
- [ ] All 5 experiments (Baseline reproduction, Sampling sweep, Prompt de-priming + anti-cliché + rotated style palette, Sparse vs. Rich multi-cuisine candidate pool, and Strict `0%`/`50%`/`100%` ratio adherence) ran live on the GPU Outpost and are reported with quantitative tables AND real side-by-side 5-week sample title lists in `docs/qa/qa-3-variety-and-randomness-report.md`.
- [ ] Concrete, data-backed parameter and prompt recommendations are provided for `PLANNER-1`.
- [ ] Zero personal LAN IPs, hostnames, credentials, or temp JSON output files are committed.

## Pull Request Output
1. Push branch `test/qa-3-outpost-variety-benchmark` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: headline baseline vs. winning-arm variety metrics (lead-word clustering %, 10-run uniqueness, ratio adherence, latency/validity) and top recommendations for `PLANNER-1`.
```

---

## Prompt 4 — Launch `QA-4` with Astra 6.3 (Mobile-First UX, Input Ergonomics & General Usability Audit)

```markdown
Repository: babcoccl/grubgrid
Spec ID: QA-4
Model: Astra 6.3
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Execute Spec ID `QA-4` defined in:
- Spec: `docs/specs/qa-4-mobile-ux-and-usability-audit.md`

Before starting the audit, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/qa-4-mobile-ux-and-usability-audit.md` (authoritative mobile audit dimensions, personas, viewports, and deliverable structure)
3. `docs/adr/0009-onboarding-flow-and-read-first-recipe-cards.md`, `docs/adr/0010-warm-kitchen-editorial-design-system.md`, and `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`
4. `docs/qa/qa-1-ui-settings-matrix-report.md` (prior baseline so you focus on current code and new/unsolved mobile & flow issues)

## Execution Rules (Live Isolated Mobile Audit — No Production, No Outpost)
- Spin up the **100% isolated offline local stack** matching `scripts/run_e2e.sh` (local Docker Postgres 16 `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview build of `frontend/`). NEVER touch production or make live internet calls.
- Drive the live rendered app in Playwright Chromium with mobile touch emulation (`hasTouch: true, isMobile: true`) across:
  - **`375×667` (iPhone SE, Light)** — all 10 routes + expanded drawers/pickers/editors
  - **`390×844` (iPhone 14/15, Light & Dark)** — all 10 routes + Persona A (fresh `/register` → 5-step `/onboarding` → Launch Screen) + Persona B (populated family of 5 across Couch Planning, In-Store Shopping, and Kitchen Cooking flows)
  - **`1440×900` (Desktop)** — quick spot-check for general flow/usability issues affecting all users
- Capture temporary mobile screenshots into `frontend/test-results/qa-4-mobile-audit/` (gitignored) and **visually inspect them** alongside programmatic DOM measurements (overflow, `<44px` touch targets, `<16px` mobile inputs causing iOS focus zoom, scroll depth, dinner-card height, console/network errors) AND source-code inspection.
- Specifically verify and audit the reported leading-zero controlled numeric input bug (`Dinners per week` in `SettingsPage.tsx`, `Dinners this week` in `WeeklyPlanSection.tsx`) and test clearing/retyping every other numeric/constrained input across `frontend/src/`.
- Think like a senior mobile product designer: go beyond CSS bugs to propose 5–8 high-leverage **structural usability, navigation, and workflow improvements** with clear trade-offs and a suggested multi-PR implementation plan.

## Strict Report-Only & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `test/qa-4-mobile-ux-audit`
2. NEVER commit directly to `main`.
3. **STRICTLY REPORT-ONLY:** Do **NOT** modify any file under `backend/app/`, `frontend/src/`, `extension/`, `frontend/e2e/`, or `.github/`. Commit **ONLY** `docs/qa/qa-4-mobile-ux-audit-report.md` (zero committed PNGs, traces, or temporary audit scripts).
4. **STRICT SANITIZATION:** Never include personal LAN IPs, hostnames, local machine paths, credentials, or production URLs in the report or PR text.

## Mandatory Self-Review Before Opening PR
Inspect `git status` and `git diff main...HEAD` line by line and verify:
- [ ] `git diff --name-only main...HEAD` lists **ONLY** `docs/qa/qa-4-mobile-ux-audit-report.md`.
- [ ] All 6 required sections from `docs/specs/qa-4-mobile-ux-and-usability-audit.md` are complete, with concrete DOM measurements, verified `file:line` citations, severity tags (`P0`–`P3`), effort estimates, and actionable fixes.
- [ ] Zero generic fluff—every finding and flow proposal is grounded in SupperGrid's actual rendered screens and code.
- [ ] Zero temporary files, screenshots, personal paths, LAN IPs, or production URLs exist in the diff or PR description.

## Pull Request Output
1. Push branch `test/qa-4-mobile-ux-audit` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: severity counts (`P0`–`P3`), mobile readiness scorecard (Onboarding / Couch Planning / In-Store Shopping / Kitchen Cooking), top 5 highest-impact findings, and top 3 strategic flow proposals.
```

---

## Prompt 5 — Launch `QA-5` with Astra 6.3 (Visual Craft, Motion Language & Consumer-App Polish Audit)

```markdown
Repository: babcoccl/grubgrid
Spec ID: QA-5
Model: Astra 6.3
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Execute Spec ID `QA-5` defined in:
- Spec: `docs/specs/qa-5-visual-craft-and-motion-audit.md`

Before starting the audit, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/qa-5-visual-craft-and-motion-audit.md` (authoritative 7 craft pillars, visual inspection method, and report format)
3. `docs/adr/0009-plan-first-ux-and-read-first-cards.md` and `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`
4. `frontend/src/index.css`, `frontend/index.html`, and `frontend/package.json`

## Execution Rules (Live Visual & Motion Critique — No Production, No Outpost)
- Spin up the **100% isolated offline local stack** matching `scripts/run_e2e.sh` (local Docker Postgres 16 `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview build of `frontend/`). NEVER touch production or make live internet calls.
- Seed a realistic daily-driver household (plus a fresh account for `/login`, `/register`, `/onboarding` Steps 1–5, and the welcome overlay) and capture temporary screenshots into `frontend/test-results/qa-5-visual-audit/` (gitignored — NEVER commit!) across:
  - **`390×844` Mobile (Light & Dark)** — every route + key open drawers/pickers/states
  - **`1440×900` Desktop (Light & Dark)** — editorial layout rhythm & visual hierarchy
- **Visually inspect the rendered screenshots** alongside the frontend source code, acting as a **Staff Consumer Product Designer & Motion Systems Lead** (not a bug hunter — `UX6` already resolved the functional mobile bugs).
- Focus sharply on **why screens currently feel like "data entry with text fields and buttons"** and prescribe concrete, tasteful, high-ROI upgrades across:
  1. Editorial typography pairing & hierarchy
  2. Surface depth, color rhythm & visual de-forming (replacing raw form stacks with tactile consumer UI)
  3. Cohesive motion & transition language (evaluate pure CSS / View Transitions vs. `motion` library, exact timing/easing tokens, `prefers-reduced-motion`, and 10–14 concrete signature micro-interactions + mobile bottom sheets)
  4. Screen-by-screen Before → After visual blueprints (all 9 surfaces)
  5. Appetizing unpictured-meal fallbacks, warm empty states, directional shimmers & lightweight Insights visuals
  6. Hard guardrails preserving `UX6` mobile ergonomics, WCAG AA contrast, and fast non-blocking responsiveness
  7. Phased `POLISH-1`–`POLISH-4` implementation roadmap + owner decision queue

## Strict Report-Only & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `test/qa-5-visual-craft-and-motion-audit`
2. NEVER commit directly to `main`.
3. **STRICTLY REPORT-ONLY:** Do **NOT** modify any file under `backend/app/`, `frontend/src/`, `extension/`, `package.json`, `frontend/e2e/`, or `.github/`. Commit **ONLY** `docs/qa/qa-5-visual-craft-and-motion-report.md` (zero committed PNGs, traces, or temporary audit scripts).
4. **STRICT SANITIZATION:** Never include personal emails, real names, local machine paths, LAN IPs, credentials, or production URLs in the report or PR text.

## Mandatory Self-Review Before Opening PR
Inspect `git status` and `git diff main...HEAD` line by line and verify:
- [ ] `git diff --name-only main...HEAD` lists **ONLY** `docs/qa/qa-5-visual-craft-and-motion-report.md`.
- [ ] All 7 required sections from `docs/specs/qa-5-visual-craft-and-motion-audit.md` are thorough, opinionated, grounded in real `file:line` references + live screenshot observations, and completely free of generic fluff.
- [ ] Zero temporary files, screenshots, personal data, LAN IPs, or production URLs exist in the diff or PR description.

## Pull Request Output
1. Push branch `test/qa-5-visual-craft-and-motion-audit` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: headline visual diagnosis, recommended typography + motion-stack choice (pure CSS vs. `motion`), top 5 highest-ROI visual/motion upgrades, and proposed `POLISH-1`–`POLISH-4` rollout.
```

---

## Prompt 6 — Launch `QA-6` on Your GPU Outpost with Astra 6.3 (Multi-Week 100%-New Variety, Blog Seeding & Flavor-Profile Audit)

```markdown
Repository: babcoccl/grubgrid
Spec ID: QA-6
Model: Astra 6.3
Outpost: Attach GPU Outpost (required for live Qwen3.6-27B multi-week generation!)
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Execute Spec ID `QA-6` defined in:
- Spec: `docs/specs/qa-6-outpost-multiweek-variety-and-flavor-audit.md`

Before writing the audit harness or report, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/qa-6-outpost-multiweek-variety-and-flavor-audit.md` (authoritative test household setup, 4-tier duplicate/flavor-clone taxonomy, 100-point rubric, and deliverable format)
3. `backend/app/planner/engine.py` and `backend/scripts/variety_bench_llm.py`

## GPU Outpost Execution Rules
This session is attached to the GPU Outpost connected to the local `llama.cpp` server (`LLM_BASE_URL` / `LLM_MODEL`).
- Spin up a **100% isolated throwaway local PostgreSQL 16 database** (`alembic upgrade head`) inside the Outpost and run with `LLM_PROVIDER=openai` and `LLM_DISABLE_THINKING=true` — **NEVER connect to or touch production!**
- Configure the exact audited household: **no food allergies**, **`enable_kid_forks=False`**, **`default_new_meal_ratio=1.0` (100% new meals)**, 5 weeknight dinners (Mon–Fri), 6 diverse cuisines, and 8 curated food blogs from `ONBOARD-7`'s `RECIPE_SITE_CATALOG` (plus 5 dummy favorites to verify 0% favorite leakage), compiling the real `HouseholdProfile` JSON before Week 1.
- Execute BOTH:
  - **Run A (6 consecutive weeks = 30 dinners, advancing `week_start_date` by +7d each week and persisting each plan in Postgres)** using live SearXNG + `HttpRecipeFetcher` if available in the Outpost (or the deterministic 48+ recipe 8-blog fixture catalog if outbound search is unavailable, explicitly logging which mode ran), plus enriching Weeks 1–2 (10 dinners) to verify `kid_variation_notes is None` and check hidden sauce/ingredient repetition.
  - **Run B (4 consecutive weeks = 20 dinners)** with sparse/empty web search to isolate the LLM's intrinsic flavor-profile repetition habits.
- Evaluate EVERY pair of meals across all consecutive weeks both deterministically (`flavor_profile_signature()` for 30+ glaze/sauce/seasoning templates) AND via semantic culinary review — strictly flagging **protein-swap flavor clones** (e.g., *Honey Garlic Sheet Pan Chicken* vs. *Honey Garlic Roasted Pork Chops*) as Tier 2 duplicates!
- Score both runs on the exact **100-point grading rubric (`A`–`F`)** and diagnose root causes in `backend/app/planner/engine.py` (including `_recent_plan_avoid_entries` `.limit(2)` horizon, `preferred_sites[:5]` only scoping `queries[0]`, and missing flavor-profile deduplication).

## Strict Report-Only & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `test/qa-6-outpost-multiweek-variety-audit`
2. NEVER commit directly to `main`.
3. **STRICTLY REPORT-ONLY:** Do **NOT** modify any file under `backend/app/`, `frontend/src/`, or `extension/`. Commit **ONLY** `backend/scripts/multiweek_variety_audit.py` and `docs/qa/qa-6-multiweek-variety-audit-report.md`.
4. **STRICT SANITIZATION:** Never include personal LAN IPs, GPU hostnames, credentials, real emails/names, temp JSON files, or production URLs anywhere in the script, report, or PR text!
5. Run all offline quality gates in `AGENTS.md` (`ruff check .`, `ruff format --check .`, `mypy app`, offline `pytest -q`, frontend, extension, and offline `scripts/run_e2e.sh`) and confirm zero regressions.

## Mandatory Self-Review Before Opening PR
Inspect `git status` and `git diff main...HEAD` line by line and verify:
- [ ] `git diff --name-only main...HEAD` contains ONLY `backend/scripts/multiweek_variety_audit.py` and `docs/qa/qa-6-multiweek-variety-audit-report.md`.
- [ ] Both Run A (6 consecutive weeks = 30 dinners) and Run B (4 consecutive weeks = 20 dinners) ran live on the GPU Outpost with `LLM_DISABLE_THINKING=true`, with every single generated menu printed in full alongside exact 100-point rubric scores, flavor-clone incident log, food-blog usage counts, and prioritized `PLANNER-3` recommendations.
- [ ] Zero personal LAN IPs, hostnames, credentials, real emails/names, or production URLs appear anywhere in the diff or PR description.

## Pull Request Output
1. Push branch `test/qa-6-outpost-multiweek-variety-audit` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: headline letter grades & 100-point scores for Run A & Run B, exact repeat & flavor-clone counts, food-blog representation summary, and top `PLANNER-3` recommendations.
```
