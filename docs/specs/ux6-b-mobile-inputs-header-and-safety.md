# Spec: UX6-B — Mobile Typography (`16px`), Contrast, Cleaner Header, Destructive Safety & Form Layout Fixes

> **Spec ID:** `UX6-B`  
> **Status:** Ready for Devin.ai *(run after `UX6-A` merges — zero DB migrations, frontend-only!)*  
> **Target Branch:** `feat/ux6-b-mobile-inputs-header-and-safety`  
> **Recommended Devin Model:** **Lite** *(surgical CSS, header, confirmation guard, and form-grid PR)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `UX6-A` merged to `main`  
> **Addresses `QA-4` Findings & Proposals:** `UX-F04` (P1), `UX-F05` (P1), `UX-F07` (P2), `UX-F13` (P2), `UX-F16` (P2), **Strategic Proposal #2** (Cleaner Mobile Header)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-4-mobile-ux-audit-report.md`, `docs/adr/0010-warm-kitchen-editorial-design-system.md`

---

## 1. Objective

Resolve the remaining P1 mobile form/input issues and cross-cutting safety/a11y polish items from `QA-4`:
1. **`UX-F05` (iOS Safari Focus Auto-Zoom):** Raise all editable `<input>`, `<select>`, and `<textarea>` font sizes to `>= 16px` (`text-base sm:text-sm`) on mobile viewports (`< 640px`).
2. **`UX-F16` (WCAG AA Contrast on Primary Buttons):** Darken light-mode `.btn-primary` fill so white text meets `>= 4.5:1` contrast (currently `3.65:1` on `bg-emerald-600`).
3. **Strategic #2 + `UX-F07` (Cleaner Mobile Header & Destructive Action Guards):**
   - De-clutter the cramped mobile top header in `AppShell.tsx` by moving `Theme` and direct `Sign out` into a clean **Account & Appearance** section in `SettingsPage.tsx` (keeping `Deals` and `Insights` as comfortable, readable pills in the mobile header, and keeping desktop sidebar `ThemeToggle` + `Sign out` unchanged!).
   - Add inline confirmation guards for destructive actions: removing a household member in `SettingsPage.tsx` and replacing an existing week via `Regenerate Week` in `WeeklyPlanSection.tsx` (preserving 1-tap `Plan My Week` for empty weeks!).
4. **`UX-F04` (Onboarding Step 3 URL List Clipping):** Fix CSS Grid `min-w-0` containment in `FavoriteMealsStep.tsx` so long URLs never push the `Add` button off-screen, and enlarge URL remove icons.
5. **`UX-F13` (Cramped Ingredient Names in `MealEditor`):** Give ingredient `Name` a full-width row on mobile instead of `74–89px`, with `Qty` and `Unit` split evenly below it.

---

## 2. Scope & Exact Technical Requirements

### 2.1 `16px` Mobile Editing Text & `>= 4.5:1` Primary Contrast (`UX-F05`, `UX-F16`)
In `frontend/src/index.css`:
- Update `.input` from `text-sm` to `text-base sm:text-sm` so every standard `<input>`, `<select>`, and `<textarea>` computes to `16px` on mobile (`< 640px`) and stays `14px` on `sm:`+ desktop.
- Audit all inline compact inputs/selects across `frontend/src/` that override font size with `text-xs` or `text-sm` (specifically `ShoppingPage.tsx:265-272` saved link & row store select, `WeeklyPlanSection.tsx:650-689` breakfast/lunch custom inputs & selects, `SettingsPage.tsx:1385` search template, `StaplesPage.tsx` row store select, `RoutinesManager.tsx` item role select): replace bare `text-xs` / `text-sm` on editable `<input>`/`<select>`/`<textarea>` elements with `text-base sm:text-xs` (or `text-base sm:text-sm`) so **zero** editable form controls fall below `16px` at `375px` and `390px`!
- Update `.btn-primary` in `frontend/src/index.css`:
  - Light mode: `bg-emerald-700 text-white hover:bg-emerald-800` *(emerald-700 `#047857` with `#ffffff` text scores `~5.48:1`, comfortably exceeding WCAG AA `4.5:1`!)*.
  - Dark mode: keep `dark:bg-emerald-500 dark:text-stone-950 dark:hover:bg-emerald-400` *(already `7.99:1`)*.
  - Check any custom primary emerald buttons using `bg-emerald-600 text-white` (e.g., `MealsPage.tsx` Seed button or Onboarding primary buttons) to ensure they use `.btn-primary` or `bg-emerald-700 text-white`.

### 2.2 Cleaner Mobile Header & Account/Appearance in Settings (`UX-F07`, Strategic #2)
- **`frontend/src/components/AppShell.tsx` (Mobile `<header>` `< md` only — desktop `<aside>` stays unchanged!):**
  - Remove `ThemeCycleButton` and the unconfirmed `Sign out` icon button from the mobile `<header>`.
  - Keep the brand mark (`SupperGrid`) on the left and `Deals` + `Insights` links on the right, enlarged to comfortable touch targets (`min-h-10 px-3 text-sm` or `text-xs font-semibold`, `gap-2`) with plenty of breathing room at `375px` and `390px`.
  - Keep the 5 bottom mobile nav tabs unchanged (`This Week`, `Meals`, `Shopping`, `Staples`, `Settings`), ensuring comfortable `min-h-11` hit height.
