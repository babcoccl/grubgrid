# Onboarding v2 & Household Profile Sprint (`ONBOARD-1` – `ONBOARD-4`) — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** Merge **`HARDEN-4`** to `main` first (`main` at Alembic `0019`).  
> **Execution Order:** Run **sequentially** (`ONBOARD-1` → `ONBOARD-2` → `ONBOARD-3` → `ONBOARD-4`) so Alembic migrations stay strictly linear (`0019` → `0020` → `0021` → `0022`) and each PR merges cleanly to `main` before launching the next session.

| Order | Spec ID | Spec File | Branch | Model Mode | Migration |
|---|---|---|---|---|---|
| **1** | `ONBOARD-1` | `docs/specs/onboard-1-pantry-inventory-and-starter-staples.md` | `feat/onboard-1-pantry-inventory-and-starter-staples` | **Lite** | `0020_staple_stock_mode.py` |
| **2** | `ONBOARD-2` | `docs/specs/onboard-2-local-store-discovery-and-logos.md` | `feat/onboard-2-local-store-discovery-and-logos` | **Lite** | `0021_store_logo_url.py` |
| **3** | `ONBOARD-3` | `docs/specs/onboard-3-cuisines-and-household-profile-json.md` | `feat/onboard-3-cuisines-and-household-profile-json` | **Higher** | `0022_household_profile_json.py` |
| **4** | `ONBOARD-4` | `docs/specs/onboard-4-onboarding-v2-wizard-and-launch-screen.md` | `feat/onboard-4-onboarding-v2-wizard-and-launch` | **Lite** | *None* |
| **5** | `ONBOARD-5` | `docs/specs/onboard-5-onboarding-ux-polish.md` | `feat/onboard-5-onboarding-ux-polish` | **Lite** | *None* |
| **6** | `ONBOARD-6` | `docs/specs/onboard-6-conversational-interview-wizard.md` | `feat/onboard-6-conversational-interview-wizard` | **Claude Opus 5.6** | *None* |
| **7** | `ONBOARD-7` | `docs/specs/onboard-7-curated-food-blog-directory.md` | `feat/onboard-7-curated-food-blog-directory` | **Claude Opus 5.6** | *None* |
| **8** | `ONBOARD-8` | `docs/specs/onboard-8-prune-stale-stores-on-zip-change.md` | `fix/onboard-8-prune-stale-stores-on-zip-change` | **Lite** | *None* |
| **9** | `ONBOARD-10` | `docs/specs/onboard-10-step3-taste-carousel-and-401-recovery.md` | `feat/onboard-10-step3-carousel-and-session-401-recovery` | **Claude Opus 5.6** | *None* |
| **8** | `ONBOARD-8` | `docs/specs/onboard-8-onboarding-ux-refinements.md` | `feat/onboard-8-onboarding-ux-refinements` | **Lite** | *None* |

---

## Prompt 1 — Launch `ONBOARD-1` (Run After `HARDEN-4` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-1
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-1` defined in:
- Spec: `docs/specs/onboard-1-pantry-inventory-and-starter-staples.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, and required quality gates)
2. `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`
3. `docs/specs/onboard-1-pantry-inventory-and-starter-staples.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `HARDEN-4` is merged, at Alembic `0019`) and create a new branch named:
   `feat/onboard-1-pantry-inventory-and-starter-staples`
2. NEVER commit or push directly to `main`.
3. Implement ONLY `ONBOARD-1` (do NOT redesign `OnboardingPage.tsx`, do NOT touch store logos or `HouseholdProfile`).
4. Create Alembic `0020_staple_stock_mode.py` (`down_revision = "0019"`) adding `stock_mode` (`'buy_regularly' | 'always_on_hand'`, default `'buy_regularly'`) to `pantry_staples`, and verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` cleanly.
5. Expand `STARTER_PACK` (~42 `always_on_hand` + ~22 `buy_regularly`, all unique `canonical_name`s), auto-mark pantry-matched recipe ingredients as `status = "already_have"` + `in_pantry = True` during `POST /api/v1/shopping-lists/generate` (without overwriting explicit user `"needed"` overrides on refresh, and excluding `always_on_hand` from auto-added buy rows!), add two tabs (`Buy Regularly` / `Always in Pantry` + starter quick-pick) to `StaplesPage.tsx`, and add the quiet `In pantry` badge on `ShoppingPage.tsx`.
6. Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
7. Keep all tests 100% offline and pass EVERY quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh` 31/31 green).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query filters strictly by `household_id` from `AuthContext`; Household B's pantry staples never affect Household A.
- [ ] Pantry matching normalizes common cooking modifiers (`extra virgin olive oil` -> `olive oil`, `kosher salt` -> `salt`) without substring false positives (`oil` never matches `boiled egg`).
- [ ] Existing `OnboardingPage.tsx` and all 31/31 Playwright E2E tests stay green.
- [ ] Alembic `0020` upgrades and downgrades cleanly (`0019` <-> `0020`); OpenAPI types are synced; zero secrets/personal data committed.

## Pull Request Output
1. Push branch `feat/onboard-1-pantry-inventory-and-starter-staples` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria summary, migration verification, and all quality gate results.
```

