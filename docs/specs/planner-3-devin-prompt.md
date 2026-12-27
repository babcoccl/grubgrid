# PLANNER-3 — Devin.ai GPU Outpost Launch Prompt

> **Repository:** `babcoccl/grubgrid`  
> **Spec:** `docs/specs/planner-3-multiweek-variety-flavor-dedup-and-blog-rotation.md`  
> **Model:** **Astra 6.3** *(authored `QA-6`, knows exact `engine.py` lines & `multiweek_variety_audit.py` harness)*  
> **Outpost:** **Attach GPU Outpost** *(required for live `Qwen3.6-27B` `QA-6` re-benchmark with `LLM_DISABLE_THINKING=true`!)*

```markdown
Repository: babcoccl/grubgrid
Spec ID: PLANNER-3
Model: Astra 6.3
Outpost: Attach GPU Outpost (required to re-run `multiweek_variety_audit.py` live against Qwen3.6-27B!)
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PLANNER-3` defined in:
- Spec: `docs/specs/planner-3-multiweek-variety-flavor-dedup-and-blog-rotation.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/04-devin-execution-playbook.md` (Mandatory GPU Outpost Live-LLM Verification Policy)
3. `docs/qa/qa-6-multiweek-variety-audit-report.md` (empirical baseline: Run A `36 · F`, Run B `56 · F`, and exact root causes)
4. `docs/specs/planner-3-multiweek-variety-flavor-dedup-and-blog-rotation.md` (authoritative scope and acceptance targets)
5. `backend/app/planner/engine.py` and `backend/scripts/multiweek_variety_audit.py`

## Strict Execution, Outpost & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/planner-3-multiweek-variety-and-flavor-dedup`
2. NEVER commit or push directly to `main`.
3. **Backend-only, zero DB migrations, zero frontend/OpenAPI breaking changes.**
4. Implement all five upgrades cleanly in `backend/app/planner/`:
   - **6-Week Avoid Horizon & Exact-Identity Protection:** Extend `_recent_plan_avoid_entries` from `.limit(2)` to `.limit(6)` prior weeks (loading meal tags/summary alongside title & URL), raise `_merge_avoid_entries` limit from `15` to `45`, pre-filter avoided titles/URLs/recent flavors out of Stage 2 discovery candidates before Stage 3, and stop silently dropping exact-identity avoidance during Stage 4 repair.
   - **Cross-Protein Flavor-Profile Deduplication:** Add `flavors: frozenset[str]` (~40+ signature sauce/glaze/seasoning templates shared cleanly with `multiweek_variety_audit.py`) and `lead_word` to `MealSimilaritySignature`, scan `title + brief_description/summary`, block same-week and Lag 1–3 cross-week flavor clones (*Honey Garlic Pork* ↔ *Honey Garlic Chicken*, *Creamy Tuscan Chicken* ↔ *Creamy Tuscan Salmon*, *Chickpea Coconut Curry* ↔ *Chickpea & Spinach Coconut Curry*), list recent avoided flavor profiles explicitly in `_weekly_prompt()`, cap `pasta_noodles` at `<= 1` per week (including brief-detected egg noodles/stroganoff), and classify `Buffalo Turkey Meatballs` as `turkey`.
   - **Full-Coverage Draft Guard & Bounded Replacement Pass:** Verify `SlimPlannedWeekDraft` covers every requested weekday in `planned_days` (1-shot bounded retry if any weekday is dropped!), and when Stage 4 rejects an exact-repeat or flavor-clone slot with no clean web candidate available (e.g., empty search), execute at most 1 bounded targeted LLM replacement call (`max_tokens=700`) for just the rejected/missing day(s) and revalidate!
   - **Fair Food-Blog Rotation & Non-Repeating Stage 2 Queries:** Rotate across ALL configured `preferred_recipe_sites` using a weekly offset (scoping 1–2 sites cleanly across `Q1` and `Q2` while keeping `Q3`–`Q4` open for recall), and rotate/filter `search_query_themes` so `Q2` never repeats the same query week after week!
5. **Mandatory Live GPU Outpost Re-Benchmark:**
   - Against an isolated throwaway local PostgreSQL 16 DB (`alembic upgrade head`) and the live GPU Outpost `llama.cpp` server (`LLM_PROVIDER=openai`, `LLM_DISABLE_THINKING=true`, NEVER touching production!), run BOTH:
     - `python -m scripts.multiweek_variety_audit --run A --fixture` (6 consecutive weeks = 30 dinners + W1–W2 enrichment)
     - `python -m scripts.multiweek_variety_audit --run B` (4 consecutive weeks = 20 dinners, empty search)
   - Verify **BOTH Run A and Run B score `>= 85 / 100` (`B+` or `A`)** (up from `36 · F` / `56 · F`), with `0` Tier 1 exact repeats, `<= 1` Tier 2 flavor clone, `0` dropped nights, `>= 6/8` blogs getting scoped Q1/Q2 impressions, varied Q2 queries, and `10/10` W1–W2 enrichments passing with full numbered steps and `kid_variation_notes is None`!
6. Keep `pytest` and Playwright E2E 100% offline; add comprehensive unit tests in `backend/tests/test_planner.py` covering all 5 upgrades, and pass EVERY quality gate in `AGENTS.md` (`ruff check .`, `ruff format --check .`, `mypy app`, offline `pytest -q`, frontend checks, extension checks, and offline `scripts/run_e2e.sh`).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero Alembic migrations, zero frontend edits, zero missing `household_id` tenant filters.
- [ ] Offline `pytest` covers 6-week avoid horizon, cross-protein flavor clones (honey garlic, creamy Tuscan, fajitas, coconut curry) vs. distinct-sauce controls, brief-aware noodle cap, turkey meatballs protein, incomplete-draft retry, empty-search replacement pass, and 6-week rotation across all 8 food blogs + rotating Q2 themes.
- [ ] Live GPU Outpost `multiweek_variety_audit.py` Run A (`>= 85/100`) and Run B (`>= 85/100`) results are verified and summarized in the PR description (strictly sanitized — zero LAN IPs, GPU hostnames, credentials, or production URLs!).
- [ ] All backend, frontend, extension, and offline Playwright E2E checks pass 100% green.

## Pull Request Output
1. Push branch `feat/planner-3-multiweek-variety-and-flavor-dedup` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: Before (`QA-6`: `36 · F` / `56 · F`) vs. After (`PLANNER-3`) 100-point rubric scorecards, full generated Run A & Run B menus, blog impression counts, latency stats, and offline quality gate + E2E results.
```
