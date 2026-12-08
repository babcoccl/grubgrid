# Phase 3 — Sequential Devin.ai Launch Sheet (Mobile-Friendly)

> **Repository:** `babcoccl/grubgrid`  
> **Execution Order:** Run **sequentially** after `PHASE-2D` (`0011`) merges to `main` so Alembic migrations stay strictly linear (`0011` → `0012` → `0013` → `0014` → `0015`). Merge each PR to `main` after human review before launching the next prompt.

| Order | Spec ID | Spec File | Branch | Model Mode | Migration |
|---|---|---|---|---|---|
| **Pre** | `PHASE-2D` | `docs/specs/phase-2d-discovery-resilience-and-product-memory.md` | `feat/phase-2d-discovery-resilience-and-product-memory` | **Lite** | `0011_product_memory_and_domain_cooldowns.py` |
| **1** | `PHASE-3A` | `docs/specs/phase-3a-household-people-and-allergen-alerts.md` | `feat/phase-3a-household-people-and-allergen-alerts` | **Lite** | `0012_household_people_and_person_allergies.py` |
| **2** | `PHASE-3B` | `docs/specs/phase-3b-appliances-and-weekly-schedule.md` | `feat/phase-3b-appliances-and-weekly-schedule` | **Higher** | `0013_appliances_and_weekly_schedule.py` |
| **3** | `PHASE-3C` | `docs/specs/phase-3c-rotating-breakfast-and-school-lunches.md` | `feat/phase-3c-rotating-breakfast-and-school-lunches` | **Lite** | `0014_rotating_breakfast_and_school_lunches.py` |
| **4** | `PHASE-3D` | `docs/specs/phase-3d-selective-instacart-idp-and-cart-badges.md` | `feat/phase-3d-selective-instacart-idp-and-cart-badges` | **Lite** | `0015_store_cart_integration_capabilities.py` |

---

## Prompt 1 — Launch `PHASE-3A` (Run After `PHASE-2D` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-3A
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-3A` defined in:
- Spec: `docs/specs/phase-3a-household-people-and-allergen-alerts.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-3a-household-people-and-allergen-alerts.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-2D` is merged!) and create a new feature branch named:
   `feat/phase-3a-household-people-and-allergen-alerts`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-3a-household-people-and-allergen-alerts.md`. Do not implement Phase 3B, 3C, or 3D.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline with zero live LLM or network calls.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-3a-household-people-and-allergen-alerts.md` is satisfied and tested.
- [ ] `household_people` queries strictly filter by `ctx.household_id`; cross-tenant `linked_user_id` and `person_id` references are rejected.
- [ ] Per-person allergies with `block_household_plan=False` (default) emit bold `person_alerts` naming that individual WITHOUT hard-blocking the household from planning the meal; `block_household_plan=True` hard-blocks in Stage 1 & Stage 4.
- [ ] `SafetyBadge` renders zero clutter when `status === 'safe'` and `person_alerts` is empty, and renders bold named red/amber alerts when `person_alerts` is non-empty.
- [ ] Alembic `0012_household_people_and_person_allergies.py` upgrades and downgrades cleanly (`0011` <-> `0012`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-3a-household-people-and-allergen-alerts` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 2 — Launch `PHASE-3B` (Run After `PHASE-3A` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-3B
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-3B` defined in:
- Spec: `docs/specs/phase-3b-appliances-and-weekly-schedule.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-3b-appliances-and-weekly-schedule.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md` and `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-3A` is merged!) and create a new feature branch named:
   `feat/phase-3b-appliances-and-weekly-schedule`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-3b-appliances-and-weekly-schedule.md`. Do not implement Phase 3C or 3D.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline with zero live LLM or network calls.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-3b-appliances-and-weekly-schedule.md` is satisfied and tested.
- [ ] `household_day_schedules` enforces `household_id` scoping and `day_of_week` in `0..6`.
- [ ] Slow-cooker hands-off cook duration does NOT trigger false `max_active_minutes` warnings (uses `prep_minutes` for active time), and unowned specialized appliances (`instant_pot`, `air_fryer`, `slow_cooker`, `grill`, `smoker`) produce clear non-blocking warnings.
- [ ] `pre_prep_reminders` hydrate chronologically in `MealPlanOut` and render cleanly on This Week with zero clutter when empty.
- [ ] Alembic `0013_appliances_and_weekly_schedule.py` upgrades and downgrades cleanly (`0012` <-> `0013`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-3b-appliances-and-weekly-schedule` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 3 — Launch `PHASE-3C` (Run After `PHASE-3B` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-3C
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-3C` defined in:
- Spec: `docs/specs/phase-3c-rotating-breakfast-and-school-lunches.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-3c-rotating-breakfast-and-school-lunches.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-3B` is merged!) and create a new feature branch named:
   `feat/phase-3c-rotating-breakfast-and-school-lunches`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-3c-rotating-breakfast-and-school-lunches.md`. Do not implement Phase 3D or external school lunch calendar scraping.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-3c-rotating-breakfast-and-school-lunches.md` is satisfied and tested.
- [ ] `routine_meal_templates` and `routine_meal_items` enforce `household_id` scoping and validate `person_id` / `default_store_id` ownership.
- [ ] `per_occurrence=False` items add 1x/week (e.g., 1 box Frosted Flakes) while `per_occurrence=True` multiplies by `len(active_days)` (e.g., 5 apples); overlapping canonical items merge cleanly with dinner ingredients and inherit `household_product_links`.
- [ ] Mobile bottom navigation stays strictly 5 tabs (`/staples` hosts the clean `Breakfasts & Lunches` tab, and This Week shows only a compact collapsible strip).
- [ ] Alembic `0014_rotating_breakfast_and_school_lunches.py` upgrades and downgrades cleanly (`0013` <-> `0014`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-3c-rotating-breakfast-and-school-lunches` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 4 — Launch `PHASE-3D` (Run After `PHASE-3C` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-3D
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-3D` defined in:
- Spec: `docs/specs/phase-3d-selective-instacart-idp-and-cart-badges.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-3d-selective-instacart-idp-and-cart-badges.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0012-selective-retailer-integrations-and-product-memory.md` and `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-3C` is merged!) and create a new feature branch named:
   `feat/phase-3d-selective-instacart-idp-and-cart-badges`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-3d-selective-instacart-idp-and-cart-badges.md`. Never build custom Hannaford/Trader Joe's/Market Basket scrapers or DOM bots.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline using `StubDigitalCartProvider` / `httpx.MockTransport` (ZERO live Instacart API calls in tests!).
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-3d-selective-instacart-idp-and-cart-badges.md` is satisfied and tested.
- [ ] `InstacartIDPAdapter` calls `POST /idp/v1/products/products_link` using `line_item_measurements` (never deprecated top-level `quantity`/`unit`), caches generated URLs per `(store_id, payload_hash)`, and never logs `INSTACART_API_KEY`.
- [ ] Store presets and UI clearly distinguish **Digital Cart Supported** (Aldi, Costco, Target, Walmart, Shaw's) from **Manual List + Saved Links** (Hannaford To Go, Trader Joe's, Market Basket), and reject enabling digital cart on non-integrated stores (`400`).
- [ ] `POST /api/v1/shopping-lists/{list_id}/digital-cart-link` enforces strict `household_id` scoping on both list and store.
- [ ] Alembic `0015_store_cart_integration_capabilities.py` upgrades, backfills supported stores, and downgrades cleanly (`0014` <-> `0015`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-3d-selective-instacart-idp-and-cart-badges` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```
