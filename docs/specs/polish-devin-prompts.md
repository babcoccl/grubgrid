# POLISH Visual Craft & Motion Sprint — Sequential Devin.ai Launch Sheet

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** `QA-5` (`docs/qa/qa-5-visual-craft-and-motion-report.md`) merged to `main` (Alembic `0022`).  
> **Execution Rule:** Run **`POLISH-1` → `POLISH-2` → `POLISH-3` → `POLISH-4` → `POLISH-5`** strictly one PR at a time, merging each approved PR into `main` before launching the next so every PR starts cleanly off latest `main` with zero conflicts.  
> **All 5 PRs:** 100% frontend-only, zero DB migrations, zero LLM changes, **No Outpost needed** (100% offline Vitest + Playwright `scripts/run_e2e.sh`). Pure CSS + native transitions (zero JS animation/chart libraries).

| Order | Spec ID | Spec File | Branch | Recommended Model | Outpost Required? |
|---|---|---|---|---|---|
| **1** | `POLISH-1` | `docs/specs/polish-1-typography-surfaces-and-motion-tokens.md` | `feat/polish-1-typography-surfaces-and-motion-tokens` | **Claude Opus 5.6** | No *(offline frontend + E2E)* |
| **2** | `POLISH-2` | `docs/specs/polish-2-plate-fallbacks-tonight-hero-and-card-motion.md` | `feat/polish-2-plate-fallbacks-tonight-hero-and-card-motion` | **Claude Opus 5.6** | No *(offline frontend + E2E)* |
| **3** | `POLISH-3` | `docs/specs/polish-3-shopping-cooking-progress-and-deals.md` | `feat/polish-3-shopping-cooking-progress-and-deals` | **Claude Opus 5.6** | No *(offline frontend + E2E)* |
| **4** | `POLISH-4` | `docs/specs/polish-4-mobile-sheets-day-strip-and-accordions.md` | `feat/polish-4-mobile-sheets-day-strip-and-accordions` | **Astra 6.3** | No *(offline frontend + E2E)* |
| **5** | `POLISH-5` | `docs/specs/polish-5-gliding-tabs-onboarding-insights-and-empty-states.md` | `feat/polish-5-gliding-tabs-onboarding-insights-and-empties` | **Claude Opus 5.6** | No *(offline frontend + E2E)* |
| **6** | `POLISH-6` | `docs/specs/polish-6-opus-visual-art-director-pass.md` | `feat/polish-6-visual-art-director-polish` | **Claude Opus 5.6** | No *(offline live visual inspection + surgical polish PR)* |
| **7** | `POLISH-7` | `docs/specs/polish-7-unified-sans-and-motion-pacing.md` | `feat/polish-7-unified-sans-and-motion-pacing` | **Devin SWE 2.1+** | No *(offline frontend + E2E)* |

---

## Prompt 1 — Launch `POLISH-1` (Typography, Warm Surfaces, Motion Tokens & Warm Shimmers — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-1
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-1` defined in:
- Spec: `docs/specs/polish-1-typography-surfaces-and-motion-tokens.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-1-typography-surfaces-and-motion-tokens.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2, §3 tokens, §6 guardrails)
4. `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

## Branch & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/polish-1-typography-surfaces-and-motion-tokens`
2. NEVER commit directly to `main`.
3. Stay strictly within `POLISH-1` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, zero JS animation libraries).
4. Self-host Latin subsets (`@fontsource/source-serif-4` 600 + `@fontsource-variable/dm-sans`, zero remote Google Fonts requests); if total WOFF2 payload exceeds 80 kB, ship Source Serif 4 + tuned system sans fallback and note the exact byte sizes in the PR description.
5. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified; zero Framer Motion / JS animation libraries installed.
- [ ] `.font-editorial` (`Source Serif 4`) applied to page `<h1>` headings and recipe/dinner titles; `.tabular-meta` applied to times, counts, prices, and totals.
- [ ] Warm surface elevation classes (`.card-raised`, `.surface-cream`, `.surface-sage`, `.surface-floating`), unified sage Pre-Prep callouts, and softer Dark Mode input surfaces maintain `>= 4.5:1` contrast and `>= 16px` mobile input text.
- [ ] Pure-CSS motion tokens (`--sg-duration-fast/base/expressive`, `--sg-ease-out/in/pop`), tactile `.btn` press feel, `motion-safe:animate-spin` on spinners, and directional warm shimmer `.skeleton-shimmer` all collapse cleanly under `prefers-reduced-motion: reduce`.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/polish-1-typography-surfaces-and-motion-tokens` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: exact `vite build` JS/CSS gzip sizes & self-hosted WOFF2 sizes, Light/Dark contrast check summary, and quality gate + E2E results.
```

---

