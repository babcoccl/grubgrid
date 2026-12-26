# Spec: POLISH-5 — Gliding Nav & Tab Indicators, Warm Auth/Onboarding Transitions, Insights Visuals & Composed Empty States

> **Spec ID:** `POLISH-5`  
> **Status:** Ready for Devin.ai *(run fifth/final in the `POLISH` visual elevation sprint — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-5-gliding-tabs-onboarding-insights-and-empties`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(gliding indicators, directional transitions, SVG ring/bar visuals & editorial empty states)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `POLISH-4` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2 empty states, §3 interactions #8, #9, #11, #14, §4.6, §4.7, §4.8, §6, §7)

---

## 1. Objective

Complete SupperGrid's sleek consumer-app polish across every remaining screen so the whole experience feels unified from the very first `/login` screen to `/insights` and `/staples`:
1. **Gliding Active Indicators & Subtle Route Continuity (`QA-5` §3 Interactions #8 & #11):**
   - Add a reusable `<GlidingTabs>` indicator (`180ms` horizontal `transform: translateX(...)`, zero hitbox movement, instant under `prefers-reduced-motion`) across `Staples` (`Buy Regularly` / `Always in Pantry`), `Meals` status tabs, `Insights` (`4` / `8` / `16 weeks`), and `Settings` jump bar.
   - Add a gliding active emerald lozenge + subtle `-2px` icon settle on the mobile bottom nav bar (`AppShell.tsx`) plus a gentle `120ms` opacity fade-in (`0.88 → 1`) on route change (skipping query-only filtering, back restoration, and blocked navigation!).
2. **Warm Auth Masthead, Directional Onboarding Slides & Connected Launch Checklist (`QA-5` §3 Interaction #9, §4.6):**
   - Elevate `/login` and `/register` (`AuthCard.tsx`) with SupperGrid's warm cream top band and `CookingPot` emblem so first impressions feel warm and editorial rather than a floating SaaS form.
   - Add directional `±12px` slide + fade transitions (`180ms`, keeping stepper & sticky footer stationary!) between Onboarding Steps 1–5, display the active step name beside its number on narrow mobile viewports (`OnboardingStepper.tsx`), and refine `OnboardingLaunchScreen` from 5 boxed rows into a sleek connected vertical checklist.
   - Keep `WelcomeEasterEggOverlay` (`UX6-F`) feeling crisp and calm: subtle pot settle (`0.94 → 1`, `240ms`, `--ease-pop`) with gentle ambient accents that fade in cleanly (`QA-5` Interaction #14).
3. **Editorial Insights Visuals (`/insights` — `QA-5` §4.8):**
   - Lead with the **#1 highest-rated family meal** hero card (dish title, average rating, times planned) and condense an empty `Bring These Back` queue to a single quiet line.
   - Add a crisp **`36px` inline SVG progress ring** for **Kid-Fork Ready** (with printed tabular percentage + meal count, or neutral dash when `0` eligible meals) and a dedicated **Deal Adoption** part-to-whole progress bar (`plans using deals / plans in window`), keeping store & cuisine bars clean with wrapping labels.
4. **Composed Warm Empty States (`EmptyStateCard.tsx` — `QA-5` §2 Empty States):**
   - Replace bare muted text empty states across `This Week`, `Meals`, `Shopping`, `Staples`, `Deals`, and `Insights` with a cohesive `<EmptyStateCard>` (warm `64px` culinary plate/icon motif, editorial serif heading, 1 crisp benefit line, and 1 clear primary action — plus `Clear filters` on filtered zero-result views!).
5. **Staples Clean Hierarchy (`/staples` — `QA-5` §4.7):**
   - Make `Pantry Staples` vs. `Breakfasts & Lunches` the clear primary switch, style `Buy Regularly` vs. `Always in Pantry` as a sleek subordinate segmented control with a gliding indicator, and group items on one clean divided surface per aisle!

---

## 2. Scope & Exact Technical Requirements

### 2.1 Reusable `GlidingSegmentedControl` & Mobile Bottom Nav Lozenge (`frontend/src/components/GlidingTabs.tsx`, `frontend/src/components/AppShell.tsx`)
1. **`GlidingTabs` / Sliding Indicator Hook (`frontend/src/components/GlidingTabs.tsx`):**
   - Measures the active tab button's `offsetLeft` & `offsetWidth` via `useLayoutEffect` (and snaps without animation on window resize or multi-row wrap) to position a single decorative background pill (`aria-hidden="true"`, `pointer-events-none`) using GPU `transform: translateX(...)` + `width` over `var(--sg-duration-base)` (`180ms`, `0ms` under `prefers-reduced-motion`).
   - **Never** moves the actual button hitboxes (`<button role="tab">`) or breaks keyboard navigation (`aria-selected` / `aria-pressed`)!
   - Apply cleanly to:
     - `StaplesPage.tsx` (`Buy Regularly` / `Always in Pantry` subordinate selector)
     - `MealsPage.tsx` status filter tabs (`Active`, `Candidates`, `All`, etc.)
     - `InsightsPage.tsx` period selector (`4 weeks`, `8 weeks`, `16 weeks`)
     - `SettingsPage.tsx` sticky jump bar (snapping cleanly on scroll/wrap)
2. **Mobile Bottom Navigation Lozenge & Gentle Route Fade (`AppShell.tsx` — `QA-5` Interaction #11):**
   - In `AppShell.tsx`'s fixed 5-tab mobile bottom nav (`MOBILE_NAV_ITEMS`), render a subtle emerald-tinted gliding active pill (`bg-emerald-50 dark:bg-emerald-950/60 rounded-xl`) sliding smoothly (`transform: translateX(${activeIndex * 100}%)`, `180ms`, equal-width 5-column track!) behind the active tab, with a gentle `-2px` icon lift on activation.
   - Apply `.surface-floating` to the mobile sticky header and bottom nav bar.
   - Wrap `<Outlet />` content in a lightweight keyed container on `location.pathname` applying a crisp `120ms` opacity fade (`0.88 → 1`, disabled under reduced motion and skipped for query-string-only changes!).

### 2.2 Warm Auth Masthead & Directional Onboarding Polish (`AuthCard.tsx`, `OnboardingPage.tsx`, `OnboardingStepper.tsx`, `OnboardingLaunchScreen.tsx`, `WelcomeEasterEggOverlay.tsx`)
1. **`AuthCard.tsx` (`/login` & `/register`):**
   - Add a warm `.surface-cream` masthead band at the top of the auth card featuring SupperGrid's `CookingPot` emblem, editorial serif `<h1>` (`SupperGrid`), and a single warm tagline (*"Plan the week's dinners and grocery run in minutes."*). Preserve all autofill (`autoComplete`), `>= 16px` mobile inputs, theme toggle, and accessible labels!
2. **`OnboardingStepper.tsx` & `OnboardingPage.tsx` (`QA-5` Interaction #9):**
   - On narrow mobile viewports (`< sm`), always show the **active step's name** right next to its step indicator (e.g., `"Step 2 of 5 · Allergies & Likes"`) so labels never disappear on phones!
   - Track navigation direction (`forward` = `+1`, `back` = `-1`) in `OnboardingPage.tsx`; key the step wrapper on `step` and apply a subtle `180ms` horizontal entrance (`+12px` forward / `-12px` back + opacity fade, `0ms` under reduced motion) while keeping `OnboardingStepper` and `OnboardingStepFooter` completely stationary!
   - Move keyboard focus to the new step's heading on step transition (preserving instant draft restoration from `UX6-E`!).
3. **`OnboardingLaunchScreen.tsx`:**
   - Style the launch progress steps as a refined **connected vertical checklist** (continuous subtle vertical connector rail between step icons instead of 5 separate bordered boxes).
4. **`WelcomeEasterEggOverlay.tsx` (`QA-5` Interaction #14):**
   - Refine the pot emblem entrance to a gentle `0.94 → 1` settle (`240ms`, `--ease-pop`) and allow immediate dismissal from frame 1 (retaining seen-state gating & `prefers-reduced-motion` safety).

### 2.3 Insights Editorial Hero & SVG Progress Ring (`frontend/src/pages/InsightsPage.tsx` — `QA-5` §4.8)
- When meal feedback exists, promote the **#1 highest-rated family meal** into a warm `.surface-cream` / `.card-raised` spotlight card at the top (editorial serif meal title, tabular average rating, times planned, direct link to `/meals/:mealId`).
- Condense an empty `Bring These Back` section into a single calm line (keeping the full overdue-meal picker intact whenever overdue favorites exist!).
- Upgrade the **Kid-Fork Ready** metric card with a crisp **`36px` inline SVG progress ring** (`aria-hidden="true"`, emerald stroke over warm stone track, smooth `stroke-dashoffset` transition over `180ms`), paired with printed tabular percentage and `"{ready} of {total} meals"` text (displaying a clean neutral `—` ring when `total === 0`).
- Give **Deal Adoption** a clean part-to-whole `<ProgressTrack />` (`plans using deals / plans in window`) with clear numerator/denominator text.

### 2.4 Shared `EmptyStateCard` Across All Routes (`frontend/src/components/EmptyStateCard.tsx`)
Create a clean reusable `<EmptyStateCard icon={...} title={...} description={...} primaryAction={...} secondaryAction={...} />`:
- Renders a centered warm `.surface-cream` or `.card` container with a `64px` decorative culinary medallion (`aria-hidden="true"`), `.font-editorial` heading, 1 concise benefit sentence, and 1 prominent `.btn-primary` CTA (plus optional secondary link/button).
- Wire into empty states across:
  - `DashboardPage` / `WeeklyPlanSection` (merging first-week empty state cleanly around `Plan My Week` once allergies are confirmed)
  - `MealsPage` (empty library leading with editable example + `Quick Seed Multiple`, plus filtered zero-results with `Clear filters`)
  - `ShoppingPage` (leading with `Plan This Week's Dinners` + secondary staples-only option)
  - `StaplesPage` (empty pantry/weekly leading with starter pack / add action, plus filtered zero-results `Clear filters`)
  - `DealsPage` (empty deals leading with `Refresh Flyers` + secondary manual add, plus filtered zero-results `Clear filters`)
  - `InsightsPage` (empty insights leading with `Add Meals` / `This Week`)

### 2.5 Staples Visual Grouping (`frontend/src/pages/StaplesPage.tsx` — `QA-5` §4.7)
- Keep `Pantry Staples` vs. `Breakfasts & Lunches` as the primary top-level tab strip (`role="tablist"`), and render `Buy Regularly` vs. `Always in Pantry` as a sleek subordinate segmented control using `<GlidingTabs>` so two competing emerald tab bars don't clash.
- Group staple items on a single `.card` surface per grocery aisle using clean `divide-y` rules (eliminating stretched full-width individual bordered row cards on desktop and dark black-cutout store selects!).

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** add chart libraries (`recharts`, `chart.js`, etc.) or JS animation libraries (`motion`). Keep SVG ring & bars pure lightweight inline SVG + CSS!
- Do **NOT** alter onboarding step order (`Household → Allergies → Favorites → Staples → Stores`) or bypass the Step 2 allergy confirmation gate!
- Do **NOT** modify `backend/app/` or `extension/`.

---

## 4. Verification & Acceptance Criteria
1. **Unit Tests (`frontend/src/tests/`):**
   - `GlidingTabs` / `AppShell`: verifies active tab state (`aria-selected`/`aria-pressed`) and mobile nav renders all 5 links cleanly without breaking existing navigation assertions.
   - `InsightsPage`: verifies top-rated spotlight card, SVG Kid-Fork ring percentage (plus zero-meal neutral dash), and Deal Adoption bar render cleanly.
   - `EmptyStateCard` & route empty tests: verify primary CTAs & `Clear filters` buttons work across empty/filtered states.
   - `OnboardingPage` / `OnboardingStepper`: verifies mobile active step label is visible and step transitions preserve draft recovery from `UX6-E`.
2. **Bundle & Guardrail Check (`QA-5` §6):**
   - Report final `vite build` JS & CSS gzip delta vs. `POLISH-1` baseline (confirming zero motion/chart libraries added!).
3. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly across desktop and `@mobile` (`390×844` & `375×667`), Light & Dark, zero horizontal overflow!
