# Spec: HARDEN-2 — Mobile Responsive Layout, Accessibility, Onboarding Entry & Blocked-URL Notice UI

> **Spec ID:** `HARDEN-2`  
> **Status:** Ready for Devin.ai *(run AFTER `HARDEN-1` merges to `main`)*  
> **Target Branch:** `feat/harden-2-frontend-mobile-a11y-and-ux-hardening`  
> **Recommended Devin Model:** Lite *(focused React/Tailwind UI polish, accessibility attributes, post-register routing, and unlocking all 4 `QA-1` `test.fixme` Playwright E2E scenarios to 31/31 green; zero DB migrations; zero Outpost required)*  
> **Prerequisites:** `QA-1`, `QA-2`, and `HARDEN-1` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-1-ui-settings-matrix-report.md`, `docs/qa/qa-2-outpost-llm-and-smoke-report.md`, `docs/specs/harden-1-backend-planner-and-llm-hardening.md`

---

## 1. Objective

Resolve every frontend, mobile-overflow, accessibility, and UX polish finding from `QA-1` and `QA-2`, and turn all **31/31** Playwright E2E scenarios active and green (**0 `test.fixme` remaining**):

1. **Hide Hard-Allergen Meals From `Pick a saved meal…` (`QA-1 #1` frontend):** Filter out `safety.status === 'blocked_allergen'` meals from the slot picker in `WeeklyPlanSection.tsx` (matching `HARDEN-1`'s server-side `400` guard) and unlock `QA-1 Finding #1` in E2E.
2. **Route New Households Directly Into `/onboarding` (`QA-2 Smoke #1`):** Send brand-new non-invited registrations straight into the onboarding wizard (`/onboarding`) instead of landing on `/` behind a disabled `"Finish setup"` banner, while keeping the allergy-gate banner if a user navigates back to `/` early.
3. **Fix Mobile `390px` Horizontal Overflow Across All Pages (`QA-1 #3`, `QA-1 #4`, `QA-2 F-8`):** Eliminate horizontal scroll (`documentElement.scrollWidth <= 390`) on every signed-in page (`/`, `/meals`, `/meals/:id`, `/deals`, `/shopping`, `/staples`, `/settings`, `/insights`) at `390×844` — fixing `AppShell` mobile header, `MealsPage` quick-add cards, `WeeklyPlanSection` day cards, and `InsightsPage` — and unlock `QA-1 Findings #3 & #4` in E2E.
4. **Expose `aria-pressed` on Settings Selection Chips (`QA-1 #2`):** Add `aria-pressed` to New Meal Ratio presets and Allergy chips in `SettingsPage.tsx` (consistent with Kitchen Appliances) and unlock `QA-1 Finding #2` in E2E.
5. **Display Blocked-URL Fallback Notice & Background Enrichment Status (`QA-2 F-9` & `F-10` UI):** Surface `meal.enrichment_notice` (e.g., `"This site was blocked — generating meal based on title…"` / `"This site was blocked — generated meal based on title."`) clearly on Meals cards, Meal Detail, and This Week cards, plus a calm `"Writing full recipe…"` status label while a card enriches in the background.
6. **Raise Mobile Touch Targets & Fix Narrow-Desktop Lunch Editor Overlap (`QA-2 F-12` & `F-13`):** Ensure mobile interactive icon controls have comfortable hit areas (`>= 32px`, `min-h-8 min-w-8`) and prevent the inline Breakfast/Lunch `✎` editor from colliding with neighboring day cards at narrow desktop widths.

### Explicit Non-Goals (Out of Scope for HARDEN-2)
- **Zero backend code or database changes.** (All API fields including `enrichment_notice` were added and type-generated in `HARDEN-1`.)
- Do **NOT** redesign the onboarding wizard steps themselves (a dedicated onboarding UX refinement spec will follow after `HARDEN-1` & `HARDEN-2` land).

---

## 2. Frontend Specification (`frontend/`)

### 2.1 Filter Hard-Allergen Meals Out of Slot Meal Picker (`QA-1 #1`)
- File: `frontend/src/components/WeeklyPlanSection.tsx`.
- Filter the list passed into `mealPicker` (`mealsQuery.data`) to exclude meals where `item.safety?.status === 'blocked_allergen'` (e.g., `const pickableMeals = (mealsQuery.data ?? []).filter((item) => item.safety?.status !== 'blocked_allergen')`).
- If a slot update still receives a `400` safety error from the backend, surface the error cleanly in the existing inline alert banner.

