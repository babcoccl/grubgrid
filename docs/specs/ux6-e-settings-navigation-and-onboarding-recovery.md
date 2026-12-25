# Spec: UX6-E — Settings Section Navigation + Unsaved-Changes Guard & Onboarding Sticky Footer + Draft Recovery

> **Spec ID:** `UX6-E`  
> **Status:** Ready for Devin.ai *(run fifth/final in the `UX6` sprint — zero DB migrations, frontend-only!)*  
> **Target Branch:** `feat/ux6-e-settings-nav-and-onboarding-recovery`  
> **Recommended Devin Model:** **Lite** *(focused Settings navigation/dirty-state & Onboarding recovery PR)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `UX6-D` merged to `main`  
> **Addresses `QA-4` Findings & Proposals:** `UX-F08` (P2), `UX-F09` (P2), **Strategic Proposal #1** (Settings Section Index & Dirty-State Guard) & **Strategic Proposal #6** (Onboarding Sticky Footer & Tab-Session Draft Recovery)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-4-mobile-ux-audit-report.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Eliminate scroll fatigue and silent draft loss on SupperGrid's two longest form flows:
1. **`UX-F08` + Strategic #1 (Settings Section Index & Unsaved-Changes Guard):**
   - Today `/settings` spans `9,143px` (`10.8` mobile screens, `11,579px` when Household Profile JSON is expanded) with 5 independent `Save` buttons and zero dirty-state indicator—editing ZIP and tapping another nav tab silently discards the edit.
   - Add a sticky horizontal section jump bar (`Defaults`, `Schedule`, `Allergies`, `Profile`, `Stores`, `Account`) with per-section unsaved dot/badge indicators, a reachable sticky "Unsaved changes" bar with jump-to-section & Save feedback (`role="status"` `aria-live="polite"`), and an in-app + `beforeunload` dirty-state guard—**keeping all sections rendered in the DOM** so scrolling and existing E2E selectors continue working seamlessly, and keeping explicit Allergy Confirmation separate from general preferences.
2. **`UX-F09` + Strategic #6 (Onboarding Sticky Footer & Tab-Session Draft Recovery):**
   - Today Step 2 (`Allergies & Likes`) spans `3.4–4.3` mobile screens before the `Continue` button appears, reloading Step 3 resets the wizard to Step 1 and drops unsaved recipe URLs/manual meals, and tapping `Back` from Step 5 (`Stores`) blanks out the typed ZIP.
   - Pin a clean sticky `Back` / primary-action footer above the mobile bottom nav on Steps 1–5 AND persist non-sensitive in-tab step drafts + current step in `sessionStorage` (cleared on completion or sign-out, always respecting the Step 2 allergy confirmation gate).

---

## 2. Scope & Exact Technical Requirements

### 2.1 Settings Sticky Section Index & Unsaved-Changes Tracking (`SettingsPage.tsx` — `UX-F08`, Strategic #1)
1. **Sticky Section Jump Bar (`<nav aria-label="Settings sections">`):**
   - Rendered directly beneath the `<h1>Settings</h1>` header, sticky (`sticky top-[49px] md:top-0 z-20 -mx-4 px-4 py-2 bg-stone-50/95 backdrop-blur dark:bg-stone-950/95 border-b border-stone-200 dark:border-stone-800`) with horizontal scroll (`flex gap-2 overflow-x-auto`) and `min-h-10` pill buttons/links jumping smoothly (`scrollIntoView({ behavior: 'smooth', block: 'start' })`) to 6 clean anchors (each target `<section>` given `scroll-mt-28` so sticky headers never cover section headings!):
     1. **Defaults** (`#household-settings`)
     2. **Schedule** (`#kitchen-appliances-heading` / `#weekly-schedule-heading`)
     3. **Family & Allergies** (`#people-settings` / `#allergy-settings`)
     4. **Taste & Profile** (`#preferred-cuisines-heading` / `#household-profile-heading` / `#favorite-blogs-settings`)
     5. **Stores & Products** (`#store-settings` / `#saved-store-products-heading`)
     6. **Account** (`#account-appearance-heading` / `#members-heading` / `#invite-heading` / `#browser-companion-heading`)
   - **Keep all `<section>` blocks mounted in the DOM** so native scrolling and existing Playwright tests (`getByRole('region', { name: ... })`) keep working without extra clicks.
   - Highlight the active section pill (via `IntersectionObserver` or click state) and show a small amber unsaved dot (`aria-label="Unsaved changes"`) on any section group whose form currently differs from its last saved server state!
