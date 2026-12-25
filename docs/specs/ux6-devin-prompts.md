# UX6 Mobile Usability Sprint — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** `QA-4` (`docs/qa/qa-4-mobile-ux-audit-report.md`) merged to `main` (Alembic `0022`).  
> **Execution Rule:** Run **`UX6-A` → `UX6-B` → `UX6-C` → `UX6-D` → `UX6-E`** strictly one PR at a time, merging each approved PR into `main` before launching the next so every PR starts cleanly off latest `main` with zero merge conflicts.  
> **All 5 PRs:** 100% frontend-only, zero DB migrations, zero LLM prompt/schema edits, **Devin Lite**, **No Outpost needed** (100% offline Vitest + Playwright `scripts/run_e2e.sh`).

| Order | Spec ID | Spec File | Branch | Model Mode | Outpost Required? |
|---|---|---|---|---|---|
| **1** | `UX6-A` | `docs/specs/ux6-a-numeric-steppers-and-input-validation.md` | `feat/ux6-a-numeric-steppers-and-validation` | **Lite** | No *(offline frontend + E2E)* |
| **2** | `UX6-B` | `docs/specs/ux6-b-mobile-inputs-header-and-safety.md` | `feat/ux6-b-mobile-inputs-header-and-safety` | **Lite** | No *(offline frontend + E2E)* |
| **3** | `UX6-C` | `docs/specs/ux6-c-mobile-shopping-deals-wrapping-and-photos.md` | `feat/ux6-c-mobile-shopping-wrapping-and-photos` | **Lite** | No *(offline frontend + E2E)* |
| **4** | `UX6-D` | `docs/specs/ux6-d-this-week-tonight-cooking-and-library-ux.md` | `feat/ux6-d-this-week-cooking-and-library-ux` | **Lite** | No *(offline frontend + E2E)* |
| **5** | `UX6-E` | `docs/specs/ux6-e-settings-navigation-and-onboarding-recovery.md` | `feat/ux6-e-settings-nav-and-onboarding-recovery` | **Lite** | No *(offline frontend + E2E)* |
| **6** | `UX6-F` | `docs/specs/ux6-f-welcome-easter-egg-overlay.md` | `feat/ux6-f-welcome-easter-egg-overlay` | **Devin SWE 2.1+** | No *(offline backend + frontend + E2E)* |

---

## Prompt 1 — Launch `UX6-A` (Numeric Drafts, Dinner-Count Steppers & Safe Input Validation)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX6-A
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX6-A` defined in:
- Spec: `docs/specs/ux6-a-numeric-steppers-and-input-validation.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux6-a-numeric-steppers-and-input-validation.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-4-mobile-ux-audit-report.md` (findings `UX-F01` and `UX-F03` + Section 3 table)

## Branch & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/ux6-a-numeric-steppers-and-validation`
2. NEVER commit directly to `main`.
3. Stay strictly within `UX6-A` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations).
4. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh` (verify all existing tests + new mobile input assertions pass cleanly)

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] Both `Dinners per week (1–7)` (`SettingsPage.tsx`) and `Dinners this week` (`WeeklyPlanSection.tsx`) use `IntegerStepper` with `>= 44×44` `−`/`+` buttons, clean empty-draft editing (`5` → clear → `4` yields `4`, never `04` or `7`), and preserve explicit day exceptions (e.g., Tuesday `Eat Out`) during count changes.
- [ ] Malformed numeric entries (`"abc"`, `"-3.5"`) in `MealEditor`, `StaplesPage`, `ShoppingPage`, and `RoutinesManager` show inline errors and trigger zero API writes, while intentional blank clears still send `null` and fractions/decimals work cleanly.
- [ ] Settings ZIP rejects malformed non-5-digit values while preserving leading zeros (`"04101"`) and blank clears.
- [ ] Zero hardcoded secrets, personal data, LAN IPs, or unscoped refactors.

## Pull Request Output
1. Push branch `feat/ux6-a-numeric-steppers-and-validation` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: concise summary of `UX-F01` & `UX-F03` fixes, new unit tests added, and quality gate + E2E results.
```

---

## Prompt 2 — Launch `UX6-B` (Run After `UX6-A` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX6-B
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX6-B` defined in:
- Spec: `docs/specs/ux6-b-mobile-inputs-header-and-safety.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux6-b-mobile-inputs-header-and-safety.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-4-mobile-ux-audit-report.md` (findings `UX-F04`, `UX-F05`, `UX-F07`, `UX-F13`, `UX-F16`)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX6-A` is merged!) and create a new branch named:
   `feat/ux6-b-mobile-inputs-header-and-safety`