### 2.2 Route Brand-New Registrations Straight Into `/onboarding` (`QA-2 Smoke #1`)
- File: `frontend/src/auth/RegisterPage.tsx` (and `frontend/src/auth/AuthContext.tsx` if needed).
- When `session` becomes active on `RegisterPage`:
  - If the user created a **new** household (`!invited` and `!session.household.allergies_confirmed_at`), redirect to **`/onboarding`** (`<Navigate to="/onboarding" replace />`).
  - If the user joined an existing household via `?invite=...` (or `allergies_confirmed_at` is already set), continue redirecting to `/`.
- Keep the existing `"Finish setup"` banner & disabled `Plan My Week` button on `DashboardPage` / `WeeklyPlanSection` if a user manually visits `/` before finishing `/onboarding` (allergy safety gate stays intact!).

### 2.3 Eliminate Mobile `390px` Horizontal Overflow Across All Pages (`QA-1 #3`, `QA-1 #4`, `QA-2 F-8`)
- **`frontend/src/components/AppShell.tsx` (Mobile Header):**
  - Keep the 3-button segmented `ThemeToggle` in the desktop sidebar (`<aside>`).
  - In the mobile `<header>` (`md:hidden`), replace the wide 3-button `ThemeToggle` with a compact single-button theme cycle control (`Light` / `Dark` / `System`, `aria-label` describing the current theme and click action, e.g., `Theme: Dark (switch theme)`), use compact padding (`px-3 py-2`), tighter gap (`gap-1.5`), and `min-w-0` so brand + `Insights` + `Deals` + theme cycle + `Sign out` fit cleanly within `390px` with room to spare (`header.scrollWidth <= 390`)!
  - Ensure `<main>` and top-level layout wrappers include `min-w-0 max-w-full overflow-x-clip` where appropriate so stray child widths cannot break document viewport fit.
- **`frontend/src/pages/MealsPage.tsx` (Quick-Add Example Cards):**
  - On the quick-add examples container (`grid gap-2 sm:grid-cols-3`) and each example `<button>`, add `min-w-0 w-full overflow-hidden` so the `truncate` line truncates cleanly inside `390px` instead of blowing out the grid track to `444px–1351px`.
  - Also audit meal library card headers and filter toolbars on `MealsPage.tsx` (`w-52` search input → `w-full sm:w-52`, `min-w-0` on card bodies) so nothing overflows `390px`.
- **`frontend/src/components/WeeklyPlanSection.tsx` & `frontend/src/pages/InsightsPage.tsx`:**
  - Add `min-w-0` to `DinnerSlotCard` (`<article>`), card header flex rows, deal/badge strips, button toolbars, and Insights grid cards/tables so `document.documentElement.scrollWidth <= window.innerWidth` holds on **every** route at `390×844` (including This Week with populated cards, Breakfast/Lunch editors, Meals, Meal Detail, Deals, Shopping, Staples, Settings, and Insights!).

### 2.4 Accessible `aria-pressed` on Settings Selection Chips (`QA-1 #2`)
- File: `frontend/src/pages/SettingsPage.tsx`.
- On **New meal ratio** preset buttons (`RATIO_PRESETS.map(...)`): add `aria-pressed={form.default_new_meal_ratio === preset.value}`.
- On **FDA Top 9** allergy chips (`FDA_TOP_9.map(...)`): add `aria-pressed={allergies.includes(allergen)}`.
- On custom allergy chips (`.filter((a) => !FDA_TOP_9.includes(a))`): add `aria-pressed={true}`.

### 2.5 Blocked-URL Title Fallback Notice & Background Enrichment Copy (`QA-2 F-9` & `F-10` UI)
- Files: `frontend/src/pages/MealsPage.tsx`, `frontend/src/pages/MealDetailPage.tsx`, `frontend/src/components/WeeklyPlanSection.tsx`.
- Whenever `meal.enrichment_notice` is non-empty:
  - Render a compact, calm informational callout (`role="status"`, subtle amber/stone styling, e.g., `bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900/60`) displaying `meal.enrichment_notice` (e.g., `"This site was blocked — generating meal based on title…"` while pending, or `"This site was blocked — generated meal based on title."` once ready).
  - Keep any saved `source_url` link intact so the user can still open the original blog post in a new tab.
