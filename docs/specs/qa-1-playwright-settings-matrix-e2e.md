# Spec: QA-1 — Automated Playwright Settings-Matrix E2E Suite & Functional UI Audit (Report-Only)

> **Spec ID:** `QA-1`  
> **Status:** Ready for Devin.ai *(run after `UX4-A` merges to `main`)*  
> **Target Branch:** `test/qa-1-playwright-settings-matrix-e2e`  
> **Recommended Devin Model:** Higher *(full-stack Playwright harness, Postgres+FastAPI+Vite orchestration, comprehensive Settings configuration matrix, CI integration, and thorough UX/functional bug reporting)*  
> **Prerequisites:** `PHASE-4B` & `UX4-A` merged (`main` at Alembic `0018`)  
> **Reference Docs:** `AGENTS.md`, `docs/03-phased-roadmap.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

---

## 1. Objective

Build a permanent, **100% offline** real-browser **Playwright E2E test suite** wired into GitHub Actions CI, exercise the entire user-facing application across every **Settings configuration combination**, and produce a structured **Findings Report (`docs/qa/qa-1-ui-settings-matrix-report.md`)** for human + architect review:
1. **Strict Report-Only Posture (DO NOT Edit App Logic):**
   - Do **NOT** modify application code in `backend/app/` or `frontend/src/`!
   - If a test uncovers a genuine functional, state, accessibility, layout, or console-error bug in SupperGrid, record full reproduction steps, expected vs. actual behavior, console/network logs, and suspected file/line references in `docs/qa/qa-1-ui-settings-matrix-report.md`, and mark that specific assertion `test.fixme('QA-1 Finding #N: ...')` so CI remains green while every bug is surfaced transparently!
2. **Real Full-Stack Local Harness (Zero Production DB Access):**
   - Runs against an isolated local PostgreSQL 16 database, real FastAPI (`APP_ENV=test`, offline stub adapters for LLM/Flipp/SearXNG/Pixabay/Instacart), and built Vite SPA (`vite preview`) inside Playwright Chromium.
3. **Permanent CI Protection (`.github/workflows/ci.yml`):**
   - Add a dedicated `e2e` job in `.github/workflows/ci.yml` (and `npm run test:e2e` script in `frontend/package.json`) so every future PR gets automated real-browser regression coverage.

### Explicit Non-Goals (Out of Scope for QA-1)
- Do **NOT** touch `backend/app/` or `frontend/src/` application code (report findings only!).
- Do **NOT** touch the production DS920+ database or `https://suppergrid.com`.
- Do **NOT** make live external LLM/internet calls inside Playwright CI tests (live Qwen 3.6 testing is `QA-2`).

---

## 2. Playwright Harness Architecture (`frontend/e2e/`)

1. **Dependencies & Scripts (`frontend/package.json`, `frontend/playwright.config.ts`):**
   - Add `@playwright/test` as a `devDependency` in `frontend/package.json`.
   - Add `"test:e2e": "playwright test"` script to `frontend/package.json` (and update `AGENTS.md` quality gates section if appropriate).
   - Configure `frontend/playwright.config.ts`:
     - Base URL pointing to local Vite preview (`http://127.0.0.1:4173`), talking to local FastAPI (`http://127.0.0.1:8000` with `VITE_API_BASE_URL=http://127.0.0.1:8000`).
     - Desktop project (`1440×900`) and Mobile viewport smoke project (`390×844`).
     - Retain trace & screenshot on failure (`trace: 'retain-on-failure'`, `screenshot: 'only-on-failure'`; ensure `playwright-report/` and `test-results/` are `.gitignore`d!).
   - Provide a clean local orchestrator script (`scripts/run_e2e.sh` or Playwright `webServer` entries) that runs `alembic upgrade head`, boots Uvicorn (with offline stub adapters + `CORS_ORIGINS=http://127.0.0.1:4173`), builds/previews the frontend, executes Playwright, and shuts both servers down cleanly.
2. **Global Console & Network Hygiene Fixture (`frontend/e2e/fixtures.ts`):**
   - Wrap every Playwright test with automatic listeners that collect:
     - Any `pageerror` (uncaught JS exception)
     - Any `console.error`
     - Any HTTP `>= 500` API response (and unexpected `4xx` outside negative-path tests)
   - Assert zero uncaught errors/5xx per test (logging any violations directly into the findings report!).

