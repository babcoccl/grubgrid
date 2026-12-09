# Spec: QA-2 — Live GPU Outpost LLM Hardening & Full-App Smoke Audit (Report-Only)

> **Spec ID:** `QA-2`  
> **Status:** Ready for Devin.ai *(run on **GPU Outpost** after `QA-1` merges to `main`)*  
> **Target Branch:** `test/qa-2-outpost-live-llm-audit`  
> **Recommended Devin Model:** Higher *(multi-configuration live LLM stress harness, qualitative output evaluation, full-app live smoke testing against isolated local DB + real Qwen 3.6 server, and detailed hardening recommendations)*  
> **Prerequisites:** `QA-1` merged + Devin session attached to the user's **GPU Outpost** (`LLM_BASE_URL` / `LLM_MODEL` pointing to local `llama.cpp`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md`, `docs/adr/0014-fast-two-phase-meal-planning.md`, `backend/scripts/benchmark_planner_llm.py`

---

## 1. Objective

Leverage the user's **GPU Outpost** (`llama.cpp` running `Qwen3.6-27B`) against a **100% isolated local PostgreSQL database** (NEVER touching production DS920+ data!) to systematically stress-test real LLM behavior and smoke-test all user-facing functionality end-to-end — strictly **report-only** so we can review findings together before prescribing targeted fixes:
1. **Strict Report-Only Posture (DO NOT Edit App Logic):**
   - Do **NOT** modify application code in `backend/app/` or `frontend/src/`!
   - Commit ONLY the reusable opt-in stress harness (`backend/scripts/stress_test_llm.py`) and the sanitized findings report (`docs/qa/qa-2-outpost-llm-and-smoke-report.md`).
2. **Multi-Configuration Live LLM Stress Audit (`backend/scripts/stress_test_llm.py`):**
   - Exercise real `Qwen3.6` (`OpenAILLMAdapter`) across 6 challenging household configurations measuring latency, first-pass JSON schema compliance (`repair=False`), allergen safety, pre-prep accuracy, meal description quality, food-safety step quality, and regeneration variety!