---

## Prompt 2 — Launch `ONBOARD-2` (Run After `ONBOARD-1` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-2
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-2` defined in:
- Spec: `docs/specs/onboard-2-local-store-discovery-and-logos.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, adapter boundaries, and required quality gates)
2. `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`
3. `docs/specs/onboard-2-local-store-discovery-and-logos.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `ONBOARD-1` is merged, at Alembic `0020`) and create a new branch named:
   `feat/onboard-2-local-store-discovery-and-logos`
2. NEVER commit or push directly to `main`.
3. Implement ONLY `ONBOARD-2` (do NOT redesign `OnboardingPage.tsx` or implement `HouseholdProfile`).
4. Create Alembic `0021_store_logo_url.py` (`down_revision = "0020"`) adding nullable `logo_url` (`String(512)`) to `household_stores`, and verify upgrade/downgrade round-trip cleanly.
5. Extend `FlyerProvider` (`FlippFlyerAdapter` + `StubFlyerProvider`) with `discover_stores(zip_code)` (grocery/supermarket filtering, deduplication, 1h per-ZIP TTL cache, graceful fallback to `STORE_PRESETS`), generalize `fetch_weekly_deals()` to match any discovered chain name, add `GET /api/v1/households/stores/discover?zip_code=...`, wire `ALLOW_THIRD_PARTY_STORE_LOGOS` (default `true`, forwarded in `infra/docker-compose.synology.yml` and `.env.example`, exposed on `AuthSessionResponse` and stripping `logo_url` when `false`).
6. Replace hand-authored brand-imitation SVGs in `frontend/src/components/StoreEmblem.tsx` with real `logoUrl` `<img />` rendering + clean neutral initial-badge fallback, wire `logoUrl` across store views (and ZIP discovery in `SettingsPage.tsx`), and update `frontend/src/tests/design_system.test.tsx`.
7. Export `frontend/src/api/openapi.json`, run `npm run gen:api-types`, keep all tests 100% offline, and pass every quality gate in `AGENTS.md` (including `scripts/run_e2e.sh` 31/31 green).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] All external Flipp calls stay strictly behind `FlyerProvider`; zero live Flipp calls in pytest or E2E.
- [ ] `ALLOW_THIRD_PARTY_STORE_LOGOS=false` strips `logo_url` at the API layer and renders neutral initial badges cleanly.
- [ ] Every store CRUD query enforces `household_id == ctx.household_id`; `logo_url` only accepts safe `http(s)://` URLs.
- [ ] Alembic `0021` upgrades/downgrades cleanly (`0020` <-> `0021`); OpenAPI types synced; all CI & 31/31 E2E gates pass.

## Pull Request Output
1. Push branch `feat/onboard-2-local-store-discovery-and-logos` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria summary, migration verification, and all quality gate results.
```

---

## Prompt 3 — Launch `ONBOARD-3` (Run After `ONBOARD-2` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-3
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-3` defined in:
- Spec: `docs/specs/onboard-3-cuisines-and-household-profile-json.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, adapter boundaries, and required quality gates)
2. `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`
3. `docs/specs/onboard-3-cuisines-and-household-profile-json.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `ONBOARD-2` is merged, at Alembic `0021`) and create a new branch named:
   `feat/onboard-3-cuisines-and-household-profile-json`