- **`frontend/src/pages/SettingsPage.tsx` (New compact `Account & Appearance` section):**
  - Add a clean `<section aria-labelledby="account-appearance-heading" className="card">` (id `section-account`, visible on both mobile and desktop — especially useful for mobile users!) containing:
    - **Appearance:** renders `<ThemeToggle />` (`System` / `Light` / `Dark` with `min-h-10` buttons).
    - **Signed-in Account:** displays the current user's email/name (if present in `session`) and a clear **Sign out** button with an inline two-step confirm (`Sign out of SupperGrid?` → `Confirm sign out` / `Cancel`) so accidental taps never terminate a session! *(Keep desktop sidebar `Sign out` accessible too, or give desktop sidebar `Sign out` cleanly labeled space.)*
- **Contextual cross-links (lightweight part of Strategic #2 / #6):**
  - On `ShoppingPage.tsx`, add a subtle, unobtrusive link/button near the header (`Browse weekly Deals →` linking to `/deals`).
  - On `WeeklyPlanSection.tsx`, add a subtle secondary link near the header/footer (`View Taste Insights →` linking to `/insights`).

### 2.3 Destructive Action Confirmations (`UX-F07`)
1. **Household Member Delete (`SettingsPage.tsx` People list):**
   - Replace immediate single-tap `Delete` with an inline two-step confirmation matching `MealsPage.tsx`'s pattern: tapping `Delete` reveals `Remove {person.name}?` + `Confirm` + `Cancel` buttons (`min-h-10`, `gap-2`).
   - Enlarge `Edit` and `Delete` buttons on person rows to `min-h-10 px-3` with `gap-2` (`>= 8px` separation).
2. **`Regenerate Week` Confirmation (`WeeklyPlanSection.tsx`):**
   - **First-time generation** (`!hasExistingPlan`, button labeled `Plan My Week`): stays **1-tap immediate** (no confirmation friction!).
   - **Existing week replacement** (button labeled `Regenerate Week`): tapping `Regenerate Week` reveals a clean, compact inline confirmation bar right under the header summarizing the impact (e.g., *"Replace this week's {N} planned dinners with a fresh lineup?"* + primary `Yes, regenerate` + secondary `Cancel`, both `min-h-11`). Pressing `Cancel` or switching weeks dismisses it cleanly.

### 2.4 Onboarding Step 3 URL List Containment (`UX-F04`)
In `frontend/src/components/onboarding/FavoriteMealsStep.tsx`:
- Add `min-w-0` on the grid wrapper children (`<div className="min-w-0">` inside `<div className="grid grid-cols-1 gap-4 lg:grid-cols-2">`).
- Ensure each added URL `<li>` uses `min-w-0 max-w-full overflow-hidden` and its URL text wraps or truncates inside `min-w-0 flex-1` so even 3+ very long URLs NEVER expand the column or clip the `Add` button at `375px` or `390px`!
- Enlarge each URL's remove (`×`) button to `min-h-11 min-w-11` (`>= 44×44px` hit target) with clear `aria-label="Remove {url}"`.

### 2.5 Full-Width Ingredient Names in `MealEditor.tsx` (`UX-F13`)
In `frontend/src/components/MealEditor.tsx`:
- Restructure each ingredient row's grid (`MealEditor.tsx:364-374`):
  - On mobile (`< sm`): Row 1 = **Ingredient name** spanning full width (`col-span-full sm:col-span-5`); Row 2 = **Qty** + **Unit** split evenly (`grid-cols-2` or `col-span-1` each), followed by the `Optional` / `Kid-friendly` flags cleanly grouped with their row and a `>= 40px` `Remove` button.
  - On `sm:`+ desktop: preserve the clean multi-column horizontal layout.

---

## 3. Existing E2E & Unit Test Updates Required
Because `UX6-B` intentionally improves mobile header navigation and adds confirmation guards, update the matching test helpers/expectations cleanly:
- `frontend/e2e/05-deals-shopping-staples-and-navigation.spec.ts`: update the `@mobile` test where it toggles dark mode to navigate to `Settings` and use the `Dark` button in `Account & Appearance` (and verify the mobile header has `Insights` & `Deals` pills without `Sign out`!).
- `frontend/e2e/03-settings-toggles-appliances-and-schedule.spec.ts` (and any E2E/unit test calling `Regenerate Week` on an existing plan): click `Regenerate Week` → confirm `Yes, regenerate`.
- `frontend/src/tests/settings_people.test.tsx`: update the People delete assertion to click `Delete` → verify `Remove {name}?` → click `Confirm`.

---

## 4. Verification & Acceptance Criteria
1. **Unit & E2E Tests:**
   - Verify every editable `<input>`, `<select>`, `<textarea>` on mobile computes `font-size >= 16px` (`text-base`).
   - Verify `FavoriteMealsStep` with 3 long URLs keeps the `Add` button 100% inside a `375px` viewport.
   - Verify `SettingsPage` People delete requires confirmation and shows the person's name; `Cancel` preserves the member.
   - Verify `WeeklyPlanSection` `Plan My Week` runs in 1 tap while `Regenerate Week` prompts inline confirmation before calling `POST /api/v1/meal-plans/generate`.
   - Verify `MealEditor` ingredient name input gets full row width on mobile.
   - Verify mobile header has `Insights` & `Deals` without direct `Sign out`; `Settings → Account & Appearance` handles Theme & confirmed Sign out.
2. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly (all 31+ tests green).