2. **Per-Section Dirty Tracking & Post-Save Status Announcement:**
   - Track clean `isDirty` booleans for the independent Settings forms:
     - `defaultsDirty` (Household & Planning Defaults)
     - `scheduleDirty` (Weekly Schedule)
     - `allergiesDirty` (Allergies & Food Preferences — keeping explicit `Save & Confirm Allergies` separate!)
     - `blogsDirty` (Favorite Food Blogs draft / pending list edits)
     - `productsDirty` (Saved Store Products draft)
   - Every section's `Save` button gets `min-h-11` hit height, shows an unmistakable `Unsaved` badge nearby when dirty, and renders a crisp `role="status"` `aria-live="polite"` `"Saved"` confirmation next to the button after a successful save (auto-fading cleanly or persisting until next edit).
   - When `dirtySections.length > 0`, show a compact sticky **Unsaved changes bar** cleanly above the mobile bottom nav (`fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 md:left-auto md:right-6 md:bottom-6 md:max-w-md`):
     - Displays `"Unsaved changes in {section names}"` + a `Jump to first unsaved` button (`min-h-10`) that scrolls straight to that section's Save button.
3. **In-App & Browser Dirty-State Navigation Guard (Compatible with `<BrowserRouter>` & `<MemoryRouter>`!):**
   - **IMPORTANT:** `frontend/src/main.tsx` uses `<BrowserRouter>` (not a Data Router), so do **NOT** call `useBlocker` (which throws inside `<BrowserRouter>` and `<MemoryRouter>`!).
   - Instead, create a lightweight `frontend/src/components/UnsavedChangesContext.tsx` (providing a safe default `{ dirtySections: [], setDirtySections: () => {} }` so standalone component tests never crash without the provider!):
     - Wrap `AppShell` (or `App.tsx`) with `<UnsavedChangesProvider>`.
     - `SettingsPage` syncs its active `dirtySections` array into context and clears it on unmount / after all saves succeed.
     - Register a `window.addEventListener('beforeunload', ...)` handler while `dirtySections.length > 0`.
     - In `AppShell.tsx`, when a user clicks a sidebar/bottom-nav/header `<NavLink>` while `dirtySections.length > 0`, intercept the click and open a clean, accessible confirmation dialog (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`):
       - Title: `"Leave without saving?"`
       - Body: `"You have unsaved changes in {dirtySections.join(', ')}."`
       - Buttons (`min-h-11`): **`Stay on Settings`** (primary, closes modal) and **`Discard & leave`** (secondary/destructive, clears dirty state and navigates to the requested route).

### 2.2 Onboarding Sticky Action Footer & Tab-Session Draft Recovery (`OnboardingPage.tsx` + Steps 1–5 — `UX-F09`, Strategic #6)
1. **Tab-Session Draft Persistence (`frontend/src/components/onboarding/wizardDraft.ts`):**
   - Store non-sensitive in-tab wizard drafts in `sessionStorage` keyed by `suppergrid:onboarding-draft:${householdId}` (never `localStorage` so shared-browser sensitivity stays tab-scoped!):
     - `step`: `1 | 2 | 3 | 4 | 5`
     - Step 1 draft: unsaved household member draft name/role + selected appliances/nights before Step 1 submit
     - Step 2 draft: unsaved custom allergy / food-like inputs before Step 2 submit *(never auto-sets `allergies_confirmed_at`!)*
     - Step 3 draft: `recipeUrlList`, `recipeUrlInput`, `manualMeals`, `selectedBlogs`, `customBlog`, `selectedCuisines`
     - Step 4 draft: unsaved custom staple draft input + active tab
     - Step 5 draft: `zip`, `selectedStoreIds` (or selected store names/keys)
   - **Resume Rules:**
     - On mount of `OnboardingPage`, read `sessionStorage` draft for `session.household.id`. Restore `step` (clamped so if `step > 2` and `!session.household.allergies_confirmed_at`, resume at Step `2` so the mandatory allergy safety gate is NEVER bypassed!).
     - Navigating `Back` between steps (e.g., Step 5 → Step 4 → Step 5) preserves the Step 5 ZIP & selections and Step 3 URLs/manual meals!
     - Reloading the page mid-wizard (e.g., on Step 3) returns to Step 3 with the unsaved URLs & manual meals intact (showing a quiet subtle banner: `"Picked up where you left off."` if resumed from a saved draft).
     - **Clear Draft Cleanly:** Remove the `sessionStorage` key when the user enters/completes `OnboardingLaunchScreen` AND inside `AuthContext.tsx` `logout()`!
2. **Sticky Bottom Navigation Footer on Onboarding Steps 1–5 (`OnboardingStepFooter.tsx`):**
   - Create a small shared `OnboardingStepFooter` component rendered by Steps 1–5:
     - `sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 z-20 mt-6 -mx-5 border-t border-stone-200 bg-white/95 px-5 py-3 backdrop-blur dark:border-stone-800 dark:bg-stone-900/95`
     - Houses `Back` (`min-h-11`, when present), optional `Skip for now` (Steps 3–4, `min-h-11`), and the step's primary action button (`Continue` / `Save & Confirm Allergies` / `Build My First Week`, `min-h-11`).
     - Ensure step cards have enough bottom padding (`pb-2`) so content never hides behind the sticky footer and Step 2's `Save & Confirm Allergies` or Step 4's `Continue` is always 1 thumb tap away without scrolling past 60+ chips!
   - Also keep a compact 1-line summary of already-saved progress on resume (e.g., `"2 adults, 2 kids saved"`) in Step 1/2 headers when returning via Back.

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** refactor `<BrowserRouter>` to `createBrowserRouter`.
- Do **NOT** persist onboarding drafts on the backend DB (no API or Alembic migration changes).
- Do **NOT** weaken or bypass the Step 2 allergy confirmation safety gate (`ADR-0017`).
- Do **NOT** modify `backend/app/` or `extension/`.

---

## 4. Verification & Acceptance Criteria
1. **Vitest Unit Tests (`frontend/src/tests/`):**
   - `SettingsPage`:
     - Section jump bar renders all 6 section links and displays an unsaved indicator when a field (e.g., ZIP) is modified.
     - Clicking a nav link while dirty opens the `"Leave without saving?"` confirmation dialog; `Stay on Settings` preserves the draft, `Discard & leave` navigates away; saving clears the dirty state so navigation proceeds immediately with no dialog.
   - `OnboardingPage` / Steps 3 & 5:
     - Adding URLs on Step 3, unmounting/remounting `OnboardingPage` (simulating reload) restores Step 3 with the URLs intact (when `allergies_confirmed_at` is set; or safely clamps to Step 2 when allergies are not yet confirmed!).
     - Typing a ZIP on Step 5, clicking `Back` to Step 4, and clicking `Continue` back to Step 5 preserves the typed ZIP.
     - Completing launch or logging out clears the `sessionStorage` draft.
2. **Playwright E2E (`frontend/e2e/`):**
   - Verify all existing 31+ E2E tests pass (`scripts/run_e2e.sh`) — especially `01-onboarding-and-auth.spec.ts`, `02-settings-allergies-and-people-matrix.spec.ts`, `03-settings-toggles-appliances-and-schedule.spec.ts`, and `05-deals-shopping-staples-and-navigation.spec.ts` (`@mobile` fits cleanly with zero horizontal overflow at `390px`!).
   - Add a focused `@mobile` test verifying Settings section jump + unsaved guard AND Onboarding Step 5 Back/Continue ZIP persistence.
3. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly.