2. NEVER commit or push directly to `main`.
3. Implement ONLY `ONBOARD-3` (do NOT rebuild `OnboardingPage.tsx` yet — `ONBOARD-4` wires the new wizard onto these APIs!).
4. Create Alembic `0022_household_profile_json.py` (`down_revision = "0021"`) adding `profile_json` (`JSONB`) and `profile_updated_at` (`DateTime`) to `households`, and verify upgrade/downgrade round-trip cleanly.
5. Implement curated `CUISINE_CATALOG` (`GET /api/v1/households/cuisines`, `preferred_cuisines` in `settings_json`), the hybrid `HouseholdProfile` Pydantic contract (`deterministic` code-compiled facts + `llm_brief` synthesized via `LLMProvider` with deterministic fallback on LLM error!), `GET /api/v1/households/profile`, `POST /api/v1/households/profile/generate` (wrapped in `interactive_llm_priority`), register `"HouseholdProfileBrief"` in both `backend/app/core/deps.py` (`default_llm_fixtures`) and `backend/tests/conftest.py`, integrate `HouseholdProfile` + `preferred_cuisines` cleanly into Stage 2/3 of `backend/app/planner/engine.py` WITHOUT weakening any deterministic safety/allergen/appliance guards, and add Preferred Cuisines + Household Profile viewer/Rebuild card on `SettingsPage.tsx`.
6. Export `frontend/src/api/openapi.json`, run `npm run gen:api-types`, keep all tests 100% offline, and pass EVERY quality gate in `AGENTS.md` (including `scripts/run_e2e.sh` 31/31 green!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query in `profile.py` and `households/` filters strictly by `household_id` from `AuthContext`.
- [ ] `load_fresh_household_profile()` always refreshes `deterministic` facts directly from canonical DB tables so allergies/people/appliances can never go stale, and all Stage 1 / Stage 4 hard allergen exclusions remain 100% enforced.
- [ ] `POST /profile/generate` degrades gracefully (`brief_source="fallback"`) when the LLM fails or times out (never 500!).
- [ ] `"HouseholdProfileBrief"` fixture is registered in both `deps.py` and `conftest.py`.
- [ ] Settings Household Profile JSON viewer has zero `390px` horizontal overflow; Alembic `0022` upgrades/downgrades cleanly (`0021` <-> `0022`); all CI & 31/31 E2E gates pass.

## Pull Request Output
1. Push branch `feat/onboard-3-cuisines-and-household-profile-json` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: HouseholdProfile schema summary, planner prompt integration notes, migration verification, and all quality gate results.
```

---

## Prompt 4 — Launch `ONBOARD-4` (Run After `ONBOARD-3` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-4
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-4` defined in:
- Spec: `docs/specs/onboard-4-onboarding-v2-wizard-and-launch-screen.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`
3. `docs/specs/onboard-4-onboarding-v2-wizard-and-launch-screen.md` (authoritative scope, 5-step UX, animated launch sequence, and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `ONBOARD-3` is merged, at Alembic `0022`) and create a new branch named:
   `feat/onboard-4-onboarding-v2-wizard-and-launch`
2. NEVER commit or push directly to `main`.
3. **Frontend & E2E only:** Zero backend edits and zero Alembic migrations.
4. Rebuild `/onboarding` (`OnboardingPage.tsx` + clean modular sub-components under `frontend/src/components/onboarding/`) into the new 5-step flow:
   - Step 1: Define Household (family member count/rows with Adult vs Kid pre-filling user as Adult #1, optional appliances chip grid, default dinner nights Mon–Fri)
   - Step 2: Allergies & Preferences (required allergy gate with fast `No known allergies` + per-member allergies with optional kitchen-wide block toggle + optional per-member likes/dislikes)
   - Step 3: Favorite Meals *(Optional)* (preferred cuisine chips, food-blog root domains, recipe URLs to scrape, manual favorite meal descriptions)
   - Step 4: Staples *(Optional)* (`Always in my pantry` pre-seeded categorized chips with 1-click `Select all standard basics` + `Buy regularly` weekly staples)
   - Step 5: Stores (ZIP discovery via `/api/v1/households/stores/discover` showing real store logos + capability badges + custom store entry)
   - Launch Screen: Transparent animated progress screen running `POST /profile/generate` -> `POST /deals/refresh` (best-effort) -> `POST /meal-plans/generate` -> live enrichment polling (`X of N recipes ready` with dish titles ticking green!) -> `POST /shopping-lists/generate` -> navigate to `/` (with a clean `Continue to This Week now` escape valve so users are never stuck!).
5. Update `frontend/src/tests/onboarding_and_staples.test.tsx` and `frontend/e2e/01-onboarding-and-auth.spec.ts` to cover all 5 steps + animated launch landing with a populated sample week AND shopping list.
6. Run EVERY quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh` twice back-to-back verifying all 31/31 Playwright E2E tests pass cleanly with zero `390px` mobile horizontal overflow!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero backend changes and zero Alembic migrations.
- [ ] All toggle chips expose `aria-pressed`; animations respect `prefers-reduced-motion`; zero horizontal scroll at `390px` across all 5 steps and the launch screen.
- [ ] Re-visiting or reloading `/onboarding` hydrates existing household data cleanly without duplicating people or stores.
- [ ] Launch screen handles partial failures (e.g., deals error or slow enrichment) gracefully via the `Continue to This Week now` button without crashing.
- [ ] All Vitest tests and all 31/31 Playwright E2E tests (`scripts/run_e2e.sh`) pass twice back-to-back with zero flakes; zero secrets/artifacts committed.

## Pull Request Output
1. Push branch `feat/onboard-4-onboarding-v2-wizard-and-launch` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: walkthrough of the 5-step onboarding wizard & animated launch sequence, mobile `390px` check, and all quality gate + E2E results.
```

---

## Prompt 5 — Launch `ONBOARD-5` (Run After `ONBOARD-4` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-5
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-5` defined in:
- Spec: `docs/specs/onboard-5-onboarding-ux-polish.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/onboard-5-onboarding-ux-polish.md` (authoritative scope and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER `ONBOARD-4` is merged!) and create a new branch named:
   `feat/onboard-5-onboarding-ux-polish`
2. NEVER commit or push directly to `main`.
3. **Frontend & E2E only:** Zero backend edits and zero Alembic migrations.
4. Implement all five UX polish items strictly as specified:
   - **AllergiesStep & OnboardingStepper:** Rename step heading to `Allergies and Likes` (stepper label `Allergies & Likes`), and visually separate `Allergies` from `Likes & Dislikes` into two distinct bordered sub-sections inside each family member card.
   - **FavoriteMealsStep:** Rename `Recipe URLs to scrape` to `Recipe URLs`, and replace the `<textarea>` with a growing URL list (single-line input + `Add` button, inline `http(s)://` validation, batch paste support, per-item `X` remove button, and auto-including any valid typed URL on `Save & Continue`).
   - **StaplesStep:** Replace pill-chip tab buttons with an unmistakable attached folder-tab + bordered `role="tabpanel"` container showing live selected counts per tab (`Always in my pantry` vs `Buy regularly`).
   - **OnboardingLaunchScreen:** Remove the 25-second premature `Continue to This Week now` timer so users cannot skip ahead during normal active generation; keep `Continue to This Week now` strictly for real error, failed-recipe, or allergy-blocked-week halt states.
   - **WeeklyPlanSection (`Plan My Week` / `Regenerate Week`):** Replace `PlanningSkeleton` with the same animated step-by-step progress card style (`role="status"` + `aria-label="Planning this week"`) showing live stage 1 (`Planning your weekly lineup`) and stage 2 (`Writing full recipes & matching dish photos` with live `X of N ready` counter and meal titles ticking green) while a user-triggered generation is running and enriching, revealing the cards automatically when `pending === 0` (while keeping initial-load pending cards and single-slot Reroll inline!).
5. Update `frontend/src/tests/onboarding_and_staples.test.tsx`, `frontend/src/tests/planner.test.tsx`, and `frontend/e2e/01-onboarding-and-auth.spec.ts`, keep all tests 100% offline, and run EVERY quality gate in `AGENTS.md` (including `scripts/run_e2e.sh` verifying all 31/31 Playwright E2E tests pass cleanly with zero `390px` horizontal overflow!).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero backend changes and zero Alembic migrations.
- [ ] Zero occurrences of `"to scrape"` remain in `FavoriteMealsStep.tsx`; growing URL list adds/removes/submits cleanly.
- [ ] `StaplesStep.tsx` uses a visually unmistakable attached tablist + `role="tabpanel"` container (not `chipClass` pills!) with live per-tab selection counts.
- [ ] `OnboardingLaunchScreen.tsx` has no premature timeout revealing `Continue to This Week now` during active normal generation, while still showing it on failed/error/blocked-week states.
- [ ] `WeeklyPlanSection.tsx` uses the matching animated step-by-step progress screen (`role="status"`, `aria-label="Planning this week"`) for `Plan My Week` and `Regenerate Week`, reveals cards cleanly when `pending === 0`, and preserves inline pending-card rendering on direct page loads and single-slot Rerolls.
- [ ] Mobile `390px` has zero horizontal overflow across all 5 steps and This Week; all Vitest and 31/31 Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/onboard-5-onboarding-ux-polish` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of the 5 UX polish improvements and all quality gate + E2E results.
```

---

## Prompt 6 — Launch `ONBOARD-6` (Conversational Interview Onboarding Wizard & Two-Tier Taste Discovery — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-6
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-6` defined in:
- Spec: `docs/specs/onboard-6-conversational-interview-wizard.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/onboard-6-conversational-interview-wizard.md` (authoritative 5-step interview design, Tier 1 + Tier 2 Step 3 spec, and test update requirements)
3. `frontend/src/pages/OnboardingPage.tsx` and `frontend/src/components/onboarding/`

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/onboard-6-conversational-interview-wizard`
2. NEVER commit or push directly to `main`.
3. **Frontend & E2E only:** Zero `backend/app/` edits, zero `extension/` edits, zero Alembic migrations.
4. Implement the full conversational interview redesign cleanly across all 5 steps:
   - **Wizard Header & Stepper:** Reassuring 1-minute subtitle and concise interview step labels (`Household`, `Allergies`, `Dinner Tastes`, `Staples`, `Stores`), preserving `UX6-E` `sessionStorage` draft recovery and `POLISH-7` smooth directional slides (`±36px`, `340ms`).
   - **Step 1 (`HouseholdStep`):** *"Who's around the dinner table?"* — focus on family members + cooking nights; keep essential appliances assumed and tuck extra appliances behind an expandable `SmoothDisclosure`.
   - **Step 2 (`AllergiesStep`):** *"Any food allergies we should watch out for?"* — prominent 2-choice start (`No known food allergies` 1-tap fast path confirming `allergies_confirmed_at` vs. `Yes — let's set allergies` revealing allergen cards); remove `Likes & Dislikes` inputs from onboarding while preserving any existing DB `likes`/`dislikes` untouched on re-entry!
   - **Step 3 (`FavoriteMealsStep`):** *"What does your family enjoy for dinner?"* — Two-Tier design:
     - **Tier 1 (Weeknight Vibe):** 3 descriptive Overall Meal Style cards (`Flexible & Comfort-Friendly`, `Balanced Everyday`, `Health-Forward & Whole-Food`) + non-mutually-exclusive multi-select **Weeknight Priorities** (`Quick weeknights ≤ 30 min` updating planned Mon–Fri schedule `max_active_minutes: 30`, `High-Protein`, `Veggie-Forward`, `Whole / Minimally Processed`, `Lighter / Lower-Carb`, `Budget-Friendly`, and `Kid-Friendly Forks` auto-checked if kids were added in Step 1).
     - **Tier 2 (Cuisine & Food Types):** All 14 curated cuisines with live counter and gentle inline nudge requiring `>= 1` cuisine (or custom favorite) on `Save & Continue` — **NO "Surprise me" button!**
     - **Collapsed Optional Imports (`SmoothDisclosure`):** Tuck Quick Standbys, Recipe URLs, Favorite Food Blogs, and Manual Favorite Meals behind `+ Already have favorite recipes or food blogs? (optional)`.
   - **Step 4 (`StaplesStep`):** *"What basics do you already keep on hand?"* — open with 2 clean 1-tap preset cards (`Standard Pantry Basics` pre-selected + optional `Common Weekly Regulars`), tucking the full 60+ item tabbed picker behind `Fine-tune individual items ({N} selected)`.
   - **Step 5 (`StoresStep`):** *"Where do you like to grocery shop?"* — warm conversational copy preserving ZIP lookup, real store logos, draft recovery, and launch screen.
5. Update `frontend/e2e/01-onboarding-and-auth.spec.ts` and `frontend/src/tests/onboarding_and_staples.test.tsx` cleanly, and run EVERY quality gate in `AGENTS.md` (`lint`, `typecheck`, `test`, `build`, and offline `scripts/run_e2e.sh`).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified; zero DB migrations.
- [ ] Step 2 removes Likes/Dislikes inputs from onboarding, keeps the mandatory allergy safety gate intact, and never wipes existing `likes`/`dislikes` stored in Settings.
- [ ] Step 3 implements Tier 1 (Meal Style + multi-select Weeknight Priorities wired to `health_focus`, `nutrition_goals`, `enable_kid_forks`, and Mon–Fri `30m` schedule when toggled) + Tier 2 (14 cuisines with gentle bias nudge, zero `"Surprise me"` button) + collapsed power-user imports (`SmoothDisclosure`).
- [ ] Step 4 leads with `Standard Pantry Basics` (pre-checked) + `Common Weekly Regulars` presets synced cleanly with the collapsed `Fine-tune individual items` panel.
- [ ] All Vitest and offline Playwright E2E tests pass 100% green on desktop and mobile (`375px` & `390px`, Light & Dark, zero horizontal overflow).

## Pull Request Output
1. Push branch `feat/onboard-6-conversational-interview-wizard` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: concise walkthrough of the 5-step interview redesign, Step 3 Tier 1/Tier 2 backend field mapping, updated tests, and quality gate + E2E results.
```

---

## Prompt 7 — Launch `ONBOARD-7` (Curated 25-Blog Food Directory with Descriptions in Onboarding & Settings — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-7
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-7` defined in:
- Spec: `docs/specs/onboard-7-curated-food-blog-directory.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, OpenAPI typegen requirement, and required quality gates)
2. `docs/specs/onboard-7-curated-food-blog-directory.md` (authoritative 25-blog catalog, smart recommendation rules, and Onboarding + Settings placement)
3. `backend/app/households/presets.py`, `backend/app/households/router.py`, `frontend/src/components/onboarding/FavoriteMealsStep.tsx`, and `frontend/src/pages/SettingsPage.tsx`

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/onboard-7-curated-food-blog-directory`
2. NEVER commit or push directly to `main`.
3. **Zero DB migrations, zero LLM prompt edits, 100% offline (no GPU Outpost needed).**
4. Implement all pieces cleanly:
   - **Backend Catalog (`backend/app/households/`):** Add `RecipeSitePresetOut` (`schemas.py`), all 25 curated blogs across 6 themes in `RECIPE_SITE_CATALOG` (`presets.py`, keeping all 6 prior blogs including `sallysbakingaddiction.com` plus 19 dinner-focused blogs with 1-sentence descriptions + vibe/cuisine tags), and `GET /api/v1/households/recipe-sites` (`router.py`).
   - **OpenAPI Sync:** Regenerate `frontend/src/api/openapi.json` (if tracked) and run `npm run gen:api-types` so frontend types stay 100% in sync with backend Pydantic schemas.
   - **Shared `<RecipeSitePicker />` (`frontend/src/components/RecipeSitePicker.tsx`):** Crisp selectable blog cards (Name, quiet domain, theme pill, checkmark, 1-sentence description), smart recommendation ranking matched to household vibes & cuisines, category filter pills (`Quick & Easy`, `Healthy & Whole-Food`, `Kid-Friendly & Budget`, `Comfort & Chef-Tested`, `Asian & Pacific`, `Mediterranean, Latin & Indian`), and custom domain input.
   - **Onboarding Step 3 (`FavoriteMealsStep.tsx`):** Render `Food blogs for inspiration (optional)` **directly visible right below Tier 2 (Cuisines)** showing 6 smart-matched cards + `Browse all 25 blogs by theme` expandable directory, keeping Recipe URLs / Standbys / Manual Favorite Meals tucked in the collapsed specific-recipes disclosure.
   - **Settings (`SettingsPage.tsx`):** Upgrade `Favorite Food Blogs` to use `<RecipeSitePicker mode="settings" />` (defaulting to a concise Recommended view with 1-tap category filters to browse all 25, preserving `Favorite food blog domain` + `Add Blog`, and wired cleanly into `UX6-E` dirty tracking).
5. Update `frontend/src/tests/onboarding_and_staples.test.tsx`, `frontend/e2e/01-onboarding-and-auth.spec.ts`, and add backend pytest coverage for `/api/v1/households/recipe-sites`.
6. Run EVERY quality gate in `AGENTS.md`:
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`
   - `frontend/`: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero Alembic migrations; zero LLM prompt/schema edits; zero hardcoded secrets or personal data.
- [ ] `GET /api/v1/households/recipe-sites` returns all 25 unique blogs across all 6 categories with clear 1-sentence descriptions, and OpenAPI TypeScript types are regenerated cleanly.
- [ ] On Onboarding Step 3, 6 smart-matched descriptive blog cards appear directly below Cuisines (updating dynamically as Vibe/Cuisines are toggled, keeping selected blogs visible) with `Browse all 25 blogs by theme` right underneath.
- [ ] Settings → `Favorite Food Blogs` renders the same descriptive card browser with category filters, dirty-state tracking, and custom domain entry.
- [ ] All backend, frontend, and offline Playwright E2E tests pass 100% green on desktop and mobile (`375px` & `390px`, Light & Dark, zero horizontal overflow).

## Pull Request Output
1. Push branch `feat/onboard-7-curated-food-blog-directory` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of the 25-blog catalog, Onboarding Step 3 & Settings integration, new tests, and quality gate + E2E results.
```

---

## Prompt 8 — Launch `ONBOARD-8` (Prune Non-Existent Stores on Onboarding ZIP Change — Devin Lite)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-8
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-8` defined in:
- Spec: `docs/specs/onboard-8-prune-stale-stores-on-zip-change.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/onboard-8-prune-stale-stores-on-zip-change.md` (exact bug root cause, behavior, and test cases)
3. `frontend/src/components/onboarding/StoresStep.tsx`

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `fix/onboard-8-prune-stale-stores-on-zip-change`
2. NEVER commit or push directly to `main`.
3. **Frontend-only bugfix:** Zero backend edits, zero DB migrations, 100% offline.
4. Separate explicitly user-typed custom stores from hydrated DB stores, and whenever `debouncedZip` changes to a different valid 5-digit ZIP and discovery succeeds, prune any non-existent discovered/hydrated stores out of `selected` and visible chips (keeping matching stores in the new ZIP + explicitly added custom stores, never pruning on error/loading or same-ZIP Back/Continue). Pass `slug={store.slug}` to `<StoreEmblem>` on custom chips.
5. Add all 3 Vitest regression tests specified in Section 4 (`frontend/src/tests/onboarding_and_staples.test.tsx`) and run EVERY quality gate in `AGENTS.md` (`lint`, `typecheck`, `test`, `build`, and offline `scripts/run_e2e.sh`).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero backend/extension edits; zero migrations.
- [ ] Changing ZIP removes non-existent discovered and previously hydrated stores from both `selected` and rendered chips (zero logo-less stale chips), while retaining stores available in the new ZIP and explicitly typed custom stores.
- [ ] Same-ZIP Back/Continue draft preservation still works cleanly.
- [ ] All Vitest and offline Playwright E2E tests pass 100% green.

## Pull Request Output
1. Push branch `fix/onboard-8-prune-stale-stores-on-zip-change` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of the stale-store pruning fix, new Vitest tests, and quality gate + E2E results.
```

---

## Prompt 9 — Launch `ONBOARD-10` (Run After `ONBOARD-9` Is Merged — Step 3 Taste Carousel Mini-Wizard & `401` Session Recovery — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-10
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-10` defined in:
- Spec: `docs/specs/onboard-10-step3-taste-carousel-and-401-recovery.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/onboard-10-step3-taste-carousel-and-401-recovery.md` (authoritative 4-pane Step 3 carousel design, `401` session recovery spec, and test updates)
3. `frontend/src/components/onboarding/FavoriteMealsStep.tsx`, `frontend/src/api/client.ts`, `frontend/src/auth/AuthContext.tsx`, and `frontend/src/auth/LoginPage.tsx`

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (AFTER Step 2's Allergies toggle PR is merged!) and create a new branch named:
   `feat/onboard-10-step3-carousel-and-session-401-recovery`
2. NEVER commit or push directly to `main`.
3. **Frontend & E2E only:** Zero `backend/app/` or `extension/` edits, zero DB migrations, zero new npm carousel packages (use SupperGrid's existing pure-CSS directional slide transitions!).
4. Implement both parts cleanly:
   - **Step 3 Four-Pane Mini-Wizard Carousel (`FavoriteMealsStep.tsx` + `wizardDraft.ts`):**
     - Split Step 3 into 4 crisp, single-question panes with a compact clickable progress strip (`1. Style · 2. Priorities · 3. Cuisines · 4. Blogs`) and directional horizontal slide transitions (`±36px`, `340ms`, `0ms` under reduced motion):
       1. **Pane 1 (Overall Meal Style):** 3 descriptive radio cards; clicking a card highlights it and smoothly auto-advances to Pane 2 after `220ms` (`0ms` reduced motion, guarded against double-advance!), while footer `Next` also advances cleanly.
       2. **Pane 2 (Weeknight Priorities):** Multi-select priority chips (never auto-advances; footer `Next`).
       3. **Pane 3 (Cuisines):** 14 cuisine chips with live counter and guided `>= 1` cuisine nudge on `Next` (no `"Surprise me"` button).
       4. **Pane 4 (Food Blogs & Optional Recipes):** 6 smart-matched `<RecipeSitePicker mode="onboarding" />` cards + `Browse all 25 blogs by theme` + collapsed specific-recipe imports; footer right button becomes `Save & Continue`.
     - Unified `OnboardingStepFooter`: `Back` steps back a sub-pane on Panes 2–4 (and back to Step 2 on Pane 1); persist `subStep` in `wizardDraft.ts`.
   - **Global Stale-Session `401` Recovery (`client.ts`, `AuthContext.tsx`, `LoginPage.tsx`):**
     - Add an `openapi-fetch` `onResponse` middleware catching unexpected `401` responses on protected endpoints (explicitly ignoring `/api/v1/auth/me`, `/login`, `/register`, `/logout`), clearing the stale `['session']` query cache idempotently, and redirecting cleanly to `/login` with a calm `"Your session expired — please sign in again."` banner.
5. Update `frontend/e2e/01-onboarding-and-auth.spec.ts` and `frontend/src/tests/onboarding_and_staples.test.tsx` (adding unit tests for Pane 1 auto-advance, sub-step Back/reload recovery, and `401` session expiration redirect), and run EVERY quality gate in `AGENTS.md` (`lint`, `typecheck`, `test`, `build`, and offline `scripts/run_e2e.sh`).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero backend/extension edits, zero migrations, zero third-party carousel dependencies.
- [ ] All 4 panes of Step 3 glide smoothly (`±36px`, `340ms`), fit cleanly without horizontal overflow at `375px` & `390px` (Light & Dark), and preserve full Step 3 saving + draft recovery.
- [ ] An unexpected `401` on a protected endpoint clears stale session and redirects to `/login` with the session-expired notice, without breaking initial signed-out `/auth/me` or wrong-password `/auth/login` flows.
- [ ] All Vitest and offline Playwright E2E tests pass 100% green on desktop and mobile.

## Pull Request Output
1. Push branch `feat/onboard-10-step3-carousel-and-session-401-recovery` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of the 4-pane Step 3 carousel mini-wizard, `401` session-expiration recovery, updated tests, and quality gate + E2E results.
```

---

## Prompt 8 — Launch `ONBOARD-8` (Onboarding UX Refinements: Direct Appliance Pills, Allergy Screen Cleanup & Unified Food Blog Expander)

```markdown
Repository: babcoccl/grubgrid
Spec ID: ONBOARD-8
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `ONBOARD-8` defined in:
- Spec: `docs/specs/onboard-8-onboarding-ux-refinements.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/onboard-8-onboarding-ux-refinements.md` (authoritative scope, layout details, data-preservation invariants, and test updates)
3. `frontend/src/components/onboarding/HouseholdStep.tsx`, `frontend/src/components/onboarding/AllergiesStep.tsx`, `frontend/src/components/onboarding/wizardDraft.ts`, and `frontend/src/components/RecipeSitePicker.tsx`

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/onboard-8-onboarding-ux-refinements`
2. NEVER commit or push directly to `main`.
3. **Frontend & E2E only:** Zero `backend/app/` edits, zero `extension/` edits, zero OpenAPI/schema edits, zero Alembic migrations, and do NOT modify `SettingsPage.tsx` or `RecipeSitePicker` `mode="settings"`.
4. Implement all three UX refinements strictly as specified:
   - **Step 1 (`HouseholdStep.tsx`):** Remove the `Add extra appliances` dropdown, `SmoothDisclosure`, `"Standard kitchen assumed..."` text, and duplicate removable extra-pills row; render all catalog appliances directly in one `role="group" aria-label="Kitchen appliances"` pill group with the 4 standard basics (`oven`, `stovetop`, `sheet_pan`, `microwave`) pre-selected by default.
   - **Step 2 (`AllergiesStep.tsx`, `wizardDraft.ts`):** Remove `Kitchen-wide dietary note` from onboarding completely (kept in Settings only), render `Kitchen-wide allergies (optional)` full-width, remove `notes` from `WizardDraft['allergies']`, and **omit `dietary_notes` from Step 2's `PATCH /api/v1/households/current` payload** so any existing `dietary_notes` saved in Settings are never overwritten on re-entry!
   - **Step 3 (`RecipeSitePicker.tsx`, `mode="onboarding"` only):** Unify the split `"Recommended food blogs"` + `"Browse all 25 blogs by theme"` sections into a single food blog picker with theme filter chips (`All` default + 6 themes) always visible at the top, smart-sorted by the user's vibe & cuisine picks, showing **Row 1 (2 cards)** by default, `<SmoothDisclosure>` directly beneath Row 1 holding the remaining filtered cards + custom blog domain form (`yourfavoriteblog.com`), a bottom `Show more (N more)` / `Show less` expander button below `<SmoothDisclosure>`, and removable `Selected food blogs` pills for any selected domains not currently visible as cards.
5. Update `frontend/src/tests/onboarding_and_staples.test.tsx` (including a regression test verifying existing `dietary_notes` from Settings stay untouched through both Step 2 save paths) and `frontend/e2e/01-onboarding-and-auth.spec.ts`.
6. Run EVERY applicable quality gate in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/`, `extension/`, or `SettingsPage.tsx` were modified; `RecipeSitePicker` `mode="settings"` is unchanged.
- [ ] Step 1 renders all appliances directly as toggle pills with zero dropdowns or duplicate pills.
- [ ] Step 2 has zero dietary-note input and omits `dietary_notes` from `PATCH /api/v1/households/current` so Settings `dietary_notes` are never wiped.
- [ ] Step 3 unified `Food blogs` picker shows top filter chips (`All` + 6 themes), 2 smart-sorted cards in Row 1, seamless `<SmoothDisclosure>` below Row 1 with remaining cards + custom blog input, bottom `Show more` / `Show less` button, and removable pills for hidden/custom selections.
- [ ] All Vitest and offline Playwright E2E tests pass 100% green on desktop and mobile (`375px` & `390px`, Light & Dark, zero horizontal overflow).

## Pull Request Output
1. Push branch `feat/onboard-8-onboarding-ux-refinements` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of the 3 onboarding UX refinements, updated unit/E2E tests, and all quality gate + E2E results.
```
