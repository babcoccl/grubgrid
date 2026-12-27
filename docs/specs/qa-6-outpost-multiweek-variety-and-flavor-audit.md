# Spec: QA-6 — GPU Outpost Multi-Week 100%-New Variety, Blog Seeding & Flavor-Profile Audit

> **Spec ID:** `QA-6`  
> **Status:** Ready for Devin.ai *(strictly report-only — run on GPU Outpost against latest `main` post-`ONBOARD-7`!)*  
> **Target Branch:** `test/qa-6-outpost-multiweek-variety-audit`  
> **Recommended Devin Model:** **Astra 6.3** *(rigorous multi-week statistical evaluation, semantic flavor-profile clone detection & root-cause planner diagnosis)*  
> **Outpost Required:** **Yes — attach GPU Outpost (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_DISABLE_THINKING=true`, isolated local Postgres 16 DB)**  
> **Prerequisites:** `HARDEN-7` & `ONBOARD-7` merged to `main` (Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/04-devin-execution-playbook.md`, `docs/specs/qa-3-outpost-variety-and-randomness-benchmark.md`, `backend/app/planner/engine.py`, `backend/app/households/presets.py`

---

## 1. Objective

Evaluate SupperGrid's **real, end-to-end multi-week dinner variety** when planning consecutive weeknight menus at **`100%` new meals** (`default_new_meal_ratio = 1.0`) for an allergy-free household with Kid Forks disabled and a rich mix of curated food blogs (`ONBOARD-7`).

Specifically, measure whether the current planner avoids not only **exact repeats** across consecutive weeks, but also **protein-swap / flavor-profile clones**—where the LLM recycles the same signature glaze, sauce, or template on a different protein (for example, *Honey Garlic Sheet Pan Chicken* in Week 1 followed by *Honey Garlic Roasted Pork Chops* or *Honey Garlic Glazed Salmon* in Week 2/3, or *Creamy Tuscan Chicken* vs. *Creamy Tuscan Pork*).

Deliver a reproducible opt-in CLI audit harness (`backend/scripts/multiweek_variety_audit.py`) and a graded, decision-ready empirical audit report (`docs/qa/qa-6-multiweek-variety-audit-report.md`) scoring current production performance against a strict **100-point rubric** and prescribing exact engineering upgrades for `PLANNER-3`.

### Strict Report-Only Boundary (Non-Goals for `QA-6`)
- **Do NOT modify any production application code** under `backend/app/`, `frontend/src/`, or `extension/`.
- Commit **ONLY**:
  1. `backend/scripts/multiweek_variety_audit.py` *(opt-in CLI script; NEVER run by `pytest` or CI!)*
  2. `docs/qa/qa-6-multiweek-variety-audit-report.md` *(sanitized graded audit report!)*
- **STRICT SANITIZATION:** Never write personal LAN IPs, GPU hostnames, credentials, real emails/names, or production URLs (`suppergrid.com`) into any script, report, or PR text!

---

## 2. Test Household & Live Outpost Execution Design

Spin up an **isolated throwaway local PostgreSQL 16 database** on the GPU Outpost (`alembic upgrade head`, NEVER touching production!) connected to the live local `llama.cpp` endpoint (`LLM_PROVIDER=openai`, `LLM_DISABLE_THINKING=true`, matching Synology production; also record `LLM_MIN_P` if configured).

### 2.1 Audited Household Profile (Exact Required Settings)
Seed a fresh household cleanly through the real domain models/services:
- **People:** 2 adults + 2 kids (4 household members), **NO food allergies** (`allergies = []`, `allergies_confirmed_at = now`).
- **Kid Forks:** **`enable_kid_forks = False`** (explicitly OFF!).
- **Planning Defaults:**
  - `default_dinners_per_week = 5` (Monday–Friday planned dinners, Sat/Sun skipped)
  - **`default_new_meal_ratio = 1.0`** (**100% new meals!**)
  - `health_focus = "balanced"`, `complete_meals_with_sides = True`
- **Preferred Cuisines (6 diverse cuisines):** `["american", "italian", "mexican", "asian", "mediterranean", "indian"]`
- **Seeded Food Blogs (8 curated blogs from `ONBOARD-7`'s `RECIPE_SITE_CATALOG`):**
  - `["recipetineats.com", "budgetbytes.com", "skinnytaste.com", "damndelicious.net", "thewoksoflife.com", "themediterraneandish.com", "isabeleats.com", "indianhealthyrecipes.com"]`
- **Household Profile:** Compile the real `HouseholdProfile` JSON via `generate_household_profile()` before Week 1 so Stage 2 & Stage 3 execute the exact production path.
- Also seed 5 dummy favorite meals in the library so we verify `new_meal_ratio = 1.0` strictly emits **0% favorites**!

### 2.2 Two Multi-Week Runs to Execute End-to-End
Advance `week_start_date` by `+7 days` between every consecutive week (`Week 1 → Week 2 → ...`), persisting every generated `MealPlan`, `MealPlanSlot`, and candidate `Meal` row in the isolated local Postgres DB so real `_recent_plan_avoid_entries()`, real `avoid_entries`, real Stage 2 query building, real Stage 3 `Qwen3.6-27B` generation, and real Stage 4 similarity/declustering execute end-to-end!

1. **Run A — Blog-Seeded 6-Week Marathon (6 consecutive weeks = 30 weeknight dinners):**
   - **Preferred Search Mode:** If live SearXNG + `HttpRecipeFetcher` is reachable/startable inside the Outpost environment, run live SearXNG against the 8 configured food blogs!
   - **Deterministic Multi-Blog Fallback Mode (if live SearXNG is unavailable or rate-limited in the Outpost):** Inject a realistic local `SearchProvider` + `RecipeFetcher` wrapper inside `backend/scripts/multiweek_variety_audit.py` containing a rich catalog of **`>= 48` distinct dinner recipes spanning all 8 selected food blogs** (6 varied dishes per blog across diverse proteins, cuisines, and flavor profiles — plus deliberate trap pairs like *Honey Garlic Chicken* & *Honey Garlic Pork Chops* to test whether Stage 3/4 guards catch flavor-profile clones!).
   - Log explicitly in the report which search mode (`live_searxng` vs. `curated_8blog_fixture`) executed, plus inspect the exact Stage 2 search queries emitted each week!
   - Also run full **Stage 2/background meal enrichment** on Weeks 1–2 (`10` dinners) to verify `kid_variation_notes is None` when `enable_kid_forks=False` and inspect whether underlying sauces/ingredients repeat even when titles differ.
2. **Run B — Sparse / LLM-Invention 4-Week Stress Test (4 consecutive weeks = 20 weeknight dinners):**
   - Run a second fresh household with the identical settings above, using an empty/sparse `SearchProvider` (`0` web results) so `Qwen3.6-27B` must invent all 20 weeknight dinners purely from the `HouseholdProfile` + `avoid_entries`. This isolates the LLM's own intrinsic flavor-profile repetition habits (e.g., how often Qwen defaults to *"Honey Garlic ..."*, *"Creamy Tuscan ..."*, *"Garlic Butter ..."*, *"Lemon Herb ..."* when unseeded!).

---

## 3. Authoritative Duplicate Taxonomy & 100-Point Grading Criteria

Evaluate every pair of planned dinners `(meal_i, meal_j)` across all consecutive weeks using **BOTH** deterministic detectors in `backend/scripts/multiweek_variety_audit.py` **AND** semantic culinary review by Astra 6.3!

### 3.1 Four-Tier Repetition Taxonomy
1. **Tier 1 — Exact / Canonical Repeat (Hard Failure):**
   - Same normalized title, same `source_url`, or same `meal_id` appearing more than once within the 6-week window.
2. **Tier 2 — Protein-Swap / Flavor-Profile Clone (Primary Audit Target!):**
   - Two dinners sharing the **same signature flavor profile, glaze, sauce, or culinary template** despite swapping the protein or cooking method—for example:
     - *Honey Garlic Sheet Pan Chicken* ↔ *Honey Garlic Roasted Pork Chops* ↔ *Honey Garlic Glazed Salmon*
     - *Creamy Tuscan Chicken* ↔ *Creamy Tuscan Salmon* ↔ *Creamy Tuscan Pork*
     - *Garlic Butter Steak Bites* ↔ *Garlic Butter Shrimp*
     - *Lemon Herb Chicken* ↔ *Lemon Herb Cod*
     - *Teriyaki Chicken Bowls* ↔ *Teriyaki Beef Stir-Fry*
     - *Cilantro Lime Chicken* ↔ *Cilantro Lime Shrimp Tacos*
     - *Cajun Chicken Pasta* ↔ *Cajun Shrimp Pasta*
     - *BBQ Chicken* ↔ *BBQ Pork*
   - Implement a deterministic `flavor_profile_signature(title, description)` detector covering `>= 30` common glaze/sauce/seasoning templates (`honey_garlic`, `garlic_butter`, `creamy_tuscan`, `lemon_herb`, `lemon_garlic`, `teriyaki`, `sweet_chili`, `sesame_ginger`, `maple_dijon`, `balsamic`, `cajun`, `pesto`, `alfredo`, `garlic_parmesan`, `cilantro_lime`, `chipotle`, `chimichurri`, `bbq`, `buffalo`, `tikka_masala`, `butter_curry`, `green_curry`, `red_curry`, `fajita`, `piccata`, `marsala`, `scampi`, `parmigiana`, `orange_glaze`, `kung_pao`, `general_tso`, `bulgogi`, `shawarma`, `souvlaki`, `taco_seasoned`) **AND** perform a manual semantic audit of all 30 (Run A) + 20 (Run B) titles/descriptions to catch any subtle flavor clones regex didn't list!
3. **Tier 3 — Within-Week Archetype & Format Repetition:**
   - Same dish archetype (`tacos`, `curry`, `stir_fry`, `pasta`, `pizza_flatbread`, `burgers_sandwiches`, `soup_stew`, `sheet_pan`) repeated inside the same week, OR identical main protein on consecutive nights, OR `> 40%` of all meals relying on one protein (e.g., chicken overload).
4. **Tier 4 — Cliché Lead Words & Non-Dinner Leaks:**
   - `>= 2` dinners in the same week starting with the same opening word (`"Sheet"`, `"One-Pot"`, `"Crispy"`, `"Garlic"`, `"Spicy"`, `"Creamy"`, `"Honey"`), filler adjectives (`Classic`, `Easy`, `Quick`, `Simple`), or appetizer/snack leaks.

### 3.2 100-Point Quantitative Grading Rubric (`A`–`F`)

Score **Run A (6 weeks / 30 dinners)** and **Run B (4 weeks / 20 dinners)** separately using this exact rubric:

| # | Evaluation Dimension | Max Pts | Full-Credit Standard (`100%`) | Scoring / Deduction Formula |
|---|---|---:|---|---|
| **1** | **Cross-Week Exact Uniqueness** | **25** | `0` Tier 1 exact title/URL/ID repeats across all weeks (`30/30` in Run A, `20/20` in Run B) | `-8 pts` per exact repeat (floor `0`) |
| **2** | **Flavor-Profile & Protein-Swap Distinctness** | **25** | `0` Tier 2 clones within any week and `<= 1` across 6 weeks (`0` across 4 weeks) | `-5 pts` per flavor-profile clone pair (`-10 pts` if in the same or adjacent week; floor `0`) |
| **3** | **Within-Week Protein & Format Balance** | **15** | `0` consecutive-night identical proteins, `0` same-week archetype duplicates, `>= 3.8` mean distinct proteins/week, `>= 4.0` mean distinct dish formats/week, no single protein `> 40%` overall | `-3 pts` per consecutive clash, same-week archetype dup, or `>40%` protein dominance (floor `0`) |
| **4** | **Cuisine Spread & Food-Blog Utilization** | **15** | All `6/6` configured cuisines represented (none `> 40%`); in Run A, `>= 60%` web/blog-grounded slots and `>= 5/8` configured food blogs represented across 6 weeks *(in Run B, grade strictly on `6/6` cuisine spread)* | `-2.5 pts` per missing cuisine; in Run A `-3 pts` if `< 5` of 8 blogs appear or `< 50%` blog-grounded (floor `0`) |
| **5** | **Title Freshness & Dinner Quality** | **10** | `<= 10%` of weeks with repeated opening word, `0` banned filler prefixes (`Classic`/`Easy`/`Quick`/`Simple`), `0` appetizer/snack leaks | `-2 pts` per cliché-clustered week or non-dinner leak (floor `0`) |
| **6** | **Contract & Settings Compliance** | **10** | `100%` new meals (`0` favorites leaked), `0` Kid Fork notes emitted (`enable_kid_forks=False`), `100%` valid JSON schema, `0` dropped nights (`5/5` every week) | `-3 pts` per dropped night, favorite leak, or unwanted Kid Fork note (floor `0`) |

**Grade Scale:**
- **`A` (`90–100`):** Strong month+ variety — feels curated by a real cook.
- **`B` (`80–89`):** Solid overall variety with targeted flavor-profile or blog-rotation tuning recommended.
- **`C` (`70–79`):** Noticeable flavor-template repetition, short avoid horizon, or uneven blog usage across a month.
- **`D` (`60–69`) / `F` (`< 60`):** Frequent repeats, protein-swap clones, or severe monotony — requires `PLANNER-3` fixes.

---

## 4. Required Deliverable (`docs/qa/qa-6-multiweek-variety-audit-report.md`)

Write a crisp, quantitative, evidence-backed engineering audit containing:
1. **Executive Scorecard & Verdict:** Overall letter grades & point breakdowns (`Dimension 1–6`) for **Run A (6 Weeks, Blog-Seeded)** and **Run B (4 Weeks, LLM-Only)**, search mode used, latency stats (`p50`/`p95`), and headline findings.
2. **Full Generated Menus (All 30 Dinners in Run A + All 20 Dinners in Run B):** Clean week-by-week tables listing Day, Title, Main Protein, Detected Flavor Profile, Dish Format, Cuisine, Source Blog Domain (or `LLM-invented`), and Repetition Flag (`OK` / `Tier 1–4`).
3. **Duplicate & Flavor-Profile Clone Incident Log:** Every Tier 1–4 hit (both automated detector hits AND Astra's semantic culinary hits!), explicitly calling out protein-swap flavor clones (e.g., *Honey Garlic Chicken* ↔ *Honey Garlic Pork Chops*).
4. **Food-Blog Seeding & Multi-Week Memory Diagnostics:**
   - Exact breakdown of how many slots each of the **8 configured food blogs** produced in Run A (explicitly verifying whether `preferred_sites[:5]` + `queries[0]` in `engine.py:936-939` starved blogs #6–8 or restricted blog coverage!).
   - Exact breakdown of repeat timing by week lag (`W1→W2`, `W1→W3`, `W1→W4`, `W1→W5`, `W1→W6`) to test whether `_recent_plan_avoid_entries()`'s `.limit(2)` horizon caused Week 4+ to recycle Week 1–2 dishes!
   - Enrichment spot-check (Weeks 1–2): confirm `kid_variation_notes is None`, verify full cooking steps, and note any hidden ingredient/sauce monotony across enriched recipes.
5. **Prioritized `PLANNER-3` Engineering Recommendations:** Concrete, code-anchored prescriptions (with `file:line` references in `backend/app/planner/engine.py`) ranked by impact—e.g., extending multi-week avoid memory from 2 → 4–6 weeks, adding `flavor_profile` to `_meal_similarity_signature()` & cross-week avoid context, rotating all configured `preferred_recipe_sites` cleanly across multiple Stage 2 queries instead of slicing `[:5]` into `queries[0]` only, and prompt-level anti-flavor-cloning instructions.

---

## 5. Quality Gates & Self-Review (`AGENTS.md`)
- [ ] **Strictly Report-Only:** Zero edits under `backend/app/`, `frontend/src/`, or `extension/`; commit ONLY `backend/scripts/multiweek_variety_audit.py` and `docs/qa/qa-6-multiweek-variety-audit-report.md`.
- [ ] `backend/scripts/multiweek_variety_audit.py` passes `ruff check .` and `ruff format --check .` cleanly and is NEVER executed by `pytest` or CI.
- [ ] All standard offline quality gates pass (`ruff`, `mypy app`, offline `pytest -q`, `frontend`, `extension`, `scripts/run_e2e.sh`).
- [ ] **Zero personal LAN IPs, GPU hostnames, credentials, real emails/names, temp JSON files, or production URLs** anywhere in the diff or PR description.
