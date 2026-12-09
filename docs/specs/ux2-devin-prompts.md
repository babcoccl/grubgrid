# Post-Phase-3 UX Sprint (UX2) — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** Merge **`PHASE-3D`** (PR #19) to `main` first so `main` is at Alembic `0015`.  
> **Migrations:** **Zero new Alembic migrations** across all three UX2 PRs! Run sequentially so frontend/OpenAPI merges stay conflict-free.

| Order | Spec ID | Spec File | Branch | Model Mode | Feedback Items Covered |
|---|---|---|---|---|---|
| **1** | `UX2-A` | `docs/specs/ux2-a-this-week-reroll-fix-and-recipe-grounding.md` | `feat/ux2-a-this-week-reroll-fix-and-recipe-grounding` | **Higher** | #1–#7, #13 (This Week, Reroll bug, Food-safety recipe steps, Back nav, Sidebar) |
| **2** | `UX2-B` | `docs/specs/ux2-b-meals-standardization-and-kid-fork-toggle.md` | `feat/ux2-b-meals-standardization-and-kid-fork-toggle` | **Lite** | #21–#31 (Meals cards, Global Kid Fork toggle, In-place Edit, Plain-text ingredients) |
| **3** | `UX2-C` | `docs/specs/ux2-c-deals-shopping-and-staples-cleanup.md` | `feat/ux2-c-deals-shopping-and-staples-cleanup` | **Lite** | #8–#12, #14–#20 (Deals Add-to-List & search, Shopping List calm, Staples simplification) |

---

## Prompt 1 — Launch `UX2-A` (Run After `PHASE-3D` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX2-A
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX2-A` defined in:
- Spec: `docs/specs/ux2-a-this-week-reroll-fix-and-recipe-grounding.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux2-a-this-week-reroll-fix-and-recipe-grounding.md` (authoritative scope and acceptance criteria)
3. `docs/06-ux-v2-feedback-log.md` (items #1–#7, #13)

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-3D` is merged!) and create a new feature branch named:
   `feat/ux2-a-this-week-reroll-fix-and-recipe-grounding`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/ux2-a-this-week-reroll-fix-and-recipe-grounding.md`. Zero new DB migrations.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/ux2-a-this-week-reroll-fix-and-recipe-grounding.md` is satisfied and tested.
- [ ] `reroll_slot()` NEVER overwrites a planned dinner slot to `skip` when no replacement is found (returns `409 Conflict` preserving the existing dinner), and checks `proposal.new_meal` independently if `existing_meal_id` is invalid.
- [ ] `_discovery_prompt_lines()` passes `scraped.instructions`, and planner + enrichment prompts require novice-safe numbered steps with explicit oven/pan temps, durations, and USDA safe internal temperatures.
- [ ] Lock Plan / Draft badges and buttons are removed from This Week, `View Shopping List` is a primary button, `Customize this week` is an in-place collapsible accordion, `Use weekly store deals` is a clean checkbox, `MealDetailPage` back link is context-aware, and `Insights` sits right above `Settings` in the sidebar.
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/ux2-a-this-week-reroll-fix-and-recipe-grounding` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results, and self-review notes.
```

---

## Prompt 2 — Launch `UX2-B` (Run After `UX2-A` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX2-B
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX2-B` defined in:
- Spec: `docs/specs/ux2-b-meals-standardization-and-kid-fork-toggle.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux2-b-meals-standardization-and-kid-fork-toggle.md` (authoritative scope and acceptance criteria)
3. `docs/06-ux-v2-feedback-log.md` (items #21–#31)

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX2-A` is merged!) and create a new feature branch named:
   `feat/ux2-b-meals-standardization-and-kid-fork-toggle`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/ux2-b-meals-standardization-and-kid-fork-toggle.md`. Zero new DB migrations (`enable_kid_forks` lives in `households.settings_json`).
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/ux2-b-meals-standardization-and-kid-fork-toggle.md` is satisfied and tested.
- [ ] `enable_kid_forks` persists in `households.settings_json` and cleanly hides Kid Fork UI/fields/planner guidance app-wide when `false`.
- [ ] Meal cards omit `"text casual"` / origin pills, lead with `recipe_summary`, offer direct `Edit` (expanding in-place without navigating away from `/meals`) and unburied `Delete`.
- [ ] `MealDetailPage` renders a compact plain-text ingredient list with zero checkboxes and zero stacked category pills, and `Delete` is accessible in read mode.
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/ux2-b-meals-standardization-and-kid-fork-toggle` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results, and self-review notes.
```

---

## Prompt 3 — Launch `UX2-C` (Run After `UX2-B` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX2-C
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX2-C` defined in:
- Spec: `docs/specs/ux2-c-deals-shopping-and-staples-cleanup.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux2-c-deals-shopping-and-staples-cleanup.md` (authoritative scope and acceptance criteria)
3. `docs/06-ux-v2-feedback-log.md` (items #8–#12, #14–#20)

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX2-B` is merged!) and create a new feature branch named:
   `feat/ux2-c-deals-shopping-and-staples-cleanup`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/ux2-c-deals-shopping-and-staples-cleanup.md`. Zero new DB migrations. Preserve Phase 3C `Breakfasts & Lunches` tab and Phase 3D `StoreCapabilityBadge` / Instacart store-header controls.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/ux2-c-deals-shopping-and-staples-cleanup.md` is satisfied and tested.
- [ ] `GET /api/v1/deals?q=` matches item name, category/display labels, and store name; `POST /api/v1/deals/{id}/add-to-list` is idempotent and strictly tenant-scoped.
- [ ] Deals page removes `Import Flyer Text` from header, removes `Flipp` pills and Delete icons from synced tiles, and shows `+ Add to List` / `✓ On List`.
- [ ] Shopping List uses `Refresh from This Week`, removes duplicate big Copy button & redundant checkboxes, adds live filter input, removes noisy per-row `"Search ... on ..."` buttons (preserving `★ Saved product` links & Instacart store header buttons), and collapses `Have it` + `Delete` into a single dismiss/remove action with a collapsed `Already at home` undo drawer.
- [ ] Staples removes Cadence and Group from UI & forms and replaces the toggle slider with `+ Add to List` / `✓ On Next List`.
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/ux2-c-deals-shopping-and-staples-cleanup` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results, and self-review notes.
```