2. NEVER commit directly to `main`.
3. Stay strictly within `UX6-B` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations).
4. Update the affected E2E/unit test selectors cleanly as documented in Section 3 of the spec (`Settings → Account & Appearance` theme toggle on mobile, `Regenerate Week` inline confirm, and People `Delete` confirm).
5. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] Every editable `<input>`, `<select>`, and `<textarea>` renders at `>= 16px` (`text-base`) on `< 640px` mobile viewports; light-mode `.btn-primary` meets `>= 4.5:1` contrast (`bg-emerald-700 text-white`).
- [ ] Mobile top header holds only Brand + `Deals` & `Insights` (comfortable targets, zero direct `Sign out`), while `Settings → Account & Appearance` provides Theme toggle + confirmed Sign out; subtle contextual links to Deals (`/shopping`) and Insights (`/`).
- [ ] Household member `Delete` and existing-week `Regenerate Week` require inline confirmation while first-time `Plan My Week` remains 1-tap.
- [ ] `FavoriteMealsStep` with 3 long URLs keeps the `Add` button 100% inside a `375px` viewport with `>= 44×44` remove buttons; `MealEditor` gives ingredient names a full row on mobile.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/ux6-b-mobile-inputs-header-and-safety` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of mobile typography/contrast/header/confirmation/clipping fixes, E2E test updates, and quality gate results.
```

---

## Prompt 3 — Launch `UX6-C` (Run After `UX6-B` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX6-C
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX6-C` defined in:
- Spec: `docs/specs/ux6-c-mobile-shopping-deals-wrapping-and-photos.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux6-c-mobile-shopping-deals-wrapping-and-photos.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-4-mobile-ux-audit-report.md` (findings `UX-F02`, `UX-F06`, `UX-F14`, `UX-F15`)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX6-B` is merged!) and create a new branch named:
   `feat/ux6-c-mobile-shopping-wrapping-and-photos`
2. NEVER commit directly to `main`.
3. Stay strictly within `UX6-C` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, no separate "Shop Mode" toggle).
4. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh` (including new `@mobile` check verifying shopping row controls never clip off `375px`/`390px` screens)

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] Shopping rows use the 2-row mobile layout (`>= 48px` full-row check-off target on Row 1, wrapping actions on Row 2 with zero off-screen clipping on `375px`/`390px` even with saved product links), preserve scroll stability across check-offs, and show a reachable floating `Undo` bar above the bottom nav when dismissing an item.
- [ ] `Already at home` toggle, `Restore` buttons, and Deals store pills / `Add to List` buttons have comfortable mobile hit targets (`>= 40px`).
- [ ] Long unbroken tokens in meal titles, ingredients, shopping items, and store names wrap cleanly (`min-w-0` + `[overflow-wrap:anywhere]`) without clipping.
- [ ] Failed cached recipe photos render an in-flow placeholder in `MealDetailPage` so `Try another photo` / `Upload` / `Remove` never overlap the recipe title.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/ux6-c-mobile-shopping-wrapping-and-photos` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of shopping row redesign, Undo snackbar, Deals/wrapping/photo-fallback fixes, and quality gate + E2E results.
```

---

## Prompt 4 — Launch `UX6-D` (Run After `UX6-C` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX6-D
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX6-D` defined in:
- Spec: `docs/specs/ux6-d-this-week-tonight-cooking-and-library-ux.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux6-d-this-week-tonight-cooking-and-library-ux.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-4-mobile-ux-audit-report.md` (findings `UX-F10`, `UX-F11`, `UX-F12`, `UX-F17`, `UX-F18`)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX6-C` is merged!) and create a new branch named:
   `feat/ux6-d-this-week-cooking-and-library-ux`
2. NEVER commit directly to `main`.
3. Stay strictly within `UX6-D` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations; keep all planned dinner cards visible—do NOT collapse the week behind an accordion—and keep `MealDetailPage` read-first without a full-screen modal Cook Mode).
4. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] This Week compacts the mobile top header/controls so the first dinner begins visibly higher on load, adds the `Tonight` highlight badge + `Jump to Tonight` pill when today is in the current week, and scrolls `WeekGenerationProgress` into view on regeneration.
- [ ] `Reroll` and `More reroll options` are cleanly separated (`gap-2`, `min-h-10`); `NewMealRatioSlider` has a larger touch hit area + `0%`/`50%`/`100%` quick presets; child lunch tabs are `>= 40px` tall, repeat the selected child's name on Save, and link to `/staples?tab=routines`.
- [ ] `MealDetailPage` adds `Jump to Ingredients & Steps`, enlarges the `Back` link, and supports tap-to-check ingredients & steps persisted in `localStorage` keyed by `(meal.id, meal.updated_at)` with `Reset checklist`.
- [ ] `MealsPage` collapses quick-add examples behind `Show examples` when the household already has meals (keeping them expanded on empty libraries), puts Search (with clear `×`) first, and `InsightsPage` enlarges period & add-day buttons.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/ux6-d-this-week-cooking-and-library-ux` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of This Week / Tonight / touch-precision / cooking-checklist / library improvements and quality gate + E2E results.
```

---

## Prompt 5 — Launch `UX6-E` (Run After `UX6-D` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX6-E
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX6-E` defined in:
- Spec: `docs/specs/ux6-e-settings-navigation-and-onboarding-recovery.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux6-e-settings-navigation-and-onboarding-recovery.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-4-mobile-ux-audit-report.md` (findings `UX-F08` and `UX-F09`)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX6-D` is merged!) and create a new branch named:
   `feat/ux6-e-settings-nav-and-onboarding-recovery`
2. NEVER commit directly to `main`.
3. Stay strictly within `UX6-E` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations).
4. **IMPORTANT:** Keep `<BrowserRouter>` in `frontend/src/main.tsx` (do NOT use React Router `useBlocker`); use the lightweight `UnsavedChangesContext` + `AppShell` nav-click interception + `beforeunload` pattern specified in Section 2.1.
5. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] `SettingsPage` keeps all sections mounted in the DOM, adds the sticky 6-section jump bar with unsaved indicators, sticky unsaved-changes jump bar, announced per-section `Saved` status, and `"Leave without saving?"` navigation guard (while keeping Allergy Confirmation separate!).
- [ ] `OnboardingPage` pins a clean sticky Back / Continue footer (`OnboardingStepFooter`) above the mobile bottom nav on Steps 1–5 and preserves non-sensitive in-tab step drafts + last incomplete step in `sessionStorage` (cleared on launch completion and `logout()`, and never bypassing Step 2 allergy confirmation!).
- [ ] All Vitest and offline Playwright E2E tests pass cleanly at desktop and mobile (`390px`, zero horizontal overflow).

## Pull Request Output
1. Push branch `feat/ux6-e-settings-nav-and-onboarding-recovery` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of Settings navigation/dirty-state guard and Onboarding sticky footer/draft recovery, new tests, and quality gate + E2E results.
```