3. **Live Full-App User-Facing Smoke Walkthrough (Local Postgres + Real `llama.cpp`):**
   - Spin up a completely isolated local Postgres 16 + FastAPI (`LLM_PROVIDER=openai` pointed at the GPU Outpost's `llama.cpp`) + Vite frontend in the Outpost environment, walk through **every user-facing screen and flow** in Playwright Chromium (Onboarding → Meals intake & live AI enrichment → Deals → Weekly Plan generation + 3× Regenerate + Rerolls + async card shimmer completion → Breakfast/Kid-Lunch editing → Shopping List → Staples → Insights → Settings), and log every real latency outlier, UI/async hiccup, or LLM output flaw!

### Explicit Non-Goals (Out of Scope for QA-2)
- **NEVER** connect to, query, or mutate the production Synology DS920+ database or `https://suppergrid.com` / `https://api.suppergrid.com`.
- **NEVER** modify `backend/app/` or `frontend/src/` in this PR (report findings only!).
- **NEVER** include personal LAN IPs, GPU server hostnames, credentials, or raw env vars in code, scripts, reports, or PR descriptions (`AGENTS.md` rule!).
- Keep `pytest` and CI `e2e` 100% offline (`stress_test_llm.py` lives under `backend/scripts/` and is never executed by CI `pytest`).

---

## 2. Opt-In Live LLM Stress Harness (`backend/scripts/stress_test_llm.py`)

Create a clean, reusable CLI script (`backend/scripts/stress_test_llm.py`, reading `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` from env or CLI args, outputting sanitized JSON with zero endpoint URLs/credentials) that tests **6 realistic household scenarios** against the real LLM server:

1. **Scenario A — Standard Family of 5 & 3× Consecutive Regeneration Variety:**
   - 12 family favorites, 15 weekly deals across Hannaford/Shaw's/Aldi, Kid Forks ON, 5 weeknights.
   - Runs weekly lineup generation **3 consecutive times** (feeding previous run's chosen meals as `avoid_current_plan` on runs 2 & 3!).
   - Measures:
     - Wall-clock seconds per run (`target < 15s`)
     - `response_format` used (`json_schema` vs fallback) & schema validation on attempt #1 (`repair=False`)
     - **Variety score:** overlap count of favorites & new meal themes across Run 1 vs Run 2 vs Run 3
     - **Description quality:** confirms `brief_description` does NOT start with cooking verbs (`Preheat`, `Heat`, `Bring`, `Boil`, `Step 1`)
     - **Pre-prep quality:** confirms `pre_prep_notes` contains zero active-cooking instructions (`preheat`, `pat dry`, `boil water`) and is `null` on simple quick meals
2. **Scenario B — Strict Household Allergy + Non-Blocking Per-Person Allergy + Dislikes:**
   - Household hard allergy: `peanuts`; Person `"Emma"` (`block_household_plan=False`, `allergies=["milk"]`); Dislikes: `["mushrooms", "olives"]`.
   - Verifies: zero peanut suggestions/ingredients; when a dairy meal is planned, checks whether `custom_kid_notes` proactively mentions a practical swap for Emma; checks whether dislikes are respected.
3. **Scenario C — Kid Forks Disabled + Small Week (3 Dinners, 60% New Ratio):**
   - `enable_kid_forks=False`, 3 planned nights, 60% new meals.
   - Verifies: zero Kid Fork notes emitted, exact 3 planned days returned, valid slim output.
4. **Scenario D — Busy Schedule & Limited Appliances:**
   - Appliances owned: `["oven", "stovetop", "sheet_pan", "slow_cooker"]` (NO Instant Pot, NO Air Fryer, NO Grill!).
   - Schedule: Tue `max_active_minutes=25` (`"Soccer night"`), Wed `preferred_appliances=["slow_cooker"]`, Thu `leftovers`.
   - Verifies: LLM avoids unowned appliances (`instant_pot`/`air_fryer`/`grill`), respects Tuesday's 25-min active budget, picks a slow-cooker option for Wednesday, and leaves Thursday untouched.
5. **Scenario E — Single-Slot Rerolls Across All 4 Modes (`any`, `favorite`, `new`, `deal_focused`):**
   - Measures latency (`target < 10s`), distinctness from excluded week meals, and first-pass JSON validity on all 4 modes.
6. **Scenario F — Background Recipe Enrichment Quality (4 Diverse Meals):**
   - Enriches: (1) Casual `"tacos: ground beef plain for kids, seasoned for adults, frozen spanish rice"`, (2) Casual `"spaghetti and meatballs"`, (3) Casual `"breakfast casserole"`, (4) Scraped chicken-and-vegetable recipe text.
   - Evaluates each output for:
     - Latency (`seconds`)
     - Real 1-sentence `description` (NOT a cooking step!)
     - Concrete novice-safe numbered steps with oven/pan temperatures, cook durations, and USDA internal temperatures (`165°F`/`160°F`/`145°F`)
     - Clean grocery-ready `ingredients` (reasonable quantities, no duplicates, sensible categories)
     - Strict ahead-of-time `pre_prep_notes` (or `null` when unnecessary)

---

## 3. Live Full-App Smoke Walkthrough on Isolated Local Outpost Stack

Inside the GPU Outpost sandbox (using a throwaway local Postgres database, local FastAPI with `LLM_PROVIDER=openai` pointed at the local `llama.cpp` server, and local Vite build):
1. Exercise every user-facing flow end-to-end in Playwright Chromium (Desktop + Mobile):
   - Onboarding → add 3 casual meals + 1 URL meal → watch real AI enrichment finish
   - Settings → add household people (`Emma` with non-blocking `milk` allergy), appliances, Tue 30m schedule, toggle Kid Forks OFF then ON
   - Deals → refresh/add deals across Hannaford & Shaw's → search `"Bakery"` / `"Hannaford"` → `+ Add to List`
   - This Week → `Plan My Week` → observe real async pending shimmer → wait for background enrichment to complete → verify populated 1-sentence descriptions, single-row deal pill `+N`, compact Kid Fork/Pre-Prep popovers, `+ Favorite` at top, Breakfast & per-kid Lunch `✎` editors above Feedback → `Regenerate Week` twice to verify real variety → test `Reroll ▾` modes & night actions
   - Meal Detail → verify compact plain-text ingredients, novice-safe numbered steps, Similar Recipes & Citations, context-aware `Back to This Week`, in-place `Edit`, and `Delete`
   - Weekly Shopping List → `Refresh from This Week` → verify fuzzy dedup (`Eggs` + `1 large egg`), Shaw's deal-vendor segmentation + `Move all to Hannaford`, Saved Store Products, live filter, dismiss → `Already at home` undo
   - Staples (`+ Add to List`, `Breakfasts & Lunches` tab) & Insights (`/insights`) & Sticky Sidebar & Light/Dark theme
2. Capture every observed failure, latency spike, confusing UX edge case, browser console error, or weak LLM output!

---

## 4. Findings Report Deliverable (`docs/qa/qa-2-outpost-llm-and-smoke-report.md`)

Write a thorough, **100% sanitized** report at `docs/qa/qa-2-outpost-llm-and-smoke-report.md` (zero LAN IPs, zero hostnames, zero credentials!) containing:
1. **Sanitized Model & Benchmark Summary Table:** Model name (e.g., `Qwen3.6-27B`), `response_format` used, min/median/max latency across Scenarios A–F, first-pass JSON success rate (`repair=False`), and variety metrics across 3 consecutive regenerations.
2. **Sample Real LLM Outputs (Good vs. Weak):** Short verbatim excerpts of generated descriptions, pre-prep notes, kid forks, and novice-safe instructions highlighting where Qwen 3.6 excels vs. where prompts/validators still show cracks.
3. **Full-App Smoke Walkthrough Results Table:** Every tab/flow tested × Pass/Warning/Fail × observed latency & notes.
4. **Prioritized Hardening Findings (`P0` / `P1` / `P2` / `P3`):** Concrete repro steps, observed behavior, and suggested prompt/validator/UI improvement directions (for human + architect review — **NOT** applied in this PR!).

---

## 5. Acceptance Criteria
- `backend/scripts/stress_test_llm.py` passes `ruff check .`, `ruff format --check .`, and `mypy` cleanly, and runs against the GPU Outpost's live `llama.cpp` server.
- Full-app live smoke test runs strictly against a local throwaway Postgres DB inside the Outpost (zero production DB access).
- **Zero edits to `backend/app/` or `frontend/src/`** (strictly report-only!).
- `docs/qa/qa-2-outpost-llm-and-smoke-report.md` contains complete, sanitized benchmark timings and prioritized findings with zero LAN IPs or secrets.
- All existing CI quality gates (`backend`, `frontend`, `extension`, `e2e`) remain 100% green and offline.
