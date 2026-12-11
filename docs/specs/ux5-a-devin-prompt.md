# `UX5-A` — Devin.ai Launch Prompt

> **Repository:** `babcoccl/grubgrid`  
> **Spec File:** `docs/specs/ux5-a-friendly-copy-kid-forks-and-unified-breakfast-lunch.md`  
> **Prerequisites:** `PLANNER-1` (`0ec6c3d`) merged on `main` (Alembic `0022`).  
> **Branch:** `feat/ux5-a-copy-kid-forks-and-breakfast-lunch-pickers`  
> **Model Mode:** Lite *(zero DB migrations; 100% offline pytest, vitest, and Playwright E2E)*  
> **Migration:** *None (stay at Alembic `0022`)*

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX5-A
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX5-A` defined in:
- Spec: `docs/specs/ux5-a-friendly-copy-kid-forks-and-unified-breakfast-lunch.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/specs/ux5-a-friendly-copy-kid-forks-and-unified-breakfast-lunch.md` (authoritative scope, backend/frontend details, and test updates)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `PLANNER-1` is merged, at Alembic `0022`) and create a new branch named:
   `feat/ux5-a-copy-kid-forks-and-breakfast-lunch-pickers`
2. NEVER commit or push directly to `main`.
3. **Zero Alembic migrations** — stay at Alembic `0022` (`custom_breakfast_options` and `custom_lunch_options` live inside `households.settings_json` JSONB).
4. Implement ALL three pillars strictly as specified:
   - **Reliable Kid Fork Notes (`backend/app/meals/enrichment.py`, `backend/app/planner/engine.py`):** Pass `household.enable_kid_forks` into `_enrichment_user_prompt()` so EVERY enriched meal (including AI-discovered / scraped web recipes!) receives a concise, dish-specific `kid_variation_notes` when enabled (and `null` when disabled), and tighten Stage 3's `custom_kid_notes` instruction when `enable_kid_forks` is `True`.
   - **Remembered Custom Breakfast/Lunch Options + Unified Minimalist Pickers (`backend/` + `frontend/src/components/WeeklyPlanSection.tsx`):** Expose `custom_breakfast_options` and `custom_lunch_options` (capped at 12, deduped, `<= 60` chars) on `HouseholdOut` / `HouseholdUpdateRequest`; auto-remember new custom options when saving day breakfasts or day lunches (`DayPersonLunchOut.notes` exposed cleanly on hydrated plans); refactor `DayBreakfastLunchFooter` so BOTH Breakfast and Lunches use the exact same minimalist common-option chip picker (curated chips + remembered custom chips with `×` forget + custom input + optional saved breakfast recipe select + per-kid `Pack`/`School+`/`Off` mode pills), completely removing the `"Add breakfast shopping item"` and `"Lunch shopping item (Main / Snack)"` CRUD boxes from dinner cards (keeping one quiet `Manage weekly groceries →` link to `/staples?tab=routines`).
   - **User-Friendly Copy Sweep (`frontend/`):** Replace overly literal/technical copy across `WeekGenerationProgress.tsx`, `OnboardingLaunchScreen.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`, `MealEditor.tsx`, and `SettingsPage.tsx` (`"Writing recipes"`, `"Writing recipe…"`, `"Add your first family meals"`, `"Refresh profile"`, `"View profile details (advanced)"`, etc.).
5. Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
6. Update affected Vitest (`planner.test.tsx`, `meals.test.tsx`, `settings_household_profile.test.tsx`, `phase4a.test.tsx`, `ux4a.test.tsx`) and Playwright E2E (`04-this-week-meals-and-breakfast-lunch.spec.ts`) tests, keep all tests 100% offline, and pass EVERY quality gate in `AGENTS.md` (including `scripts/run_e2e.sh` 31/31 green!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query filters strictly by `household_id` from `AuthContext`; `custom_breakfast_options` / `custom_lunch_options` persist cleanly via `settings_json` copy assignment.
- [ ] Enrichment produces dish-specific `kid_variation_notes` for AI-discovered/scraped recipes when `enable_kid_forks=True` and clears it when `False`.
- [ ] Dinner cards contain zero inline `"Add shopping item"` or `"Main (Pack) / Snack"` forms; both Breakfast and Lunches share the unified minimalist chip picker with remembered custom options.
- [ ] Zero overly technical labels (`"matching dish photos"`, `"AI planning contract"`, `"Enriching with AI"`, `"meal corpus"`, `"JSON contract"`) remain in user-facing UI.
- [ ] Zero Alembic migrations; OpenAPI types synced; mobile `390px` zero horizontal overflow; all backend, frontend, extension, and 31/31 Playwright E2E checks pass cleanly.

## Pull Request Output
1. Push branch `feat/ux5-a-copy-kid-forks-and-breakfast-lunch-pickers` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of copy polish, kid-fork enrichment fix, unified Breakfast/Lunch pickers + remembered options, and all quality gate + E2E results.
```