---

## Prompt 6 — Launch `UX6-F` (Env-Driven Evergreen Warm-Kitchen Welcome Easter Egg Overlay — Devin SWE 2.1+)

```markdown
Repository: babcoccl/grubgrid
Spec ID: UX6-F
Model: Devin SWE 2.1+
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `UX6-F` defined in:
- Spec: `docs/specs/ux6-f-welcome-easter-egg-overlay.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, OpenAPI typegen rule, and required quality gates)
2. `docs/specs/ux6-f-welcome-easter-egg-overlay.md` (authoritative backend config/schema + evergreen warm-kitchen overlay requirements)
3. `docs/adr/0010-warm-kitchen-editorial-design-system.md`

## Branch & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/ux6-f-welcome-easter-egg-overlay`
2. NEVER commit directly to `main`.
3. Stay strictly within `UX6-F` (zero DB migrations, zero new npm/Python dependencies, zero personal data in Git).
4. **STRICT PRIVACY:** Never include any real email address, real person's name, or personal message in code, tests, `.env.example`, or PR text—use synthetic test addresses like `vip@example.com` and `other@example.com`.
5. Because `AuthSessionResponse` gains the optional `welcome_easter_egg` field, regenerate OpenAPI / frontend TypeScript types (`npm run gen:api-types`) so frontend types stay 100% in sync with backend Pydantic schemas.
6. Run all quality gates in `AGENTS.md`:
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`
   - `frontend/`: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero Alembic migrations added; zero new npm/Python packages installed.
- [ ] Backend matches `WELCOME_EASTER_EGG_EMAIL` case-insensitively with `hmac.compare_digest`, supports `\n` line breaks in `WELCOME_EASTER_EGG_MESSAGE`, and returns `welcome_easter_egg: null` whenever unset or for non-matching users (zero leakage across accounts).
- [ ] `infra/docker-compose.synology.yml` and `.env.example` expose the 4 optional `WELCOME_EASTER_EGG_*` env vars with blank/disabled defaults.
- [ ] Frontend `WelcomeEasterEggOverlay` uses the evergreen warm-kitchen celebration palette (pure CSS animations honoring `prefers-reduced-motion`, Light & Dark mode, mobile `375px`/`390px` safe), remembers dismissal per `session.user.id` in `localStorage`, and flows cleanly into `/onboarding` or `/`.
- [ ] OpenAPI types regenerated and all backend, frontend, and offline Playwright E2E checks pass cleanly.
- [ ] Zero real emails, real names, secrets, or LAN IPs anywhere in the diff or PR text.

## Pull Request Output
1. Push branch `feat/ux6-f-welcome-easter-egg-overlay` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: concise summary of the env-driven welcome overlay, Synology `.env` variables supported, tests added, and quality gate + E2E results.
```
