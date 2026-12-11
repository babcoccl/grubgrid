# Spec: PLANNER-1 — Empirical Recipe Variety Engine & 0–100% New Meal Ratio Slider

> **Spec ID:** `PLANNER-1`  
> **Status:** Draft *(awaiting `QA-3` GPU Outpost empirical report — finalize exact sampling & prompt values from `docs/qa/qa-3-variety-and-randomness-report.md` before launching Devin!)*  
> **Target Branch:** `feat/planner-1-variety-engine-and-ratio-slider`  
> **Recommended Devin Model:** Higher *(LLM sampling parameters, Stage 2 multi-cuisine discovery, strict 0–100% ratio enforcement, plus dual-surface slider UI & E2E updates)*  
> **Prerequisites:** `ONBOARD-5` and `QA-3` merged (`main` at Alembic `0022`; zero DB migrations required!)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-3-variety-and-randomness-report.md`, `docs/specs/qa-3-outpost-variety-and-randomness-benchmark.md`

---

## 1. Objective

Implement the empirically proven meal-variety improvements from `QA-3` alongside a crisp **0–100% New Meal Ratio slider** (in both **Settings** and **`Customize this week`** on This Week) with strict backend enforcement—with **zero database migrations**:

1. **Apply `QA-3`-Proven Variety & Anti-Repetition Upgrades (`backend/app/planner/engine.py`, `openai_adapter.py`, `households/schemas.py`):**
   - **De-prime `"Classic"` label:** Rename `"american"` display label from `"American Classics"` → `"American"` in `CUISINE_LABELS` / `CUISINE_CATALOG`.
   - **Tuned Sampling Parameters *(TBD from `QA-3`)*:** Wire `presence_penalty` / `frequency_penalty` / `temperature` (and optional `top_p` / `min_p` when supported) cleanly through `LLMProvider.complete_json()` / `OpenAILLMAdapter` using the exact winning arm from `QA-3`.
   - **Anti-Cliché Naming & Rotated Per-Week Style Palette *(TBD from `QA-3`)*:** Add the `QA-3`-validated naming/format diversity instruction, shuffle candidate order per call, and inject a freshly rotated `(cuisine, format)` inspiration palette per regeneration.
   - **Expanded Multi-Cuisine Stage 2 Discovery:** Scale `_search_queries()` dynamically when `desired_new >= 3` (running 3–4 concurrent queries across *distinct* preferred cuisines, proteins, and deals inside the existing `8s` Stage 2 wall-clock budget) so high-novelty weeks are richly grounded in real web recipes rather than LLM-invented templates.
2. **Strict 0–100% New Meal Ratio Enforcement (`backend/app/planner/engine.py`):**
   - **`0%` (`ratio == 0.0`):** Favorites-only! Skip Stage 2 web discovery completely when the household has at least `len(planned_days)` safe eligible favorites; instruct Stage 3 to pick exclusively from `ELIGIBLE FAMILY FAVORITES` (only falling back to web discovery if safe favorites are fewer than planned nights).
   - **`100%` (`ratio >= 0.99`):** ~99–100% non-favorites based on household preferences! Omit `ELIGIBLE FAMILY FAVORITES` from Stage 3 selection candidates (keeping only a compact taste/avoid reference) so every night is a fresh, preference-aligned non-favorite meal (only falling back to a favorite in Stage 4 if hard allergies exhaust all web/LLM options!).
   - **`1%–99%`:** Compute `desired_new` with weighted probabilistic rounding on fractional counts (e.g., 50% of 5 nights alternates naturally between 2 and 3 new meals across regenerations!) and state the exact split (`Pick exactly {fav_target} favorites and {desired_new} new meals`) in Stage 3.
3. **0–100% New Meal Ratio Slider in BOTH Settings & `Customize this week` (`frontend/`):**
   - **`frontend/src/pages/SettingsPage.tsx`:** Replace the 3 `RATIO_PRESETS` buttons (`Mostly Favorites (20%)`, `Balanced (35%)`, `Adventurous (60%)`) with an accessible range slider (`0` to `100`, step `5`, value mapped cleanly to `0.00`–`1.00`) showing live numeric readout + human label (`0% — Favorites only`, `25% — Mostly favorites`, `50% — Balanced mix`, `75% — Mostly new ideas`, `100% — All new discoveries`).
   - **`frontend/src/components/WeeklyPlanSection.tsx` (`Customize this week`):** Add the same compact `0–100%` slider initialized from `session.household.default_new_meal_ratio`, passing `new_meal_ratio` into `POST /api/v1/meal-plans/generate` as a per-week override (without altering the saved Settings default!) and displaying the current % in the collapsed `"Customize this week"` summary line!
   - Update affected Vitest (`harden2.test.tsx`, `planner.test.tsx`) and Playwright E2E (`03-settings-toggles-appliances-and-schedule.spec.ts`) tests!

---

## 2. Finalization Checklist (Complete After Reviewing `docs/qa/qa-3-variety-and-randomness-report.md`)
- [ ] Fill exact winning `temperature`, `presence_penalty`, `frequency_penalty`, and optional `top_p`/`min_p` from `QA-3` Experiment 2.
- [ ] Lock exact anti-cliché prompt & rotated style-palette wording from `QA-3` Experiment 3.
- [ ] Lock exact Stage 2 parallel query count (3 vs 4) from `QA-3` Experiment 4.
- [ ] Confirm `0%` / `50%` / `100%` ratio prompt phrasing from `QA-3` Experiment 5.
- [ ] Draft the copy-pasteable `PLANNER-1` launch prompt once finalized!
