# Spec: QA-3 — GPU Outpost Meal Generation Variety, Anti-Repetition & Ratio Adherence Benchmark

> **Spec ID:** `QA-3`  
> **Status:** Ready for Devin.ai *(run on GPU Outpost after `ONBOARD-5` merges, or concurrently on `main` — strictly report-only!)*  
> **Target Branch:** `test/qa-3-outpost-variety-benchmark`  
> **Recommended Devin Model:** Higher *(scientific multi-arm LLM experiment design, quantitative variety metrics, live GPU Outpost execution against `llama.cpp`)*  
> **Outpost Required:** **Yes — attach GPU Outpost (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_DISABLE_THINKING=true`)**  
> **Prerequisites:** `ONBOARD-3` merged (`main` has `HouseholdProfile` + `preferred_cuisines`)  
> **Reference Docs:** `AGENTS.md`, `docs/specs/qa-2-outpost-live-llm-and-full-app-audit.md`, `backend/scripts/stress_test_llm.py`, `backend/app/planner/engine.py`

---

## 1. Objective

Live regenerations on production (`Qwen3.6-27B` with `LLM_DISABLE_THINKING=true`) produced implausible title clustering—e.g. **3 out of 5 dinners in one week starting with `"Classic ..."`** (`"Classic X"`, `"Classic Y"`, `"Classic Z"`). Code inspection surfaced four likely compounding causes:
1. `"american": "American Classics"` in `backend/app/households/schemas.py` priming `HouseholdProfile` and Stage 2/3 prompts with the literal word `"Classic"`.
2. Stage 2 web discovery capped at 2 queries across a single cuisine/theme, leaving the LLM to invent 2–4 `new_meal` titles from memory when `desired_new` is high.
3. Fixed `temperature=0.7` with zero `presence_penalty` / `frequency_penalty`, static candidate order, and no anti-cliché title or dish-format diversity rule.
4. Soft `new_meal_ratio` phrasing (`"Use about {desired_new} new meals"`) while still presenting all favorites even at `ratio = 1.0`.

Before modifying production planner code in `PLANNER-1`, run a **controlled, empirical GPU Outpost benchmark** (`backend/scripts/variety_bench_llm.py`) to measure baseline repetition and A/B-test concrete improvements—producing a sanitized findings report (`docs/qa/qa-3-variety-and-randomness-report.md`) with exact measured metrics and recommended production defaults!

### Strict Report-Only Boundary (Non-Goals for QA-3)
- **Do NOT modify any production application code** under `backend/app/`, `frontend/src/`, or `extension/`.
- Commit **ONLY**:
  1. `backend/scripts/variety_bench_llm.py` *(opt-in CLI benchmark; NEVER executed by `pytest` or CI!)*
  2. `docs/qa/qa-3-variety-and-randomness-report.md` *(sanitized empirical report!)*
- **STRICT SANITIZATION:** Never write personal LAN IPs, GPU hostnames, API keys, credentials, or production URLs into any committed file or PR description!

---

## 2. Benchmark Harness (`backend/scripts/variety_bench_llm.py`)

Build a standalone opt-in CLI mirroring the safety/sanitization conventions of `backend/scripts/stress_test_llm.py` (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `--disable-thinking` defaulting to `true` to match production Synology, `--output` JSON optional, never touching production DB!).

### Quantitative Variety Metrics Computed Per Arm
For every multi-run arm (running consecutive regenerations where each week's chosen titles/IDs feed into the next run's `avoid_entries`, exactly like clicking **Regenerate Week** repeatedly!):
1. **Lead-Word Clustering Rate:**
   - `% of weeks` where `>= 2` planned dinner titles share the same opening word (case-insensitive, e.g., `"Classic"`, `"Easy"`, `"Quick"`, `"Sheet"`, `"One-Pot"`, `"Homemade"`, `"Garlic"`, `"Crispy"`).
   - Top 10 most frequent opening words & counts across all generated meals in the arm.
2. **Cross-Regeneration Novelty:**
   - Unique normalized titles across 5 consecutive regenerations (`unique / 25`) and across 10 consecutive regenerations (`unique / 50`).
   - Mean pairwise Jaccard title overlap between consecutive regenerations (`week_i` vs `week_{i+1}`).
3. **Within-Week Diversity:**
   - Mean distinct main proteins per 5-night week (and `% of weeks` with consecutive identical main proteins).
   - Mean distinct dish formats per week (classified heuristically across: `tacos/wraps`, `pasta/noodles`, `bowl/stir-fry`, `sheet-pan/roasted`, `soup/stew/chili`, `skillet/seared`, `burger/sandwich/pizza`, `casserole/baked`, `grill/bbq`, `other`).
   - Cuisine spread across the household's configured `preferred_cuisines`.
4. **Web-Grounding Rate:**
   - `% of new_meal slots` preserving a supplied `WEB-DISCOVERED RECIPE CANDIDATES` URL vs. LLM-invented (`source_url is None`).
5. **New-Meal Ratio Adherence (`0%`, `50%`, `100%`):**
   - Exact count of `existing_meal_id` vs `new_meal` slots returned vs. target count.
6. **Reliability & Speed Guardrails:**
   - JSON schema pass rate (`% valid on first pass`, zero repairs), hard-allergen violation count (must stay `0`!), and `p50` / `p95` latency in seconds.

### Five Controlled Experiments to Execute Against the Live GPU Outpost

1. **Experiment 1 — Production Baseline Reproduction (10 consecutive regenerations):**
   - Uses the exact current `_planner_system_prompt()` and `_weekly_prompt()` imported from `app.planner.engine` (`temperature=0.7`, `disable_thinking=True`), with a realistic family profile having `preferred_cuisines=["american", "italian", "mexican", "asian"]` (so `"American Classics"` appears just as in production!), 8 favorites, realistic weekly deals, and 2 sparse scraped web candidates (`new_meal_ratio=0.6` for 5 runs + `new_meal_ratio=1.0` for 5 runs).
   - Also run a quick 3-run check with `--disable-thinking=false` (thinking ON) on the same baseline to measure whether `LLM_DISABLE_THINKING=true` worsens `"Classic ..."` clustering.
2. **Experiment 2 — Sampling Parameter Sweep (5 consecutive regenerations per arm, baseline prompt fixed):**
   - **Arm A (Baseline):** `temperature=0.7` (no penalties)
   - **Arm B:** `temperature=0.85`, `presence_penalty=0.35`
   - **Arm C:** `temperature=0.95`, `presence_penalty=0.50`, `frequency_penalty=0.25`
   - **Arm D:** `temperature=0.85`, `presence_penalty=0.35`, `top_p=0.92`, `min_p=0.05` *(passed via `extra_body` supported by `llama.cpp`)*
   - Verify whether higher temperature / penalties remain 100% JSON-schema-valid under `llama.cpp`'s `json_schema` grammar decoding and never cause allergen leaks or nonsense titles!
3. **Experiment 3 — Prompt De-Priming, Anti-Cliché Naming & Rotated Style Seeds (5 consecutive regenerations per arm):**
   - Built inside the benchmark script (do NOT edit `backend/app/`!):
     - **Arm P1 (De-Primed + Anti-Cliché Rule):** Replace `"American Classics"` → `"American"` in profile JSON; add concise naming & format diversity rule (*"Never start two dinner titles in the same week with the same opening word; avoid filler adjectives like Classic, Easy, Quick, Simple, Homemade; vary formats across the week—skillet, bowl/stir-fry, roasted/sheet-pan, soup/stew, pasta/noodle, tacos/wraps."*).
     - **Arm P2 (P1 + Rotated Per-Week Style/Cuisine Palette):** Inject a freshly randomized per-regeneration palette of 4–5 distinct `(cuisine, format)` inspiration pairings sampled from the household's preferred cuisines & owned appliances + shuffle candidate order on every run.
     - **Arm P3 (Best Sampling Arm from Exp 2 + Arm P2 Combined).**
4. **Experiment 4 — Sparse vs. Rich Multi-Cuisine Web Candidate Pool (5 consecutive regenerations at `ratio=1.0`):**
   - Compare **Sparse Pool** (2 scraped candidates, simulating current 2-query cap) vs. **Rich Multi-Cuisine Pool** (8 diverse scraped candidates across 4 cuisines & 4 proteins, simulating a 4-query parallel Stage 2) using the best prompt+sampling settings from Experiment 3.
5. **Experiment 5 — Strict `new_meal_ratio` Contract Verification (`0%`, `50%`, `100%`, 3 runs each):**
   - Test strict prompt variants for:
     - **`0%`:** Favorites-only (omit new-meal creation instruction, require `existing_meal_id` for all 5 days when `>= 5` safe favorites exist).
     - **`50%`:** Explicit exact-count split (`"Pick exactly 2 favorites and 3 new meals"` / `"Pick exactly 3 favorites and 2 new meals"` via fractional rounding).
     - **`100%`:** Omit `ELIGIBLE FAMILY FAVORITES` from selection choices (keeping only a compact 1-line taste summary / avoid list) so the LLM produces **100% non-favorite preference-driven dinners**!

---

## 3. Empirical Report (`docs/qa/qa-3-variety-and-randomness-report.md`)

Write a concise, decision-ready engineering report containing:
1. **Executive Summary:** Did we reproduce the `"Classic ..."` / lead-word clustering? Which single lever made the biggest difference?
2. **Sanitized Metric Tables (Experiments 1–5):** Lead-word clustering %, top repeated opening words, 5-run & 10-run title uniqueness, pairwise Jaccard overlap, protein/format/cuisine diversity, web-grounding %, ratio adherence %, schema pass rate, allergen violations, and `p50`/`p95` latency.
3. **Concrete Side-by-Side Output Samples:** Real 5-week consecutive title lists from **Baseline (Exp 1)** vs. **Winning Combined Arm (Exp 3/4)** so a human reviewer can judge culinary realism and variety with their own eyes!
4. **Exact Recommended Production Spec Values for `PLANNER-1`:**
   - Recommended `temperature`, `presence_penalty`, `frequency_penalty`, `top_p`/`min_p` (confirming compatibility with both `llama.cpp` AND standard OpenAI-compatible APIs!).
   - Recommended cuisine label cleanup (`"American Classics"` → `"American"`), anti-cliché prompt wording, and rotated style-palette strategy.
   - Recommended Stage 2 query expansion (number of concurrent queries & timeout budget staying safely inside `<= 8s` Stage 2 ceiling).
   - Any unexpected failure modes or edge cases observed (e.g., higher `presence_penalty` hurting JSON syntax or `enable_thinking=False` regressions).

---

## 4. Quality Gates (`AGENTS.md`)
- Zero edits under `backend/app/`, `frontend/src/`, or `extension/`.
- `ruff check .` and `ruff format --check .` pass cleanly (including `backend/scripts/variety_bench_llm.py`!).
- `mypy app` and offline `pytest -q` pass with zero regressions.
- Frontend (`lint`, `typecheck`, `test`, `build`), Extension (`lint`, `typecheck`, `test`, `build`), and offline Playwright E2E (`scripts/run_e2e.sh`) stay green.
- Strictly zero personal LAN IPs, GPU hostnames, credentials, or temp JSON output files committed.
