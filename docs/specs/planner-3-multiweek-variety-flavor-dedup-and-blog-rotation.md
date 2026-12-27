# Spec: PLANNER-3 — Multi-Week Variety Horizon, Cross-Protein Flavor Dedup, Fair Blog Rotation & Full-Week Draft Guard

> **Spec ID:** `PLANNER-3`  
> **Status:** Ready for Devin.ai *(zero DB migrations, backend-only — attaches GPU Outpost for live `QA-6` re-benchmark!)*  
> **Target Branch:** `feat/planner-3-multiweek-variety-and-flavor-dedup`  
> **Recommended Devin Model:** **Astra 6.3** *(authored `QA-6`, knows exact `engine.py` lines & `multiweek_variety_audit.py` grading harness)*  
> **Outpost Required:** **Yes — attach GPU Outpost (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_DISABLE_THINKING=true`, isolated throwaway local Postgres DB)** *(mandatory per `docs/04-devin-execution-playbook.md` because Stage 3 prompt & planner engine are modified!)*  
> **Prerequisites:** `QA-6` merged to `main` (Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/04-devin-execution-playbook.md`, `docs/qa/qa-6-multiweek-variety-audit-report.md`, `backend/app/planner/engine.py`, `backend/scripts/multiweek_variety_audit.py`

---

## 1. Objective

Fix all five empirical root causes uncovered in `QA-6` (`docs/qa/qa-6-multiweek-variety-audit-report.md`), raising SupperGrid's 100%-new multi-week variety grades from **`36 · F` (Run A: 6 weeks, 8 blogs)** and **`56 · F` (Run B: 4 weeks, empty search)** to **`>= 85 / 100` (`B+` / `A`)** on both runs with **zero exact repeats, zero dropped nights, and cross-protein flavor-profile protection**:

1. **6-Week Avoid Horizon & Strict Exact-Identity Protection:** Extend multi-week memory from 2 weeks (15-entry cap) to **6 prior weeks (45-entry cap)**, filter already-used URLs/titles out of Stage 2 discovery candidates before Stage 3, and stop silently accepting exact repeats during repair when alternatives or bounded LLM replacement exist.
2. **Cross-Protein Flavor-Profile & Sauce-Template Deduplication:** Detect ~40+ signature glazes, sauces, and seasoning templates from `title + brief_description/summary`, blocking protein-swap clones (*Honey Garlic Pork Chops* ↔ *Honey Garlic Chicken Skillet*, *Creamy Tuscan Chicken* ↔ *Creamy Tuscan Salmon*, *Chicken Fajitas* ↔ *Beef Fajitas*, *Chickpea Coconut Curry* ↔ *Chickpea & Spinach Coconut Curry*) both within a week and across recent weeks—and explicitly informing Stage 3 of recently used flavor profiles to avoid.
3. **Full-Coverage Draft Guard & Bounded Replacement Pass:** Eliminate silent 1-slot / 4-dropped-night weeks (seen in `QA-6` live attempts) by verifying that `SlimPlannedWeekDraft` covers all requested `planned_days` (with a bounded 1-shot retry if incomplete) AND adding a bounded single-call LLM replacement pass whenever Stage 4 rejects exact-repeat or flavor-clone slots with no clean web candidate available (eliminating Run B's Friday *Chickpea Coconut Curry* loop!).
4. **Fair Food-Blog Rotation & Non-Repeating Stage 2 Queries:** Rotate across **all** configured `preferred_recipe_sites` weekly (scoping 1–2 sites cleanly across `Q1` and `Q2` instead of cramming `preferred_sites[:5]` into `Q1` only), and rotate `search_query_themes` so `Q2` stops firing the exact same carnitas query on 10/10 weeks!
5. **Brief-Aware Format & Lead-Word Hygiene:** Detect dish formats (`pasta_noodles`, `sheet_pan`, `skillet`, `tacos`, `curry`, `stir_fry`) across **both `title` and `brief_description`**, cap pasta/noodles at `<= 1` per week, fix turkey/chicken meatball protein classification, and avoid repeated opening words within a week.

---

## 2. Exact Technical Requirements (Backend-Only, Zero DB Migrations)

### 2.1 Flavor-Profile & Brief-Aware Similarity Engine (`backend/app/planner/engine.py`)
1. **Extract Clean Flavor Signatures (`_extract_flavor_profiles(text: str) -> frozenset[str]`):**
   - Inspect combined `title` + `brief_description` / `tags["summary"]` using a curated, deterministic pattern set (aligned with `backend/scripts/multiweek_variety_audit.py`'s 41 templates—or factored into a small shared module `backend/app/planner/similarity.py` imported by both `engine.py` and `multiweek_variety_audit.py` so there is zero duplication!).
   - Must cleanly cover: `honey_garlic` *(also matching `sweet garlic` / `honey soy garlic`)*, `garlic_butter`, `creamy_tuscan` *(including `marry me` / spinach + sun-dried tomato cream)*, `lemon_herb`, `lemon_garlic`, `teriyaki`, `sweet_chili`, `sesame_ginger`, `maple_dijon`, `balsamic`, `cajun`, `pesto`, `alfredo`, `garlic_parmesan`, `cilantro_lime`, `chipotle`, `chimichurri`, `bbq`, `buffalo`, `tikka_masala`, `coconut_curry` *(matching `chickpea coconut curry` and `chickpea & spinach coconut curry`)*, `green_curry`, `red_curry`, `butter_curry`, `fajita`, `carnitas`, `taco_seasoned`, `piccata`, `marsala`, `scampi`, `parmigiana`, `orange_glaze`, `kung_pao`, `general_tso`, `bulgogi`, `shawarma`, `souvlaki`, `stroganoff`, `bolognese`, `aglio_olio`, `lo_mein`, `enchilada`, `chili`.
2. **Extend `MealSimilaritySignature`:**
   - Add `flavors: frozenset[str]` and `lead_word: str | None` (normalized opening word of `title`).
   - Update `_meal_similarity_signature(title, tags=None, description=None)` to scan **`title + (description or tags.get("summary") or "")`** for:
     - `flavors`
     - `archetype` (add `pasta_noodles` matching `pasta|linguine|spaghetti|penne|fettuccine|rigatoni|noodle|noodles|lo mein|udon|ramen|orzo|gnocchi|stroganoff`, so *Beef Stroganoff* with `"over egg noodles"` counts as `pasta_noodles` and never pairs with Linguine + Lo Mein in the same week!)
     - Fix `_PROTEIN_PATTERNS` ordering: match explicit proteins (`turkey`, `chicken`, `pork`, `salmon`, `shrimp`, `cod`, `tuna`, `tofu`, `chickpea`, `lentil`, `black bean`) **before** generic `meatball` → `beef`, so `Buffalo Turkey Meatballs` classifies as `turkey`!
3. **Update `_is_too_similar_in_week(candidate, chosen, *, recent_flavors=None)`:**
   - Reject if `candidate.flavors & existing.flavors` is non-empty (blocks same-week protein-swap clones!).
   - Reject if `recent_flavors` is provided and `candidate.flavors & recent_flavors` is non-empty (blocks cross-week protein-swap clones like W1 *Honey Garlic Pork Chops* → W2 *Honey Garlic Chicken Skillet*, W2 *Creamy Tuscan Chicken* → W3 *Creamy Tuscan Salmon*, W2 *Chicken Fajitas* → W4 *Beef Fajitas*!).
   - Add `"pasta_noodles"` to `_REPEAT_ARCHETYPE_CAP` (alongside `tacos`, `curry`, `stir_fry`, `pizza_flatbread`, `burgers_sandwiches`) so a week never stacks 2–3 noodle dinners!
   - Also reject a same-week repeated `lead_word` (when `candidate.lead_word == existing.lead_word` and `lead_word` is present) during strict non-relaxed passes!

### 2.2 6-Week Avoid Horizon & Discovery Pre-Filtering (`backend/app/planner/engine.py`)
1. **Extend `_planned_meal_entries` & `AvoidEntry`:**
   - Include `summary` / `tags` (or pre-extracted `flavors: frozenset[str]`) alongside `(meal_id, title, source_url)` from `Meal` so cross-week avoid entries carry full flavor profiles!
   - Keep backward compatibility for existing callers/tests constructing 3-tuples `(meal_id, title, source_url)` (extracting flavor profiles from `title` when tags/description aren't passed).
2. **Extend `_recent_plan_avoid_entries` & `_merge_avoid_entries`:**
   - Change `_recent_plan_avoid_entries()` `.limit(2)` → **`.limit(6)`** prior plans (filtering to `MealPlan.week_start_date < week_start_date` when generating forward weeks, falling back to `!= week_start_date` if needed—wait: keep `MealPlan.week_start_date != week_start_date` ordered by `abs` / `desc` so regenerating an earlier week still avoids recent neighbors, and `.limit(6)` covers 6 prior weeks cleanly!).
   - Raise `_merge_avoid_entries()` default `limit` from `15` → **`45`** so all 6 weeks (`30–42` meals) plus current/retry entries survive!
   - Track two flavor horizons cleanly:
     - **`hard_avoid_flavors`:** flavor profiles from the **3 most recent prior plans** (Lag 1–3) + current regeneration's previous week — enforced strictly in Stage 4 and prompt!
     - **`soft_avoid_flavors`:** flavor profiles from Lag 4–6 — avoided whenever fresh candidates exist, relaxed before exact repeats!
3. **Pre-Filter Avoided Identities & Hard-Avoid Flavors Out of Stage 2 Candidates:**
   - Pass `avoided_title_keys`, `avoided_source_urls`, and `hard_avoid_flavors` into Stage 2 candidate selection/ranking (or filter `discovery.results` / `discovery.scraped` before building the Stage 3 `WEB-DISCOVERED RECIPE CANDIDATES` block) so Week 4 isn't fed Week 1's exact URLs or Lag-1 flavor clones when fresh candidates exist in the search pool!
4. **Update `_weekly_prompt()` (`engine.py:1829–1840`):**
   - Pass the recent avoided titles (up to 30 concise titles from the last 6 weeks) AND a dedicated compact line:
     `RECENT FLAVOR PROFILES / SAUCES TO AVOID (do NOT reuse these glazes, sauces, or templates even on a different protein): <comma-separated human labels, e.g. honey garlic, creamy tuscan, coconut curry, teriyaki, fajita>`
   - Add one concise rule to the system/user prompt: *"Never recycle a recent glaze, sauce, or seasoning template on a different protein (e.g., no Honey Garlic Chicken after Honey Garlic Pork, no Creamy Tuscan Salmon after Creamy Tuscan Chicken), and return an entry for EVERY requested weekday."*

### 2.3 Full-Coverage Draft Guard & Bounded Replacement Pass (`backend/app/planner/engine.py`)
1. **Enforce Complete Weekday Coverage on `SlimPlannedWeekDraft`:**
   - After `llm.complete_json(...)` returns `SlimPlannedWeekDraft`, verify that `{slot.day_of_week for slot in draft.slots}` covers **every day in `planned_days`** (zero missing weekdays!).
   - If any `planned_days` are missing (like the 1-slot drafts seen in `QA-6` live attempts!), trigger **at most 1 bounded retry** of `_complete_weekly_draft` explicitly listing the missing weekdays and demanding all `len(planned_days)` slots!
2. **Protect Exact Identities & Flavors Through Stage 4 Repair + Bounded Empty-Search Replacement:**
   - In `_resolve_weekly_choices()`, **do NOT drop `avoided_title_keys` or `avoided_source_urls` in early fallback passes** when installing web replacements or checking LLM proposals!
   - If after Stage 4 resolution against web candidates (or when discovery is empty, as in Run B!), one or more `planned_days` were **rejected as exact repeats, recent flavor-profile clones, or missing from the draft** AND no clean un-avoided web candidate exists to fill them:
     - Run **at most 1 bounded targeted LLM replacement call** (`max_tokens=700`, `SlimPlannedWeekDraft` scoped strictly to `missing_days`) stating:
       - Exact weekdays needing fresh replacement dinners
       - Already-locked dinners in this week (titles, proteins, formats, flavors) so replacements don't clash
       - Forbidden recent titles & forbidden flavor profiles (explicitly naming the rejected dish/flavor, e.g., *"Do NOT suggest Chickpea Coconut Curry or any coconut curry / honey garlic dish"*)
     - Validate returned replacements through the exact same safety, exact-identity, and flavor-profile checks (relaxing only if the replacement itself still somehow fails, so we never drop a night unnecessarily!).

### 2.4 Fair Food-Blog Rotation & Non-Repeating Stage 2 Queries (`backend/app/planner/engine.py`)
1. **Rotate ALL Configured `preferred_recipe_sites` Fairly (`_rich_search_queries` & `_search_queries`):**
   - Stop hard-slicing `preferred_sites[:5]` onto `queries[0]` only!
   - Compute a deterministic weekly rotation offset from `context.week_start_date.toordinal() // 7` (combining with `rng` variation on same-week regenerations).
   - Rotate `preferred_sites` by `offset` so every configured blog (including blogs #6, #7, #8+) gets regular scoped exposure across consecutive weeks!
   - Scope **`queries[0]` with up to 2 rotated sites** (`(site:blogA OR site:blogB) ...`) and **`queries[1]` with the next 2 distinct rotated sites** (`(site:blogC OR site:blogD) ...`) when `len(preferred_sites) >= 3` (or 1 site each when `len(preferred_sites) == 2`, or 1 site on `queries[0]` when `len == 1`), keeping `queries[2]` and `queries[3]` open/unscoped for broad recall and SearXNG resilience!
2. **Rotate `search_query_themes` (Fix the 10/10 Stuck Carnitas `Q2` Bug!):**
   - In `_rich_search_queries()`, shuffle/rotate `themes` using `week_offset` + `rng` (and deprioritize any theme whose flavor/core dish already appeared in `avoid_entries`!) so `Q2` varies naturally across weeks instead of always picking `themes[1]` (`quick mexican pork carnitas stovetop recipe`)!

---

## 3. Mandatory Live GPU Outpost Verification (`multiweek_variety_audit.py`!)

Run the exact `QA-6` benchmark harness (`backend/scripts/multiweek_variety_audit.py`) against the attached **GPU Outpost** (`LLM_PROVIDER=openai`, `LLM_DISABLE_THINKING=true`, isolated throwaway local Postgres 16 DB — NEVER touch production!):
1. Execute **`python -m scripts.multiweek_variety_audit --run A --fixture`** (6 consecutive weeks = 30 dinners, 8 blogs, 100% new, no allergies, Kid Forks OFF, enriching Weeks 1–2).
2. Execute **`python -m scripts.multiweek_variety_audit --run B`** (4 consecutive weeks = 20 dinners, empty search, 100% new, no allergies, Kid Forks OFF).
3. **Quantitative Success Targets:**
   - **Run A:** Overall score **`>= 85 / 100`** (`B+` or `A`, up from `36 · F`), **`0` Tier 1 exact repeats**, **`<= 1` Tier 2 flavor-profile clone**, **`0` dropped nights**, **`>= 6` of 8 blogs** receiving scoped impressions across 6 weeks, **varied Q2 queries** (not stuck on carnitas!), and Weeks 1–2 enrichment `10/10` ready with full numbered steps and `kid_variation_notes is None`.
   - **Run B:** Overall score **`>= 85 / 100`** (`B+` or `A`, up from `56 · F`), **`0` Tier 1 exact repeats**, **`<= 1` Tier 2 flavor-profile clone**, and **`0` dropped nights**!
   - **Latency:** Weekly generation `p50 <= 22s` (confirming bounded replacement only triggers when needed!).
4. Include a sanitized **Before (`QA-6`) vs. After (`PLANNER-3`)** scorecard table + full generated Run A & Run B menu tables in the PR description (zero LAN IPs, GPU hostnames, credentials, or production URLs!).

---

## 4. Verification & Acceptance Criteria
1. **Offline Backend Pytest (`backend/tests/test_planner.py`):**
   - `_recent_plan_avoid_entries` returns 6 prior weeks and `_merge_avoid_entries` retains up to 45 entries.
   - Cross-protein flavor-profile tests: *Honey Garlic Pork Chops* blocks *Honey Garlic Chicken Skillet*; *Creamy Tuscan Chicken* blocks *Creamy Tuscan Salmon*; *Chicken Fajitas* blocks *Beef Fajitas*; *Chickpea Coconut Curry* blocks *Chickpea and Spinach Coconut Curry* — while distinct sauces on the same protein (*Teriyaki Chicken* vs. *Chicken Tikka Masala*) remain allowed!
   - Brief-aware format & protein tests: *Beef Stroganoff* with `"over egg noodles"` counts as `pasta_noodles` and blocks a second noodle dish in the same week; *Buffalo Turkey Meatballs* classifies as `turkey`.
   - Incomplete 1-slot LLM draft triggers the bounded retry and produces all 5 weekdays.
   - Empty-search exact-repeat / flavor-clone rejection triggers the bounded single replacement call instead of silently accepting a Friday repeat.
   - Multi-week `_rich_search_queries` test across 6 consecutive `week_start_date`s verifies all 8 configured `preferred_recipe_sites` receive scoped queries and `Q2` rotates across `search_query_themes` instead of repeating `themes[1]`.
2. **Quality Gates (`AGENTS.md`):**
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, offline `pytest -q` all pass cleanly.
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly (no API schema break).
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green.
