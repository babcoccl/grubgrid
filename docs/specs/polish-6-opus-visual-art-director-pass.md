# Spec: POLISH-6 — Claude Opus 5.6 Live Visual Art-Director Inspection & Surgical Polish Pass

> **Spec ID:** `POLISH-6`  
> **Status:** Ready for Devin.ai *(capstone visual polish pass after `POLISH-1`–`POLISH-5` — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-6-visual-art-director-polish`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(live visual screenshot critique across Light & Dark + surgical design/CSS refinement)*  
> **Outpost Required:** **No** *(100% offline local Postgres `suppergrid_e2e` + stub FastAPI + Vite preview + Playwright)*  
> **Prerequisites:** `POLISH-1`–`POLISH-5` merged to `main` (Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/qa/qa-5-visual-craft-and-motion-report.md`

---

## 1. Objective

Five sequential visual PRs (`POLISH-1` through `POLISH-5`) just landed across 30+ frontend files—introducing self-hosted editorial typography (`Source Serif 4` + `DM Sans`), warm surface elevation, illustrated culinary plate fallbacks, Tonight's hero band, tactile checkmarks & progress bars, slide-up `MobileSheet`, `DayScheduleStrip`, `GlidingTabs`, `SmoothDisclosure`, `EmptyStateCard`, and Insights SVG visuals.

Now act as a **Principal Product Designer & Art Director** executing a **live visual inspection and surgical polish pass**:
1. **Inspect the live rendered app** across mobile (`375×667` iPhone SE, `390×844` iPhone 14/15 Light & Dark) and desktop (`1440×900` Light & Dark) by capturing temporary screenshots into `frontend/test-results/polish-6-review/` (gitignored — NEVER commit!) and studying every single route + interactive overlay with fresh eyes.
2. **Fix every unambiguous visual seam, spacing/alignment inconsistency, Light/Dark contrast imbalance, sticky-layer clash, and micro-interaction rough edge directly in one tight, clean frontend-only PR.**
3. **Do NOT scope-creep:** keep all existing user flows, routes, API contracts, safety gates, and accessibility guarantees intact; list any larger optional future redesign ideas in the PR description instead of rewriting architecture.

---

## 2. Live Visual Inspection Matrix (Required Before Editing)

Spin up the isolated offline local stack matching `scripts/run_e2e.sh` (Postgres 16 `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview build of `frontend/`). Seed a rich daily-driver family household (2 adults + 3 kids, allergies, 12+ meals with mixed photos & unpictured plates, full 5-night week with `Tonight` active + multiple prep notes + Breakfast/Lunches, 25+ shopping items across 3 stores with `In pantry` & checked items, Staples across both tabs + routines, Deals, Insights with ratings, Settings) PLUS a fresh account for `/login`, `/register`, `/onboarding` Steps 1–5, and empty states.

Capture temporary screenshots into `frontend/test-results/polish-6-review/` (gitignored — NEVER commit!) and visually inspect every surface in **`375×667` Light**, **`390×844` Light & Dark**, and **`1440×900` Light & Dark**:
1. **Auth & Onboarding:** `/login`, `/register`, `/onboarding` Steps 1–5 (including sticky footer clearance & active mobile step label), `OnboardingLaunchScreen`, and `WelcomeEasterEggOverlay`.
2. **This Week (`/`):** Initial load (Tonight cream hero band + compact sage prep strip + first dinner cards), expanded `Customize this week` (`DayScheduleStrip` + `IntegerStepper` + `NewMealRatioSlider`), mobile `MobileSheet` for Reroll & in-place `Pick a saved meal…`, expanded Breakfast/Lunch pickers, and `WeekGenerationProgress`.
3. **Meals (`/meals`) & Recipe Detail (`/meals/:mealId`):** Visual meal cards (photographed + illustrated plate fallback side by side), Search + `GlidingTabs` + `Show examples`, Meal Detail editorial masthead + `4:3` image/plate + pinned two-track Cooking Progress bar while scrolled mid-recipe + failed-image fallback.
4. **Shopping (`/shopping`), Staples (`/staples`) & Deals (`/deals`):** Promoted trip summary + collapsed/expanded `+ Add item` + per-store progress bar + `"Store complete"` badge + floating Undo toast + `Already at home` disclosure; Staples primary tabs + gliding subordinate `Buy Regularly` / `Always in Pantry` + grouped aisle cards; Deals quiet category wash + tabular pricing + tactile `Add → ✓`.
5. **Insights (`/insights`) & Settings (`/settings`):** Top-rated spotlight card + `36px` SVG Kid-Fork ring + Deal Adoption bar + gliding period tabs; Settings sticky 6-section jump bar + `DayScheduleStrip` Weekly Schedule + unsaved-changes sticky bar + `Account & Appearance`.
6. **Empty States:** Verify `EmptyStateCard` composition and vertical centering/balance across empty routes.

---

## 3. Targeted Art-Director Polish Checklist (What to Look For & Fix)

Inspect for and cleanly fix any real visual seams you observe across the rendered screenshots:
1. **Cross-Page Visual Coherence:**
   - Consistent `<h1>` serif scale, vertical rhythm, section spacing (`space-y-*`), card padding, and border-radius hierarchy between `.card` (utility) and `.card-raised` (food/hero) across all routes.
   - Verify `.font-editorial` headings wrap cleanly (`text-wrap: balance`) without awkward 1-word orphans or crowding adjacent buttons/badges on `375px` and `390px`.
2. **Light & Dark Mode Harmony:**
   - Ensure Dark Mode surfaces (`canvas` → `card` → `card-raised` → `surface-cream` / `surface-sage` → `input` → `surface-floating`) have crisp, appetizing separation without washed-out text, muddy borders, or overly harsh contrast spikes.
   - Verify `.surface-cream`, `.surface-sage`, `.callout-kid`, and `Illustrated Plate Fallback` gradients look genuinely warm and cohesive in **both** Light and Dark modes (WCAG AA `>= 4.5:1` for all text, `>= 3:1` for UI boundaries!).
3. **Sticky-Layer Stacking & Mobile Clearance:**
   - Audit every sticky/fixed combination on `375×667` and `390×844`:
     - Mobile sticky `<header>` (`AppShell`) + sticky `Settings` jump bar
     - Mobile sticky `<header>` + sticky pinned Cooking Progress bar on `MealDetailPage`
     - Fixed mobile bottom nav + sticky `OnboardingStepFooter` / floating Shopping `Undo` toast / Settings `Unsaved changes` bar / `MobileSheet`
   - Ensure crisp `z-index` layering, seamless frosted alignment (no 1–2px gap lines peeking between stacked sticky bars!), and clean `scroll-mt-*` offsets.
4. **Micro-Interaction & Motion Feel:**
   - Verify `GlidingTabs` indicator alignment (zero clipped text, crisp pill padding, clean snap on resize/wrap), mobile bottom-nav active lozenge alignment across all 5 tabs, `SmoothDisclosure` open/close smoothness without jumpy borders, `MobileSheet` visual polish & spacing, `TactileCheckmark` crispness, and full `prefers-reduced-motion: reduce` safety.
5. **Component & Typographic Refinements:**
   - Polish any awkward badge clusters, uneven icon baselines, cramped button pairs, or leftover raw/unpolished sub-panels still feeling slightly "data-entry" (e.g., tightening spacing/borders inside `MealEditor`, `RoutinesManager`, `StaplesPage`, or `SettingsPage` sections without altering their functional behavior or test contracts).
6. **Capture "After" Screenshots & Verify:**
   - Re-run your local screenshot capture after applying fixes (still strictly gitignored in `frontend/test-results/`!) and visually confirm every single fix improved the rendered screens across `375px`, `390px` (Light & Dark), and `1440px` (Light & Dark)!

---

## 4. Strict Guardrails (Non-Negotiable)
- **Frontend-only visual/CSS/layout polish:** Zero edits to `backend/app/`, `extension/`, or database schemas; zero new runtime npm packages (no Framer Motion, no chart libraries, no external CDN fonts).
- **Zero regressions to `UX6` & `POLISH-1`–`5` invariants:**
  - Every editable mobile input remains `>= 16px` (`text-base sm:text-sm`).
  - Primary mobile touch targets remain `>= 44×44px` (`>= 48px` shopping check rows).
  - Shopping 10-check scroll stability remains exact (`scrollY` unchanged).
  - Zero horizontal overflow at `375px` and `390px`.
  - All allergy safety badges, confirmation guards, dirty-state warnings, and keyboard/focus traps remain 100% intact.
- **No committed screenshots or temporary scripts:** Ensure `frontend/test-results/` stays clean/untracked so zero binary images or one-off capture scripts enter Git.
- **Strict Sanitization:** Zero personal emails, real names, local paths, LAN IPs, or production URLs anywhere in the diff or PR text.

---

## 5. Verification & Acceptance Criteria
1. **Visual Before/After Summary in PR Description:**
   - List every concrete visual seam found and fixed (grouped by screen/component, with exact `file:line` references), plus a short **"Optional Future Design Ideas"** section for anything intentionally left out of scope.
2. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass cleanly (report final JS/CSS gzip sizes confirming negligible delta!).
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green across desktop and `@mobile` (`375px` & `390px`, Light & Dark).