---

## 3. Comprehensive Settings Matrix & User-Facing Test Scenarios (`frontend/e2e/`)

Organize clean, readable spec files in `frontend/e2e/` covering every user-facing feature and Settings interaction:

### 3.1 `01-onboarding-and-auth.spec.ts`
- Register fresh household, complete all 5 Onboarding steps (stores, allergies gate, starter staples, first meals), verify landing on `/` ("This Week") ready to plan.
- Verify Sign out → Sign back in preserves session cleanly; verify second household registration isolates data completely (zero cross-tenant visibility).

### 3.2 `02-settings-allergies-and-people-matrix.spec.ts`
Test all 3 allergy regimes end-to-end across Settings → Meals → Meal Detail → This Week:
1. **No allergies configured:** Verify zero `SafetyBadge` clutter on Meals, Detail, and This Week.
2. **Per-person non-blocking allergy (`block_household_plan=False`):** Add child `"Emma"` (`allergies=["milk"]`, hard-block OFF) → add a meal with `"cheddar cheese"` → verify meal IS still allowed on This Week AND displays a bold named red alert pill (`Emma: milk allergen`) on Meals, Detail, and This Week!
3. **Hard household / opt-in blocking allergy:** Enable household-level `"peanuts"` (or toggle `block_household_plan=True` on a person) → verify peanut meal shows `Allergen conflict` and is excluded from generated plans!
4. **Hidden-source allergen check in UI:** Meal containing `"soy sauce"` alerts a person with `"wheat"` allergy; `"gluten-free soy sauce"` does NOT alert `"wheat"`.

### 3.3 `03-settings-toggles-appliances-and-schedule.spec.ts`
Flip every major planning/UI toggle in Settings and verify downstream propagation across every page:
1. **`Enable Kid Fork notes` toggle (`true` ↔ `false`):**
   - ON: Kid Fork icon pills appear on This Week, Kid Fork inputs appear in Meal Editor.
   - OFF: Kid Fork pills, callouts, and editor inputs disappear completely across This Week, Meals, and Meal Detail!
2. **`Show Breakfast & School Lunch on This Week` toggle (`true` ↔ `false`):**
   - ON: Quiet 2-line Breakfast & Lunches footer renders **above** `FeedbackBar` (with `FeedbackBar` bottommost!).
   - OFF: Footer hides completely without layout glitches.
3. **Kitchen Appliances & Weekly Schedule:**
   - Toggle off `Instant Pot` and set Tuesday `max_active_minutes=30` (`"Soccer night"`), Wednesday `default_slot_type="leftovers"` → regenerate week → verify Wednesday automatically plans as `Leftovers`, Tuesday shows its schedule chip (`Soccer night · ≤30m`), and unowned-appliance / over-budget warnings appear cleanly.
4. **Planning Defaults (`default_dinners_per_week`, `default_new_meal_ratio`, `preferred_recipe_sites`):**
   - Change `default_dinners_per_week` from `5` to `3`, save, reload, verify This Week reflects updated default cleanly.

### 3.4 `04-this-week-meals-and-breakfast-lunch.spec.ts`
Exercise every interaction on **This Week** and **Meals**:
1. Generate week, verify no Lock/Draft UI exists, `Customize this week` expands in-place from its own header, `Use weekly store deals` is a clean checkbox.
2. Verify compact `+ Favorite` pill sits in top header of `New Idea` cards and upgrades card to `Favorite` on click.
3. Verify `Reroll ▾` dropdown rerolls a night AND supports `Pick a saved meal…`, `Switch to Leftovers`, `Switch to Eat Out`, `Skip night` (with zero `Edit Night` button clutter).
4. Verify inline `✎` on Breakfast (add breakfast shopping item OR assign a Prepared Meal) and inline `✎` on Lunches (select child `"Emma"`, add `"Sandwich bread"` `Main` + `"Apples"` `Snack`, toggle `Pack` ↔ `School + snacks` ↔ `Off`) flow straight into Shopping List quantities!
5. Meals library & Meal Detail: add casual meal, add URL meal, verify no `"text casual"` pills, direct in-place `Edit` expands without route change, unburied `Delete` confirms & removes, Meal Detail renders compact plain-text ingredients (zero checkboxes/category pills), displays Similar Recipes & Citations (`Find similar recipes`), shows context-aware `Back to This Week` link, and renders cached meal photo or clean icon fallback.