## Prompt 2 — Launch `POLISH-2` (Run After `POLISH-1` Is Merged — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-2
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-2` defined in:
- Spec: `docs/specs/polish-2-plate-fallbacks-tonight-hero-and-card-motion.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-2-plate-fallbacks-tonight-hero-and-card-motion.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2 plate fallback, §3 interactions #1, #5, #10, §4.1, §4.2, §4.4)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `POLISH-1` is merged!) and create a new branch named:
   `feat/polish-2-plate-fallbacks-tonight-hero-and-card-motion`
2. NEVER commit directly to `main`.
3. Stay strictly within `POLISH-2` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, zero JS animation libraries).
4. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] Deterministic protein-tinted Illustrated Plate Fallback renders inside reserved media frames (`96px` weekly, `144px` library, `4:3` up to `320px` detail) identically for the same `mealId` across all three views, never renders on skipped/leftovers/eat-out slots, and keeps failed-photo recovery cleanly in-flow.
- [ ] Warm cream `Tonight` hero band (`>= 96px`) and compact sage prep disclosure (`Next prep + All N`) bring dinner recognition above the fold on mobile while preserving chronological order and allergy/Kid Fork prominence.
- [ ] Dinner Reroll/Swap settles smoothly (`180ms`, card & focus stay mounted), newly generated weeks use staggered reveal (`0/40/80ms`, first 3 cards, never replayed on refetch), and `+ Favorite` / Thumbs use `--ease-pop` (`180ms`), all respecting `prefers-reduced-motion`.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/polish-2-plate-fallbacks-tonight-hero-and-card-motion` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of plate fallback, Tonight hero band, editorial recipe/library cards, card micro-interactions, and quality gate + E2E results.
```

---

## Prompt 3 — Launch `POLISH-3` (Run After `POLISH-2` Is Merged — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-3
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-3` defined in:
- Spec: `docs/specs/polish-3-shopping-cooking-progress-and-deals.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-3-shopping-cooking-progress-and-deals.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-5-visual-craft-and-motion-report.md` (§3 interactions #2, #3, #4, #12, #13, §4.2, §4.3, §4.5, §6 trip stability)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `POLISH-2` is merged!) and create a new branch named:
   `feat/polish-3-shopping-cooking-progress-and-deals`
2. NEVER commit directly to `main`.
3. Stay strictly within `POLISH-3` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, zero AutoAnimate/Framer Motion).
4. Update any existing Shopping E2E/unit test that adds a manual item to a populated list to click `+ Add item` first before filling the Add form.
5. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] Shared `TactileCheckmark` (SVG `pathLength=1` stroke draw `120ms` + pop `180ms`) and GPU `scaleX` `ProgressTrack` work identically in Shopping and Meal Detail cooking checklist (`prefers-reduced-motion` safe).
- [ ] Shopping leads with whole-store trip totals (`handled of total · N at home`, independent of Search/`Hide Done`), collapses manual Add behind `+ Add item` on populated lists, pulses store emblem (`240ms`) + `"Store complete"` strictly on real `>0 -> 0` transitions, and preserves exact `scrollY` across 10 rapid check-offs.
- [ ] Meal Detail pins the slim two-track cooking progress bar (`Ingredients` + `Steps` + `Reset`) while cooking (`>= 1` checked).
- [ ] Deals replaces wall-to-wall pink unpictured meat blocks with quiet category washes, shows bold `.tabular-meta` prices, eliminates duplicate `+`/`✓` glyphs, and uses stable-width tactile `Add → ✓` buttons.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly.

## Pull Request Output
1. Push branch `feat/polish-3-shopping-cooking-progress-and-deals` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of tactile checkmarks, progress bars, store-complete cue, Shopping/Cooking/Deals polish, and quality gate + E2E results.
```

---

