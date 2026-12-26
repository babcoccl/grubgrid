# Spec: QA-5 — Visual Craft, Motion Language & Consumer-App Polish Audit

> **Spec ID:** `QA-5`  
> **Status:** Ready for Devin.ai *(strictly report-only — run on latest `main`, post-`UX6-F`)*  
> **Target Branch:** `test/qa-5-visual-craft-and-motion-audit`  
> **Recommended Devin Model:** **Astra 6.3** *(senior consumer product design, visual hierarchy, editorial typography, tactile motion language & visual screenshot critique)*  
> **Outpost Required:** **No** *(100% offline against isolated local Postgres `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview)*  
> **Prerequisites:** Latest `main` (post-`UX6-A`–`UX6-F`, Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/qa/qa-4-mobile-ux-audit-report.md`

---

## 1. Objective

After `UX6-A`–`UX6-F`, SupperGrid is functionally solid and mobile-ergonomic—yet visually it still feels closer to a **clean data-entry utility app** (uniform white rounded boxes, system sans-serif text everywhere, instant state snaps, raw `<select>` and form grids) than a **sleek, modern, appetizing consumer kitchen app** (think *NYT Cooking × Things 3 × Linear × Apple Craft*).

This spec directs Devin (running **Astra 6.3**) to act as a **Staff Consumer Product Designer & Motion Systems Lead** performing a **hands-on visual craft, micro-interaction, and motion audit** of the live rendered SupperGrid SPA across mobile (`390×844` Light & Dark) and desktop (`1440×900` Light & Dark).

Your goal is **NOT** to re-audit functional bugs already solved in `UX6`—it is to diagnose **why each screen still feels like "data entry with text fields and buttons"** and deliver a **concrete, tasteful, implementable visual & motion blueprint** (`docs/qa/qa-5-visual-craft-and-motion-report.md`) that elevates SupperGrid into a genuinely sleek, dynamic, joyful daily-driver app without sacrificing speed, readability, accessibility, or `UX6` mobile ergonomics!

### Strict Report-Only Boundary (Non-Goals for `QA-5`)
- **Do NOT modify any application code** under `backend/app/`, `frontend/src/`, or `extension/`.
- **Do NOT modify `frontend/e2e/`, `package.json`, or CI workflows** in this PR.
- **Do NOT commit binary screenshots, Playwright traces, or throwaway audit scripts** (`frontend/test-results/` is gitignored and should be used temporarily during your session to capture and visually inspect screens).
- Commit **ONLY**:
  - `docs/qa/qa-5-visual-craft-and-motion-report.md`
- **STRICT SANITIZATION:** Never include personal LAN IPs, hostnames, local machine paths, credentials, real emails/names, or production URLs anywhere in the report or PR text.

---

## 2. Live Visual Inspection Method

Spin up the isolated local stack matching `scripts/run_e2e.sh` (Postgres 16 `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview build of `frontend/`). Seed a rich, realistic family household (2 adults + 3 kids, allergies, 12+ meals including photos and unpictured meals, generated 5-night week with `Tonight` active + Breakfast/Lunches + `Customize this week`, populated 30-item multi-store shopping list with `In pantry` & checked items, Staples, Deals, Insights with feedback history, Settings, plus a fresh account walking `/login`, `/register`, `/onboarding` Steps 1–5, and the `UX6-F` Welcome Overlay).

Capture temporary screenshots into `frontend/test-results/qa-5-visual-audit/` (gitignored — NEVER commit!) and **visually inspect every major screen** in:
- **`390×844` Mobile (Light AND Dark)** — primary consumer experience
- **`1440×900` Desktop (Light AND Dark)** — editorial layout rhythm & whitespace
- **Key interactive states:** empty states, loading/generation progress, open `Customize this week`, open Reroll/Breakfast/Lunch pickers, Shopping mid-trip (half-checked) vs. store-complete, Meal Detail cooking checklist mid-cook, Onboarding Steps 1–5.

Also read `frontend/src/index.css`, `frontend/index.html`, `frontend/package.json`, and each page/component file so every proposal is grounded in SupperGrid's actual Tailwind v4 + React 19 + `lucide-react` architecture.

---

## 3. Seven Required Craft & Polish Audit Pillars

### Pillar 1 — Editorial Typography, Hierarchy & Brand Personality
Audit current typography (`index.css`, `index.html`, headings, card titles, prices, cook times, pills):
- Diagnose where uniform system-sans headings and flat weight hierarchy make screens read like admin forms.
- Propose a **specific, tasteful Warm Kitchen Editorial font pairing** (e.g., an expressive display serif/editorial heading face for page titles & recipe names paired with a crisp modern sans for UI controls, plus `tabular-nums` for times, counts, percentages, and prices).
- Evaluate **bundle & loading trade-offs** (`@fontsource/*` self-hosted offline-safe subsets vs. Google Fonts with `font-display: swap`), exact scale tokens (`h1`, `h2`, card title, body, eyebrow, meta), and how to keep dark mode equally crisp.

### Pillar 2 — Surface Depth, Color Rhythm & "De-Forming" Data-Entry Screens
Audit SupperGrid's uniform `.card` (`rounded-2xl border bg-white p-5 shadow-xs`) and form-heavy surfaces:
- Identify the specific spots where "box-inside-a-box + gray borders + raw `<input>`/`<select>` stacks" make the app feel clinical.
- Propose a **cohesive surface elevation & tint hierarchy** extending `ADR-0010` (warm stone canvas, subtle warm cream/sage/amber tinted hero bands, soft layered shadows instead of heavy borders everywhere, elevated glass/frosted sticky bars and sheets, crisp Dark Mode depth without muddy gray-on-gray).
- Identify **specific raw form controls that should become sleek tactile consumer UI** (e.g., visual day-pill strip instead of 7 stacked `<select>` boxes in `Customize`, appetizing illustrated/gradient fallback cards when a dinner lacks a photo, sleek segmented controls & visual cards in Onboarding/Settings, compact inline progress meters on Shopping & Cooking).

### Pillar 3 — Cohesive Motion & Transition Language (Sleek, Fast, Never Gimmicky!)
Design a **restraint-first motion system** tailored to a fast daily-driver utility (think `150–280ms` snappy easing curves—never slow `600ms+` animations that get in the way of a hurried parent!):
1. **Architecture Decision (Recommend Clearly With Trade-Offs):**
   - Compare **Option A: Pure CSS transitions/keyframes + native View Transitions API / CSS `@starting-style`** (0 kB JS, zero dependency risk) vs. **Option B: Adding `motion` (Framer Motion) or a micro-utility like `@formkit/auto-animate`** (layout animations, shared `layoutId` sliding tab pills, spring physics, swipeable bottom sheets, bundle size cost). Give an opinionated recommendation for SupperGrid!
2. **Concrete Motion Tokens:** Standardize durations (`instant`, `fast`, `base`, `expressive`), easing curves (standard ease-out, gentle spring overshoot), and strict `prefers-reduced-motion` fallbacks.
3. **Signature Micro-Interactions Mapped to SupperGrid's Real Moments:**
   - **Dinner Card Reroll / Swap:** smooth crossfade / subtle card settle animation instead of jarring instant text replacement.
   - **Shopping & Cooking Check-Offs:** tactile animated SVG checkmark draw + crisp spring pop + smooth completion fade, paired with an **animated store/cart progress bar** (and a subtle celebratory pulse/sparkle when a store section reaches `100%` checked!).
   - **`+ Favorite` & `Thumbs Up / Down`:** joyful micro-bounce / fill transition.
   - **Drawers, Disclosures & Mobile Bottom Sheets:** smooth expand/collapse transitions for `Customize this week`, `Already at home`, `Show examples`, and Breakfast/Lunch editors—plus evaluate upgrading mobile Reroll / Pick Saved Meal / Breakfast-Lunch / Product-Link popovers into **sleek slide-up mobile bottom sheets** with backdrop blur and drag handle!
   - **Gliding Active Indicators & Staggered Reveals:** animated sliding active pill on segmented tabs (`Staples`, `Meals`, `Settings` jump bar, `Insights` periods), directional transitions between Onboarding Steps 1–5, and a subtle staggered fade-up reveal (`30–50ms` per card) when a newly generated week lands after `WeekGenerationProgress`.
   - **Bottom Nav & Route Continuity:** tactile active-tab indicator pill/icon settle and subtle route fade-in without layout shift.

### Pillar 4 — Screen-by-Screen "Before → After" Visual Elevation Blueprint
For **each** of SupperGrid's key screens, explicitly call out:
- **Why it currently feels like "data entry"** (referencing exact `file:line` patterns and observed screenshots)
- **Top 2–3 concrete visual & dynamic upgrades** that deliver maximum "sleekness & pizazz" without adding clutter:
  1. **This Week (`/`)** — Tonight hero framing, dinner card photography/fallback polish, week header & Customize feel
  2. **Recipe Detail (`/meals/:mealId`)** — Magazine-style recipe header, editorial photo framing, sticky/floating cooking progress feel
  3. **Shopping List (`/shopping`)** — Live cart progress ring/bar per store, tactile check-off motion, crisp store-group headers with store logos, polished floating Undo toast
  4. **Meals Library (`/meals`)** — Visual recipe gallery/grid vs. flat list, richer dish thumbnails & filter pills
  5. **Weekly Deals (`/deals`)** — Flyer-card visual appeal, savings badges, instant `Add to List` tactile feedback
  6. **Onboarding (`/onboarding` + `/login` & `/register`)** — First-impression visual warmth, step transition flow, welcoming auth screen
  7. **Staples (`/staples`), Insights (`/insights`) & Settings (`/settings`)** — Elevating Insights with crisp visual mini-charts/progress rings/bars, making Staples & Settings feel like modern Apple/Linear preference panels rather than raw HTML forms

### Pillar 5 — Appetizing Media Fallbacks, Warm Empty States & Shimmer Loading
- Audit how unpictured meals, empty states, and loading states currently look across routes.
- Propose:
  - A deterministic **Warm Culinary Fallback Card** (soft cuisine/protein-tinted editorial gradient + subtle culinary motif) so unpictured dinners look intentionally designed alongside photographed dinners.
  - Warm, composed **empty-state cards** with inviting visual focal points and clear 1-tap CTAs.
  - Upgraded directional **warm shimmer skeletons** replacing generic flat `animate-pulse` gray blocks.

### Pillar 6 — Hard Non-Regression Guardrails
Every single proposal MUST explicitly respect SupperGrid's hard-won quality bar from `UX6` and `ADR-0010`:
- Zero regression to WCAG AA `>= 4.5:1` contrast (Light & Dark).
- Zero regression to `>= 16px` mobile inputs (`UX-F05`) or `>= 44×44` primary touch targets.
- Zero scroll jump on rapid 10-item shopping check-off (`UX-F06`).
- Zero animation lag blocking fast taps (animations stay non-blocking, interruptible, `<= 280ms` for frequent actions, and fully respect `prefers-reduced-motion: reduce`).
- Zero heavy runtime bloat or external asset fragility (works cleanly offline/PWA and in headless CI Playwright!).

### Pillar 7 — Phased Implementation Roadmap (`POLISH-1` … `POLISH-4`)
Group your proposals into **3–4 crisp, PR-sized increments** ranked by **"Visual Wow per Line of Code"** so the product owner and architect can cherry-pick the highest-impact wins first:
- Clearly flag any **Product / Architecture Decisions** needed before implementation (e.g., chosen font pairing, pure CSS vs. `motion` library, whether mobile bottom sheets should replace native menus on `This Week`, visual Meals grid vs. compact list).

---

## 4. Deliverable Format (`docs/qa/qa-5-visual-craft-and-motion-report.md`)

Structure the report cleanly into these 7 sections:
1. **Executive Design Critique & "Pizazz" Diagnosis:** Honest, specific diagnosis of why SupperGrid currently reads as data-entry + top 6 highest-ROI visual/motion upgrades that will transform the feel immediately.
2. **Design System Evolution Spec (Typography, Surfaces, Color Depth & Fallbacks):** Concrete tokens, exact font pairing recommendation (with offline/perf notes), surface elevation tiers, and dark-mode visual balance.
3. **Motion & Micro-Interaction System Spec:** Pure CSS vs. `motion` recommendation, exact timing/easing tokens, `prefers-reduced-motion` rules, and a catalog of **10–14 signature micro-interactions** mapped to exact components (`file:line`), triggers, animation behavior, and duration.
4. **Screen-by-Screen Visual Blueprint (All 9 Surfaces):** Concise Before → After prescriptions with exact `file:line` anchors across `/`, `/meals/:mealId`, `/shopping`, `/meals`, `/deals`, `/onboarding` + auth, `/staples`, `/insights`, and `/settings`.
5. **De-Forming Catalog (Replacing Raw Form Controls with Tactile UI):** Specific table of form-heavy controls across the app that would feel dramatically sleeker as visual pills, bottom sheets, steppers, progress bars, or mini-charts.
6. **Guardrails & Performance/A11y Verification Checklist:** Concrete rules guaranteeing zero regressions to `UX6` mobile ergonomics, WCAG AA contrast, Playwright determinism, and bundle weight.
7. **Recommended Implementation Roadmap (`POLISH-1`–`POLISH-4`) + Product Decision Queue:** PR-sized sequencing with effort (`S`/`M`/`L`), expected visual impact (`High`/`Very High`), and exact decisions for the owner to approve before speccing.

---

## 5. Quality Gates & Self-Review (`AGENTS.md`)

Before opening the PR, inspect `git status` and `git diff main...HEAD` line by line and verify:
- [ ] **Strictly Report-Only:** `git diff --name-only main...HEAD` contains **ONLY** `docs/qa/qa-5-visual-craft-and-motion-report.md` (zero edits to `backend/app/`, `frontend/src/`, `extension/`, `package.json`, `frontend/e2e/`, or CI; zero committed PNGs/traces/scripts).
- [ ] Every critique and proposal cites verified `file:line` references from `main` AND concrete visual observations from live `390×844` (Light & Dark) and `1440×900` screenshots.
- [ ] Recommendations are specific, tasteful, and actionable—zero vague filler ("add nice animations", "make it pop").
- [ ] Zero personal emails, real names, local paths, LAN IPs, credentials, or production URLs anywhere in the report or PR text.