### 3.5 `05-deals-shopping-staples-and-navigation.spec.ts`
Exercise **Deals**, **Weekly Shopping List**, **Staples**, **Insights**, **Theme**, and **Navigation**:
1. **Deals:** Refresh deals, search by category (`"Bakery"`) and store (`"Hannaford"`), verify no `Import Flyer Text` header button, no `Flipp` pill or Delete icon on synced tiles, click `+ Add to List` → flips to `✓ On List`.
2. **Shopping List:** Verify `Refresh from This Week`, live filter box, fuzzy dedup (Staple `"Eggs"` + Recipe `"1 large egg"` → 1 merged `"Eggs"` row!), deal-vendor routing (Shaw's deal lands under Shaw's, 1-click `→ Hannaford` and `Move all to Hannaford` move items cleanly!), Saved Store Product inline link & `★ Saved product` display, single dismiss icon moving meal item to collapsed `Already at home` undo drawer, and explicit `Digital Cart Supported` (Aldi) vs `Manual List + Saved Links` (Hannaford) badges.
3. **Staples:** Verify no Cadence/Group dropdowns or mystery slider, test `+ Add to List` / `✓ On Next List`, and verify `Breakfasts & Lunches` tab works cleanly.
4. **Navigation, Sticky Sidebar & Mobile:**
   - Desktop: verify `Insights` sits right above `Settings` at bottom of sidebar AND remains visible inside viewport (`boundingBox().y < viewportHeight`) even after scrolling to the bottom of a long Deals page!
   - Toggle Dark / Light theme cleanly without broken contrast or errors.
   - Mobile (`390×844`): verify 5-tab bottom nav renders cleanly with zero horizontal overflow (`scrollWidth <= clientWidth`) across all core pages.

---

## 4. CI Integration (`.github/workflows/ci.yml`)

Add an `e2e` job to `.github/workflows/ci.yml`:
- Spins up `postgres:16-alpine` service container (same pattern as `backend` job).
- Installs Python backend deps (`backend`), Node deps (`frontend`), and Playwright Chromium (`npx playwright install --with-deps chromium`).
- Runs `alembic upgrade head`, starts FastAPI (`APP_ENV=test`) + built Vite preview, and executes `npm run test:e2e`.
- Uploads `frontend/playwright-report/` as a workflow artifact on failure for instant debugging.

---

## 5. Findings Report Deliverable (`docs/qa/qa-1-ui-settings-matrix-report.md`)

Write a crisp, evidence-backed Markdown report at `docs/qa/qa-1-ui-settings-matrix-report.md` containing:
1. **Executive Summary:** Total scenarios executed, pass count, `fixme`/bug count, Desktop vs. Mobile viewport status.
2. **Settings Matrix Coverage Table:** Every Settings knob tested × downstream pages verified × Pass/Finding status.
3. **Prioritized Findings List (`P0` Broken / `P1` Functional Bug / `P2` UX Friction / `P3` Cosmetic):**
   For each finding:
   - Short title & severity
   - Exact reproduction steps
   - Expected vs. actual behavior
   - Console/network error snippet (if any)
   - Suspected file/line location (without modifying app code!)
4. **Clean-Bill Confirmation:** Explicit list of flows that passed with zero console errors, zero 5xxs, and zero horizontal overflow on mobile.

---

## 6. Acceptance Criteria
- `npm run test:e2e` runs cleanly end-to-end against local Postgres 16 + FastAPI + Vite with 100% offline stub adapters.
- `.github/workflows/ci.yml` `e2e` job passes green in CI.
- **Zero edits to `backend/app/` or `frontend/src/`** (strictly report-only!).
- `docs/qa/qa-1-ui-settings-matrix-report.md` is thorough, sanitized (zero personal data/secrets), and actionable for architect review.
- Existing backend, frontend, and extension CI checks remain 100% green.