## Prompt 4 — Launch `POLISH-4` (Run After `POLISH-3` Is Merged — Astra 6.3)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-4
Model: Astra 6.3
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-4` defined in:
- Spec: `docs/specs/polish-4-mobile-sheets-day-strip-and-accordions.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-4-mobile-sheets-day-strip-and-accordions.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-5-visual-craft-and-motion-report.md` (§3 interactions #6, #7 + Sheet Contract, §5 De-forming catalog, §6)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `POLISH-3` is merged!) and create a new branch named:
   `feat/polish-4-mobile-sheets-day-strip-and-accordions`
2. NEVER commit directly to `main`.
3. Stay strictly within `POLISH-4` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, zero drag handles or Framer Motion; pilot `MobileSheet` strictly on Reroll & Pick Saved Meal first!).
4. Update any affected E2E/unit test selectors cleanly (e.g., Settings Weekly Schedule day-strip tap before editing a day, and `@mobile` Reroll sheet dialog assertion in `05-deals-shopping-staples-and-navigation.spec.ts`).
5. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified.
- [ ] `MobileSheet` honors the full `QA-5` §3 accessibility contract: `role="dialog"`, `aria-modal="true"`, heading focus on open, Tab trap, `Escape` + visible `Close` button, focus restoration to trigger, `85dvh` internal scroll + safe-area padding, `240ms` slide-up / `120ms` close (`0ms` under reduced motion), no decorative drag handle.
- [ ] Below `768px`, `More reroll options` opens `MobileSheet` with in-place `Pick a saved meal…` (with `← Back`, meal thumbnails/plates, cook times, and blocked-allergen filtering); desktop (`md:`+) keeps anchored menus.
- [ ] `DayScheduleStrip` replaces the 7 stacked `<select>` boxes in `Customize this week` AND the 7 stacked weekday rows in `SettingsPage` Weekly Schedule, preserving `UX6-A` exception protection & `UX6-E` dirty tracking.
- [ ] `SmoothDisclosure` (`0fr → 1fr`, `inert` when closed, clean DOM removal on close) powers `Customize`, `All N prep notes`, `Already at home`, and `Show examples`.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly on desktop and `@mobile` (`375px` & `390px`).

## Pull Request Output
1. Push branch `feat/polish-4-mobile-sheets-day-strip-and-accordions` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of `MobileSheet` pilot, `DayScheduleStrip`, `SmoothDisclosure`, updated tests, and quality gate + E2E results.
```

---

## Prompt 5 — Launch `POLISH-5` (Run After `POLISH-4` Is Merged — Claude Opus 5.6)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-5
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-5` defined in:
- Spec: `docs/specs/polish-5-gliding-tabs-onboarding-insights-and-empty-states.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-5-gliding-tabs-onboarding-insights-and-empty-states.md` (authoritative scope and acceptance criteria)
3. `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2 empty states, §3 interactions #8, #9, #11, #14, §4.6–4.8, §6)

## Branch & Delivery Rules
1. Start from the latest `main` branch (AFTER `POLISH-4` is merged!) and create a new branch named:
   `feat/polish-5-gliding-tabs-onboarding-insights-and-empties`
2. NEVER commit directly to `main`.
3. Stay strictly within `POLISH-5` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, zero chart/motion libraries).
4. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified; zero chart or animation libraries added.
- [ ] `GlidingTabs` slides smoothly (`180ms`, `0ms` under reduced motion, never moving hitboxes) on Staples stock-mode switcher, Meals status tabs, Insights period pills, and Settings jump bar; mobile bottom nav glides its active lozenge with gentle `120ms` route fade-in.
- [ ] `AuthCard` has the warm cream + pot masthead; `OnboardingStepper` shows active step name on narrow phones; Onboarding Steps 1–5 slide directionally (`±12px`, `180ms`) keeping footer & draft recovery (`UX6-E`) intact; `OnboardingLaunchScreen` uses a connected vertical checklist; `WelcomeEasterEggOverlay` settles calmly (`0.94 -> 1`, `240ms`).
- [ ] `InsightsPage` leads with the #1 top-rated family meal card, `36px` inline SVG Kid-Fork progress ring (with neutral dash on zero meals), and Deal Adoption progress bar.
- [ ] `EmptyStateCard` elevates empty & filtered-empty states across This Week, Meals, Shopping, Staples, Deals, and Insights; Staples groups aisles into clean divided surfaces.
- [ ] All Vitest and offline Playwright E2E tests pass cleanly across desktop and `@mobile` (`375px` & `390px`, Light & Dark, zero overflow).

## Pull Request Output
1. Push branch `feat/polish-5-gliding-tabs-onboarding-insights-and-empties` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of gliding indicators, Auth/Onboarding transitions, Insights SVG visuals, EmptyStateCard rollout, final `vite build` JS/CSS gzip sizes, and quality gate + E2E results.
```

---

## Prompt 6 — Launch `POLISH-6` (Claude Opus 5.6 Live Visual Art-Director Inspection & Surgical Polish Pass)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-6
Model: Claude Opus 5.6
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-6` defined in:
- Spec: `docs/specs/polish-6-opus-visual-art-director-pass.md`

Before making any edits, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-6-opus-visual-art-director-pass.md` (authoritative inspection matrix, polish checklist, and strict guardrails)
3. `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md` and `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2, §3, §6)

## Execution Rules (Live Visual Inspection → Surgical Polish → Visual Re-Verification)
1. Start from the latest `main` branch (AFTER `POLISH-5` is merged!) and create a new branch named:
   `feat/polish-6-visual-art-director-polish`