- On `WeeklyPlanSection.tsx` dinner cards while `meal.enrichment_status === 'pending'`:
  - Show a quiet inline status text (`"Writing full recipe…"`) next to the shimmer skeleton so the user knows background enrichment is actively running rather than stalled.

### 2.6 Mobile Touch Targets & Narrow-Desktop Lunch Editor Layout (`QA-2 F-12` & `F-13`)
- Raise small icon-only and compact pill buttons on mobile (`< md`) across `WeeklyPlanSection.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`, `SettingsPage.tsx`, and `AppShell.tsx` (e.g., `✎` Breakfast/Lunch edit buttons, Kid Fork / Pre-Prep popover icon triggers, mobile header buttons, feedback rating buttons) to at least `min-h-8 min-w-8` (≥ 32px touch target on mobile; compact sizing permitted on `md:` if desired, ensuring >= 24px everywhere!).
- In `WeeklyPlanSection.tsx`'s inline Breakfast and per-kid Lunch `✎` editors:
  - Ensure the quick-add input + `Main`/`Snack` select + `Add` button row wraps cleanly (`flex-wrap`, `min-w-0`, `w-full` inputs) inside the card width with `relative z-10` so the `Add` button never overflows into or gets obscured by an adjacent day card between `768px` and `1366px`!

---

## 3. Playwright E2E Updates (`frontend/e2e/`)

Flip **all 4** `QA-1` `test.fixme` scenarios back to active `test(` assertions and update the onboarding registration test for the new direct-to-`/onboarding` flow:

1. **`frontend/e2e/01-onboarding-and-auth.spec.ts`:**
   - Assert that submitting `/register` for a brand-new household navigates **directly** to `/onboarding` (`await expect(page).toHaveURL(/\/onboarding$/)`) without needing to click `"Finish setup"`.
   - Also verify in the same test (or a quick sub-check before Step 2) that manually visiting `/` before confirming allergies still keeps `Plan My Week` disabled and shows the `"Finish setup"` banner, then return to `/onboarding` and complete all 5 steps!
2. **`frontend/e2e/02-settings-allergies-and-people-matrix.spec.ts`:**
   - Change `test.fixme('QA-1 Finding #1...')` → `test(...)` and confirm it passes cleanly.
3. **`frontend/e2e/03-settings-toggles-appliances-and-schedule.spec.ts`:**
   - Change `test.fixme('QA-1 Finding #2...')` → `test(...)` and confirm it passes cleanly.
4. **`frontend/e2e/05-deals-shopping-staples-and-navigation.spec.ts`:**
   - Change `test.fixme('@mobile QA-1 Finding #3...')` and `test.fixme('@mobile QA-1 Finding #4...')` → `test(...)`, AND extend the mobile overflow check to also verify populated This Week cards and Insights at `390×844` have `documentElement.scrollWidth <= 390`!

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Frontend Unit Tests (`vitest`)
- `WeeklyPlanSection`:
  - `Pick a saved meal…` omits meals with `safety.status === 'blocked_allergen'` while keeping safe and non-blocking `person_alert` meals.
  - Displays `meal.enrichment_notice` and `"Writing full recipe…"` status cleanly when present/pending.
- `RegisterPage`:
  - Newly registered non-invited household redirects to `/onboarding`; invited user redirects to `/`.
- `SettingsPage`:
  - Ratio preset chips and allergy chips render accurate `aria-pressed="true"` / `aria-pressed="false"`.
- `MealsPage` / `MealDetailPage`:
  - Renders `meal.enrichment_notice` callout without hiding the `source_url` link.

### Full Playwright E2E Suite (`scripts/run_e2e.sh`)
- **31/31 passing, 0 skipped, 0 `test.fixme`, 0 failed, 0 console/page/5xx errors** across Desktop (`1440×900`) and Mobile (`390×844`)!
- Run twice back-to-back to verify zero flakiness.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31 tests green).
