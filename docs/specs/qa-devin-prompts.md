# Core Hardening & QA Sprint — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** Merge **`PHASE-4B`** and **`UX4-A`** to `main` first (`main` at Alembic `0018`).  
> **Strict Rule for Both QA PRs:** **Report-only!** Do **NOT** edit `backend/app/` or `frontend/src/`. Surface all bugs and UX/LLM findings in `docs/qa/` so the human owner + architect can review and prescribe exact fixes.

| Order | Spec ID | Spec File | Branch | Model Mode | Outpost Required? |
|---|---|---|---|---|---|
| **1** | `QA-1` | `docs/specs/qa-1-playwright-settings-matrix-e2e.md` | `test/qa-1-playwright-settings-matrix-e2e` | **Higher** | No *(100% offline stubs + CI job)* |
| **2** | `QA-2` | `docs/specs/qa-2-outpost-live-llm-and-full-app-audit.md` | `test/qa-2-outpost-live-llm-audit` | **Higher** | **Yes — attach GPU Outpost!** *(local throwaway Postgres + live `llama.cpp`)* |
| **3** | `QA-3` | `docs/specs/qa-3-outpost-variety-and-randomness-benchmark.md` | `test/qa-3-outpost-variety-benchmark` | **Higher** | **Yes — attach GPU Outpost!** *(live `llama.cpp` multi-arm variety & ratio benchmark)* |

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