2. NEVER commit directly to `main`.
3. Spin up the **100% isolated offline local stack** matching `scripts/run_e2e.sh` (Postgres 16 `suppergrid_e2e` + FastAPI `APP_ENV=test` stub adapters + Vite preview build) and capture temporary screenshots into `frontend/test-results/polish-6-review/` (gitignored — NEVER commit!) across `375×667` Light, `390×844` Light & Dark, and `1440×900` Light & Dark for all routes and key overlays (`MobileSheet`, `DayScheduleStrip`, pinned Cooking Progress bar, `GlidingTabs`, `EmptyStateCard`, `WelcomeEasterEggOverlay`).
4. Visually inspect the rendered screenshots as a **Principal Product Designer & Art Director**, then apply clean, surgical frontend visual/CSS/layout refinements fixing real seams across typography rhythm, Light/Dark surface harmony, sticky-bar stacking & clearance, badge/icon alignment, and micro-interaction smoothness.
5. Re-capture temporary screenshots after your edits to visually verify every single fix across both themes and mobile/desktop viewports!
6. **Strict Scope:** Frontend-only visual polish—zero `backend/app/` or `extension/` edits, zero migrations, zero new npm packages, zero workflow/API rewrites. Put any larger optional future design ideas in the PR description rather than scope-creeping.
7. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Full offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git status` and `git diff main...HEAD` line by line and verify:
- [ ] Zero files under `backend/app/` or `extension/` were modified; zero new packages in `package.json`; zero PNGs, traces, or temporary capture scripts committed.
- [ ] Every visual fix was verified on rendered screenshots across `375px`, `390px` (Light & Dark), and `1440px` (Light & Dark).
- [ ] Zero regressions to `UX6` / `POLISH` guardrails (`>= 16px` mobile inputs, `>= 44×44` primary targets, `>= 4.5:1` contrast, 10-check shopping scroll stability, zero horizontal overflow, full `prefers-reduced-motion` compliance).
- [ ] All Vitest and offline Playwright E2E tests pass 100% green.
- [ ] Zero personal emails, real names, local paths, LAN IPs, or production URLs anywhere in the diff or PR description.

## Pull Request Output
1. Push branch `feat/polish-6-visual-art-director-polish` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: itemized list of visual seams found & polished (with `file:line` references), any optional future design ideas left out of scope, final `vite build` gzip sizes, and quality gate + E2E results.
```

---

## Prompt 7 — Launch `POLISH-7` (Unified Sans Typography & Noticeable Motion Pacing — Devin SWE 2.1+)

```markdown
Repository: babcoccl/grubgrid
Spec ID: POLISH-7
Model: Devin SWE 2.1+
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `POLISH-7` defined in:
- Spec: `docs/specs/polish-7-unified-sans-and-motion-pacing.md`

Before making edits, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/polish-7-unified-sans-and-motion-pacing.md` (exact typography & motion tuning specs)

## Branch & Delivery Rules
1. Start from the latest `main` branch and create a new branch named:
   `feat/polish-7-unified-sans-and-motion-pacing`
2. NEVER commit directly to `main`.
3. Stay strictly within `POLISH-7` (frontend-only, zero `backend/app/` or `extension/` edits, zero migrations, zero JS animation libraries).
4. Uninstall `@fontsource/source-serif-4`, point `--font-display` to the unified `DM Sans` stack (`font-weight: 700`, `letter-spacing: -0.025em`), tune motion tokens (`150ms / 260ms / 340ms`, `cubic-bezier(0.22, 1, 0.36, 1)`), bump Onboarding step slide to `±36px` over `340ms` (with smooth scroll-to-top), and tune route fade, card reveal, icon pop, accordion, `MobileSheet` (`translate-y-10`), and `useExitTransition` (`260ms` fallback) while keeping `0ms` under `prefers-reduced-motion: reduce`.
5. Update the two exact test assertions in `frontend/e2e/09-polish-1-foundation.spec.ts:17` (`DM Sans Variable`) and `frontend/src/tests/onboarding_and_staples.test.tsx:1411` (`-36px`).
6. Run all quality gates in `AGENTS.md`:
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
   - Offline Playwright E2E: `scripts/run_e2e.sh`

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] `@fontsource/source-serif-4` is fully removed from `package.json`, `package-lock.json`, `main.tsx`, and `index.css`; headings and body share unified `DM Sans`.
- [ ] Onboarding wizard steps glide `±36px` over `340ms` with smooth scroll-to-top; route fade, card reveals, icon pops, accordions, and `MobileSheet` feel visibly fluid and collapse cleanly to `0ms` under `prefers-reduced-motion: reduce`.
- [ ] All Vitest and offline Playwright E2E tests pass 100% green.
- [ ] Zero files under `backend/app/` or `extension/` modified; zero secrets or personal data.

## Pull Request Output
1. Push branch `feat/polish-7-unified-sans-and-motion-pacing` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of typography unification & motion pacing adjustments, updated build sizes, and quality gate + E2E results.
```
