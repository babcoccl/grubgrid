# `PLANNER-2` — Devin.ai Launch Prompt

> **Repository:** `babcoccl/grubgrid`  
> **Spec File:** `docs/specs/planner-2-complete-entrees-and-health-controls.md`  
> **Prerequisites:** `UX5-A` merged on `main` (Alembic `0022`).  
> **Branch:** `feat/planner-2-complete-entrees-and-health-controls`  
> **Model Mode:** Higher *(recipe category extraction, deterministic appetizer/snack guard, complete-entree side-pairing enrichment, health/nutrition profile & planner controls, plus Settings & This Week UI)*  
> **Migration:** *None (stay at Alembic `0022`)*

```markdown
Repository: babcoccl/grubgrid
Spec ID: PLANNER-2
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PLANNER-2` defined in:
- Spec: `docs/specs/planner-2-complete-entrees-and-health-controls.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, adapter boundaries, and required quality gates)
2. `docs/specs/planner-2-complete-entrees-and-health-controls.md` (authoritative scope, deterministic filters, enrichment side-pairing, health controls, and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX5-A` is merged, at Alembic `0022`) and create a new branch named:
   `feat/planner-2-complete-entrees-and-health-controls`
2. NEVER commit or push directly to `main`.
3. **Zero Alembic migrations** — stay at Alembic `0022` (`health_focus`, `nutrition_goals`, and `complete_meals_with_sides` live cleanly in `households.settings_json` JSONB).
4. Implement ALL four pillars strictly as specified:
   - **Deterministic Appetizer / Snack / Novelty-Bite Rejection:** Extract Schema.org `recipeCategory` onto `ScrapedRecipe.category` in `HttpRecipeFetcher`, reject non-dinner categories (`Appetizer`, `Snack`, `Side Dish`, `Dessert`, `Drink`, `Dip`, etc. unless also labeled `Main`/`Dinner`/`Entree`), expand `_NON_DINNER_RE` to block snack/appetizer traps (`corndog`, `corn dog`, `mozzarella sticks`, `poppers`, `party dip`, novelty `bites`, etc., while keeping real entrees like steak/salmon bites bowls safe), require `>= 4` ingredients in `_is_clean_scrape()`, and run `_is_non_dinner_candidate()` inside `_sanitize_new_meal()` so LLM-invented snack titles are also blocked in Stage 4.
   - **Health Style & Nutrition Controls:** Add `health_focus` (`flexible` | `balanced` | `healthy`, default `balanced`), `nutrition_goals` (`high_protein`, `veggie_forward`, `whole_foods`, `lower_carb`, `budget_friendly`), and `complete_meals_with_sides` (default `True`) to `Household`, `HouseholdOut`, `HouseholdUpdateRequest`, `HouseholdProfileFacts`, and optional per-week `health_focus` override on `MealPlanGenerateRequest`. Wire them cleanly into Stage 2 search queries (eliminating `"easy air fryer"` snack traps!), Stage 3 system/profile prompts, and `HouseholdProfileBrief`.
   - **Complete Dinner Automatic Side Pairing (`backend/app/meals/enrichment.py`):** Pass `complete_meals_with_sides`, `health_focus`, `nutrition_goals`, and `household_allergies` into `_enrichment_user_prompt()` so standalone main entrees automatically receive 1–2 practical, allergen-safe complementary `role="side"` components (vegetable and/or starch) with shopping-list ingredients when enabled, while complete all-in-one meals remain natural.
   - **Frontend UI (`SettingsPage.tsx` & `WeeklyPlanSection.tsx`):** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`; add the 3-option `Health & meal style` selector (`aria-pressed`), optional `Nutrition focus` chips (`aria-pressed`), and `Include veggie & starch sides with standalone entrees` checkbox in `SettingsPage.tsx`; add the compact per-week `Meal style` override (`Flexible` / `Balanced` / `Healthy`) inside `Customize this week` in `WeeklyPlanSection.tsx`.
5. Keep all tests 100% offline and pass EVERY quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh` 31/31 green!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query filters strictly by `household_id` from `AuthContext`; `settings_json` updates copy the dict before reassignment.
- [ ] `"Air Fryer Corndog Bites"`, `"Party Cheese Dip"`, and Schema.org `Appetizer`/`Snack` recipes are deterministically rejected in both Stage 2 and Stage 4 (`_sanitize_new_meal`), while real entrees (`Pan-Seared Salmon`, `Garlic Steak Bites Bowl with Rice`, `Chicken Pot Pie`) pass cleanly.
- [ ] Enrichment side-pairing respects `household_allergies` and never breaks deterministic `blocked_allergen` safety checks.
- [ ] Zero Alembic migrations; OpenAPI types synced; mobile `390px` zero horizontal overflow; all backend, frontend, extension, and 31/31 Playwright E2E checks pass cleanly.

## Pull Request Output
1. Push branch `feat/planner-2-complete-entrees-and-health-controls` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of appetizer/snack guard, automatic side-pairing enrichment, health/nutrition controls, and all quality gate + E2E results.
```
