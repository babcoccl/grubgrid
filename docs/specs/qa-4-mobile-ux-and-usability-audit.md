# Spec: QA-4 — Mobile-First UX, Input Ergonomics & General Usability Audit

> **Spec ID:** `QA-4`  
> **Status:** Ready for Devin.ai *(strictly report-only — run after `HARDEN-6` on latest `main`)*  
> **Target Branch:** `test/qa-4-mobile-ux-audit`  
> **Recommended Devin Model:** **Astra 6.3** *(deep UX reasoning, visual screenshot inspection, mobile interaction ergonomics, and end-to-end flow critique)*  
> **Outpost Required:** **No** *(100% offline against isolated local Postgres `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview)*  
> **Prerequisites:** Latest `main` (Alembic `0022`, post-`ONBOARD-5`, `PLANNER-2`, `UX5-A`, `HARDEN-6`)  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/adr/0009-onboarding-flow-and-read-first-recipe-cards.md`, `docs/adr/0010-warm-kitchen-editorial-design-system.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`, `docs/qa/qa-1-ui-settings-matrix-report.md`

---

## 1. Objective

SupperGrid has shipped major functional upgrades since `QA-1` (`ONBOARD-1`–`ONBOARD-5`, `PHASE-4B2`, `PLANNER-1`, `PLANNER-2`, `UX5-A`, `HARDEN-4`–`HARDEN-6`), and real-world phone usage is starting to surface subtle mobile friction—for example:
- **Known seed bug:** In `Settings` (`Dinners per week (1–7)` at `frontend/src/pages/SettingsPage.tsx`) and `This Week → Customize this week` (`Dinners this week` at `frontend/src/components/WeeklyPlanSection.tsx`), deleting the digit in the `<input type="number">` box converts `""` via `Number("")` into `0`, immediately rendering `0` in the box; typing a new digit then produces a stuck leading zero (e.g., `04`), making a basic phone edit frustrating.

This spec directs Devin (running **Astra 6.3**) to perform a **comprehensive, hands-on, mobile-first UX and general usability audit** of the entire live rendered SPA + frontend codebase, covering:
1. **Mobile Usability & Ergonomics** across real phone viewports (`375×667` iPhone SE and `390×844` iPhone 14/15, Light & Dark mode), grounded in real Playwright browser interaction, DOM measurements, and visual screenshot inspection.
2. **Input, Keyboard & Micro-Interaction Bugs** (systematically auditing every `<input>`, `<select>`, `<textarea>`, slider, chip group, and modal/popover across all 10 routes for issues like the leading-zero numeric input trap, iOS Safari `< 16px` focus auto-zoom, missing `inputMode`/`enterKeyHint`, and awkward numeric controls that should be steppers or segmented controls).
3. **General Usability, Information Architecture & End-to-End Flow Proposals** — leveraging Astra 6.3's reasoning strength to step back as a senior mobile product designer and propose high-leverage structural flow improvements across SupperGrid's three real-world parent contexts:
   - **Couch / Sunday Planning** (`/onboarding`, `/`, `/meals`, `/deals`)
   - **One-Handed Grocery Store Shopping** (`/shopping`, `/staples`, `/deals`)
   - **Hands-Busy Kitchen Counter Cooking** (`/meals/:mealId`, `/`)

### Strict Report-Only Boundary (Non-Goals for `QA-4`)
- **Do NOT modify any application code** under `backend/app/`, `frontend/src/`, or `extension/`.
- **Do NOT modify `frontend/e2e/` or CI workflows** in this PR.
- **Do NOT commit binary screenshots, Playwright traces, or throwaway audit scripts** (`frontend/test-results/` is gitignored and may be used temporarily during your session to capture and inspect screenshots).
- Commit **ONLY**:
  - `docs/qa/qa-4-mobile-ux-audit-report.md`
- **STRICT SANITIZATION:** Never write personal LAN IPs, hostnames, local machine paths, credentials, tokens, or production URLs (`suppergrid.com`) into the report or PR text.

---

## 2. Audit Execution Environment & Test Personas

Spin up an isolated local stack matching `scripts/run_e2e.sh` (dedicated Postgres 16 `suppergrid_e2e` DB + FastAPI with `APP_ENV=test` offline stub adapters + Vite preview build of `frontend/`). Never touch production or make live internet calls.

Exercise **two realistic household states** in Playwright Chromium with mobile emulation (`hasTouch: true`, `isMobile: true`):

1. **Persona A — First-Time Family (Fresh Account Onboarding Walkthrough):**
   - Start signed out at `/register`, create a new account, and complete the full 5-step `/onboarding` wizard:
     - Step 1: Define Household (2 adults + 2 kids, appliances, default dinner nights)
     - Step 2: Allergies & Likes (1 kid with a non-blocking allergy + food likes/dislikes)
     - Step 3: Favorite Meals (growing Recipe URLs list, favorite food blogs, cuisine chips, manual meal notes)
     - Step 4: Staples (switching between `Always in Pantry` and `Buy Weekly` tabs, toggling starter chips, adding a custom staple)
     - Step 5: Stores (entering ZIP, searching/selecting local stores with logos)
     - Launch Screen → landing on `/` (`This Week`)
2. **Persona B — Daily-Driver Family of 5 (Populated Real-World States):**
   - Seed via the app's UI/API against the local test backend:
     - 2 adults + 3 kids (1 non-blocking milk allergy, 1 household-blocking peanut allergy), custom day schedule (e.g., Tuesday `<= 30m` soccer night, Wednesday Leftovers), `enable_kid_forks=true`, `enable_breakfast_lunch=true`.
     - 10+ meals spanning Favorites and Candidates, including recipes with cached photos/placeholders, Kid Fork notes, pre-prep notes, multi-component steps, and similar-recipe citations.
     - Generated 5-night week on `/` with Breakfast & School Lunch footers populated, `Customize this week` drawer expanded, and `Regenerate Week` progress view inspected.
     - Populated `/shopping` list (25+ items across 2–3 stores, including `In pantry` auto-checked items, checked-off items, dismissed items in `Already at home`, and saved product links).
     - Populated `/staples` across all 3 tabs (`Always in Pantry`, `Buy Weekly`, `Breakfasts & Lunches`), refreshed `/deals`, populated `/insights` (after submitting meal feedback), and full `/settings` (including compiled `HouseholdProfile`).

### Required Viewports & Themes
Run programmatic Playwright inspection + capture temporary screenshots to `frontend/test-results/qa-4-mobile-audit/` (visually inspect them, then clean up or leave gitignored — never commit!) across:
- **`375×667` (iPhone SE — Light mode):** All 10 routes + key expanded drawers/editors/pickers (tightest real phone width; catches wrapping/clipping invisible at `390px`).
- **`390×844` (iPhone 14/15 — Light AND Dark mode):** All 10 routes (`/login`, `/register`, `/onboarding` Steps 1–5, `/`, `/meals`, `/meals/:mealId`, `/shopping`, `/staples`, `/deals`, `/insights`, `/settings`) plus interactive overlays/drawers (`Customize this week`, Reroll/action menus, Breakfast/Lunch pickers, `MealEditor`, `WeekGenerationProgress`, `Already at home` drawer).
- **`1440×900` (Desktop — quick flow & parity spot-check):** Identify any general usability or workflow issues that affect both desktop and mobile (e.g., navigation ambiguity, Settings save ergonomics, missing confirmations, redundant clicks).

---

## 3. Required Audit Dimensions

### 3.1 Input Mechanics, Keyboards & Numeric Control Ergonomics *(High Priority)*
Inspect **every** `<input>`, `<select>`, `<textarea>`, range slider, and inline editor across `frontend/src/` — both in code and live in Playwright:
- **Clearing & Retyping Numeric Inputs:** Reproduce the reported leading-zero bug in `SettingsPage.tsx` (`Dinners per week (1–7)`) and `WeeklyPlanSection.tsx` (`Dinners this week`), and systematically test clearing/retyping/pasting invalid input in every other numeric/decimal/ZIP field (`MealEditor.tsx`, `RoutinesManager.tsx`, `StaplesPage.tsx`, `StoresStep.tsx`, `SettingsPage.tsx` schedule minutes, etc.).
- **Mobile Control Fit:** Flag every constrained numeric field (like `1–7` dinners/week or `15/30/45/60` active minutes) that currently uses raw free-typing instead of a touch-friendly stepper (`−` / value / `+`) or quick-pick chips.
- **iOS Safari Focus Auto-Zoom Check:** Measure computed `font-size` of every `<input>`, `<select>`, and `<textarea>` at `375px` and `390px`. (Note: `.input` in `frontend/src/index.css` currently sets `text-sm` = `14px`, which forces iOS Safari to zoom the viewport on every tap!)
- **Keyboard Hints & Form Polish:** Audit `inputMode`, `autoComplete`, `enterKeyHint`, submit-on-Enter behavior, inline validation clarity, and whether the virtual keyboard / bottom nav bar obscures focused fields or primary submit buttons.
- **Touch Slider Ergonomics:** Test `NewMealRatioSlider` (`0–100%`) at `375px` and `390px` for thumb size, accidental drag while scrolling vertically, and readability of labels/values.

### 3.2 Touch Targets, Crowding & Safe-Area Ergonomics
Programmatically measure rendered bounding boxes of all interactive controls on every route at `375×667` and `390×844`:
- Flag interactive controls below `44×44px` (prioritizing anything `< 36px` tall/wide or cramped `< 8px` from an adjacent button).
- Specifically audit **destructive / disruptive controls near frequent taps** — e.g., the top-right `Sign out` icon in `AppShell.tsx` mobile header (`min-h-8 min-w-8` right next to Theme / Deals with zero confirmation!), delete meal buttons, remove family-member buttons, and `Regenerate Week`.
- Check fixed bottom navigation (`MOBILE_NAV_ITEMS`) clearance (`pb-24` vs. sticky/fixed action bars, drawers, and bottom-most Save buttons), safe-area padding, and any `hover:`-only visual affordances that lose discoverability on touch devices.

### 3.3 Mobile Navigation, Header & Information Architecture
Critically evaluate `AppShell.tsx` and cross-page navigation on a phone:
- Currently mobile splits navigation across **5 bottom tabs** (`This Week`, `Meals`, `Shopping`, `Staples`, `Settings`) AND **4 header controls** (`Insights`, `Deals`, `Theme`, `Sign out`) in a single sticky top bar.
- Audit how this behaves at `375px` and `390px`: Is the top header visually noisy or cramped? Should `Deals` and `Insights` stay in the header, move into a cleaner overflow/profile menu, or be rebalanced? Should `Sign out` and `Theme` live inside `Settings` (or a compact account menu) to reclaim breathing room and eliminate accidental logouts?
- Check navigation depth, back-button ergonomics (especially `/meals/:mealId` returning to `/` vs. `/meals`), active tab clarity, and discoverability of key secondary features (`Customize this week`, `Household Profile`, `Saved Store Products`, `Breakfasts & Lunches` tab under `/staples`).

### 3.4 Context-of-Use & End-to-End Flow Audit (5 Core Journeys)
Walk every journey end-to-end as a real parent on a phone and evaluate **tap count, cognitive load, scroll fatigue, feedback clarity, and recovery from mistakes**:
1. **Onboarding Flow (`/register` → `/onboarding` Steps 1–5 → Launch Screen → `/`):**
   - Measure scroll height per step; evaluate whether step Back/Next controls are easy to reach with a thumb (e.g., sticky footer vs. scrolling past 60+ starter staple chips!), how clear optional vs. required steps are, and how gracefully step state survives accidental back-navigation or refresh.
2. **Weekly Planning Flow (`/` `This Week`):**
   - Measure average dinner card height on `390×844` (how many cards or fractions of a card fit above the fold?).
   - Evaluate the `Customize this week` accordion (density of controls, day-type 7-day grid on narrow phones, `Week notes`), Reroll / slot-action menu ergonomics on touch, `+ Favorite` + Thumbs Up/Down placement, Breakfast & Lunch common-option pickers (tapping chips, typing custom options, managing 3 kids on a narrow screen), and `WeekGenerationProgress` visual clarity.
3. **Meal Library (`/meals`) & Cooking View (`/meals/:mealId`):**
   - Evaluate adding a meal casually or via URL on a phone, filtering/searching a 20+ meal library, and editing a meal in `MealEditor` (component/ingredient rows on `375px` & `390px`).
   - Evaluate `/meals/:mealId` specifically as a **hands-busy kitchen cooking screen**: How much vertical space do the header/photo/tags take before Ingredients & Steps appear? Can a cook check off ingredients/steps or keep track of their place? Are Kid Fork and pre-prep notes scannable without hunting?
4. **In-Store Shopping (`/shopping`), Staples (`/staples`) & Deals (`/deals`):**
   - Test rapid one-handed check-off of 10+ items on `/shopping`: Is checkbox hit area generous? Does checking an item cause disorienting layout shift / scroll jump? How smooth is `In pantry` auto-check visibility, reassigning a store, adding a quick in-aisle item, opening a saved product link, and using the `Already at home` drawer?
   - Test `/staples` 3-tab bar (`Always in Pantry`, `Buy Weekly`, `Breakfasts & Lunches`) at `375px` and `390px` for label wrapping, clarity of tab purpose, and add/toggle speed.
   - Test `/deals` store pills, category filters, and 1-tap `Add to List` feedback on mobile.
5. **Settings (`/settings`) & Insights (`/insights`):**
   - Measure total scroll height of `/settings` on `390×844` and count distinct `Save` actions across sections. Audit whether users can edit fields in one section and forget to tap Save (no dirty-state indicator or jump navigation / collapsible accordions), how People/Allergies/Appliances/Schedule/Stores/Profile sections feel on mobile, and whether `/insights` metrics & overdue-favorite actions render cleanly on narrow screens.

### 3.5 Visual Polish, State Handling & Accessibility
- Check Light AND Dark mode contrast, border legibility, focus rings, badge/pill wrapping, long meal/ingredient/store-name truncation, and empty/loading/error states across all 10 routes.
- Check toast/inline-feedback visibility on long mobile pages (if a Save confirmation renders at the top or bottom of a tall section, does a phone user actually see it?).
- Confirm zero uncaught `pageerror`, zero `console.error`, and zero unexpected `4xx`/`5xx` responses across the full walkthrough.

---

## 4. Deliverable Format (`docs/qa/qa-4-mobile-ux-audit-report.md`)

Write a crisp, high-signal, evidence-backed engineering & UX report structured into these exact 6 sections:

1. **Executive Summary:**
   - Severity summary table (`P0` Broken/Blocker, `P1` High-friction daily mobile pain, `P2` Moderate usability/polish issue, `P3` Nice-to-have refinement).
   - Short readiness scorecard (1–5 rating + 1-sentence verdict) for each of the 3 mobile contexts: **Couch Planning**, **In-Store Shopping**, and **Kitchen Cooking**, plus **First-Time Onboarding**.
   - Top 5 highest-leverage wins to prioritize first.
2. **Quantitative Mobile Measurements Table:**
   - One row per route (plus Onboarding Steps 1–5) across `375×667` and `390×844` (Light & Dark): `scrollWidth > clientWidth` overflow (px), count of `< 44px` touch targets (noting worst offenders), count of `< 16px` mobile inputs, total page height (px & viewport multiples), and console/network hygiene status.
3. **Complete Input & Numeric Control Audit Table:**
   - Every numeric, constrained, and key form input across `frontend/src/` with `file:line`, current element/attributes, tested clear-and-retype behavior (including explicit verification of `SettingsPage.tsx` and `WeeklyPlanSection.tsx` leading-zero bugs), computed mobile `font-size`, and recommended mobile-friendly replacement control.
4. **Prioritized Findings Catalog (`UX-F01` … `UX-FNN`):**
   - Ordered strictly `P0` → `P1` → `P2` → `P3`.
   - Every finding MUST include:
     - **ID · Severity · Category · Effort (`XS`/`S`/`M`/`L`) · Scope (`Frontend-only` or `Full-stack`)**
     - **Where:** Route(s), viewport(s), and exact `file:line` source reference(s)
     - **Observed / Repro:** Concrete steps, measured values (px, vh, tap counts), and visual screenshot observations
     - **Why It Hurts:** Practical impact on a busy parent using a phone
     - **Recommended Fix:** Specific, actionable engineering/UX change
   - Do NOT pad with vague generic advice ("improve spacing", "consider animations")—every finding must point to a concrete observed issue or measured friction point in SupperGrid!
5. **Strategic Usability & Flow Proposals (Astra 6.3 Deep Synthesis):**
   - 5 to 8 thoughtfully reasoned **structural UX / workflow / IA proposals** (beyond simple bug fixes) that could meaningfully elevate SupperGrid's daily mobile experience — e.g., rethinking mobile header/nav layout, Settings section navigation/dirty-state, in-store shopping mode polish, hands-busy cooking view ergonomics, or onboarding sticky footer / step friction.
   - For each proposal, clearly state: **Current Friction → Proposed Design → Trade-offs & Scope → Expected User Payoff**.
6. **Recommended Implementation Sprint Plan:**
   - Group the findings and optional strategic proposals into **2–4 crisp, PR-sized Devin Lite increments** (e.g., `UX6-A`, `UX6-B`, `UX6-C`), clearly separating **Quick High-Impact Fixes** (safe, unambiguous bugs like numeric inputs, iOS `16px` input font size, touch targets, header safety) from **Design-Decision Proposals** requiring product-owner sign-off first.

---

## 5. Quality Gates & Self-Review (`AGENTS.md`)

Before opening the PR, inspect `git status` and `git diff main...HEAD` line by line and verify:
- [ ] **Strictly Report-Only:** `git diff --name-only main...HEAD` contains **ONLY** `docs/qa/qa-4-mobile-ux-audit-report.md` (zero edits to `backend/app/`, `frontend/src/`, `extension/`, `frontend/e2e/`, or CI; zero committed PNGs/traces/scripts).
- [ ] Every finding cites verified `file:line` references from `main` AND concrete live Playwright mobile measurements / visual observations from both `375×667` and `390×844` (Light & Dark).
- [ ] The reported leading-zero numeric input bug (`Dinners per week` in Settings and `Dinners this week` in Customize) is verified, explained, and checked across all sibling numeric controls.
- [ ] Zero personal LAN IPs, hostnames, local machine paths, credentials, or production URLs (`suppergrid.com`) appear anywhere in the report or PR description.
- [ ] Existing offline Playwright suite (`scripts/run_e2e.sh`) and repo checks remain clean and unaffected.
