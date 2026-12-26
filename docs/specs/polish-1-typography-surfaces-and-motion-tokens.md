# Spec: POLISH-1 — Editorial Typography, Warm Surface Elevation, Motion Tokens & Warm Shimmers

> **Spec ID:** `POLISH-1`  
> **Status:** Ready for Devin.ai *(run first in the `POLISH` visual elevation sprint — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-1-typography-surfaces-and-motion-tokens`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(high visual craft, editorial typography, Light/Dark surface balance & CSS design tokens)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** Latest `main` (post-`QA-5`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2, §3, §6, §7)

---

## 1. Objective

Lay the visual and motion foundation that immediately transforms SupperGrid from a uniform "data-entry app" into a **Warm Kitchen Editorial** consumer app (*NYT Cooking × Things 3 × Linear*):
1. **Self-Hosted Editorial Typography (`Source Serif 4` + `DM Sans`):** Give page headings and recipe/dish titles warm editorial serif character while keeping UI controls, instructions, and tabular numbers crisp and scannable—100% offline-safe with zero external font network requests!
2. **Layered Warm Surfaces & Flattened Borders:** Replace triple-nested gray boxes ("ruled stationery" in Light mode, "black cutouts" in Dark mode) with purposeful surface layers (`canvas`, `reading surface`, `raised food card` with warm soft shadows, `focal cream/sage bands`, and `frosted floating bars`).
3. **Pure-CSS Motion & Reduced-Motion Token System:** Standardize timing (`120ms` / `180ms` / `240ms`), easing (`--ease-out`, `--ease-in`, `--ease-pop`), press-tactile feel, and strict `prefers-reduced-motion: reduce` zeroing across `index.css`.
4. **Directional Warm Cream Shimmer Skeletons:** Upgrade flat gray `animate-pulse` loading placeholders to refined directional warm shimmers (static under `prefers-reduced-motion`).

---

## 2. Scope & Exact Technical Requirements

### 2.1 Self-Hosted Typography (`frontend/package.json`, `frontend/src/main.tsx`, `frontend/src/index.css`)
- Install `@fontsource/source-serif-4` (import ONLY the 600 Latin weight, e.g., `@fontsource/source-serif-4/latin-600.css`) and `@fontsource-variable/dm-sans` (import ONLY Latin variable subset, e.g., `@fontsource-variable/dm-sans/wght.css`) — **zero external Google Fonts requests**, 100% offline/PWA safe!
- Verify total transferred Latin WOFF2 font payload stays cleanly within `<= 80 kB` gzipped/transferred (if both together exceed `80 kB`, self-host `Source Serif 4` 600 Latin first and pair with a tuned system sans fallback as noted in `QA-5` §2 & §7; report exact built font sizes in the PR description!).
- Define font families & editorial type scale utilities in `frontend/src/index.css` (`@theme` / `@layer components`):
  - `--font-display: 'Source Serif 4', Georgia, 'Times New Roman', serif;`
  - `--font-sans: 'DM Sans Variable', 'DM Sans', ui-sans-serif, system-ui, -apple-system, sans-serif;`
  - Set `body` to `font-sans` with warm ink (`text-[#1C1917] dark:text-[#FAFAF9]`) and refined `.muted` (`text-[#57534E] dark:text-[#D6D3D1]` — ensuring `>= 4.5:1` contrast everywhere!).
  - Add reusable typographic classes:
    - `.font-editorial` (`font-family: var(--font-display); font-weight: 600; letter-spacing: -0.02em; text-wrap: balance;`)
    - `.tabular-meta` (`font-variant-numeric: tabular-nums;`)
- Apply `.font-editorial` consistently to:
  - Every page `<h1>` across all routes (`DashboardPage`, `MealsPage`, `MealDetailPage`, `ShoppingPage`, `StaplesPage`, `DealsPage`, `InsightsPage`, `SettingsPage`, `OnboardingPage`, `AuthCard`)
  - Recipe & dinner titles (`WeeklyPlanSection` dinner card titles, `MealsPage` recipe titles, `MealDetailPage` masthead `<h1>`)
- Apply `.tabular-meta` to cook times, dinner counts, ratio percentages, deal prices, shopping totals, and insight metrics.

### 2.2 Warm Layered Surface System (`frontend/src/index.css` & Shared Surfaces)
Extend `ADR-0010` in `frontend/src/index.css` with crisp, purposeful surface classes so cards stop feeling like flat gray wireframes:
- **Canvas (`body`):** warm stone `#FAFAF9` (`bg-stone-50`) light / `#0C0A09` (`bg-stone-950`) dark.
- **`.card` (Reading / Utility Surface):** crisp `#FFFFFF` / `#1C1917` (`bg-white dark:bg-stone-900`), `rounded-2xl`, subtle border (`border-stone-200/75 dark:border-stone-800/90`), soft ambient elevation.
- **`.card-raised` (Food & Hero Cards — `This Week` dinners, `Meals` cards, `Deals` cards, `MealDetail` hero):** `#FFFFFF` light with layered warm shadow (`shadow-[0_1px_2px_rgba(28,25,23,0.06),0_6px_18px_rgba(28,25,23,0.05)]`) and ultra-subtle border (`border-stone-200/60`), and `#292524` (`dark:bg-stone-800/80 dark:border-stone-700/80`) in dark mode so food cards lift cleanly off the dark canvas!
- **`.surface-cream` (Tonight & First-Run Warm Focal Band):** `#FFF5E5` light (`bg-[#FFF5E5] border-amber-200/70`) / `#38291F` dark (`dark:bg-[#38291F] dark:border-amber-900/50`).
- **`.surface-sage` & `.callout-prep` (Unified Pre-Prep Surface):** unify the weekly prep strip and detail `.callout-prep` under warm sage (`bg-[#EAF3EA] border-emerald-200/70 text-stone-800 dark:bg-[#1C3028] dark:border-emerald-900/60 dark:text-stone-100`) so amber stays exclusively dedicated to **Kid Fork** and **Starred Deals**!
- **`.surface-floating` (Sticky Headers, Bottom Nav, Onboarding Footer, Undo Toast):** frosted translucent surface (`bg-white/94 backdrop-blur-md dark:bg-stone-900/94`, opaque fallback under `@media (prefers-reduced-transparency: reduce)`).
- **Soften Interior Form Cutouts:** Refine `.input` in Dark Mode from harsh near-black `#0C0A09` (`dark:bg-stone-950`) to softer `dark:bg-stone-900/90 dark:border-stone-700/80` with crisp focus ring, keeping `text-base sm:text-sm` (`>= 16px` mobile!) and `>= 4.5:1` text contrast.
- **Flatten Triple-Nested Borders:** Audit `SettingsPage.tsx` and `MealEditor.tsx` to replace heavy outer-box-around-inner-box borders with clean divider spacing (`divide-y divide-stone-200/70 dark:divide-stone-800/80`) where appropriate while preserving all accessible regions and labels.

### 2.3 Pure-CSS Motion & Reduced-Motion Tokens (`frontend/src/index.css`)
Define SupperGrid's canonical motion custom properties in `:root`:
```css
:root {
  --sg-duration-instant: 0ms;
  --sg-duration-fast: 120ms;
  --sg-duration-base: 180ms;
  --sg-duration-expressive: 240ms;
  --sg-ease-out: cubic-bezier(0.2, 0, 0, 1);
  --sg-ease-in: cubic-bezier(0.4, 0, 1, 1);
  --sg-ease-pop: cubic-bezier(0.2, 1.35, 0.4, 1);
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --sg-duration-fast: 0ms;
    --sg-duration-base: 0ms;
    --sg-duration-expressive: 0ms;
  }
}
```
- Add refined tactile press feedback on `.btn` (`transition-[color,background-color,border-color,box-shadow,transform] duration-[var(--sg-duration-fast)] ease-[var(--sg-ease-out)] active:scale-[0.98] motion-reduce:active:scale-100`).
- Add reusable pure-CSS animation utility classes (`@keyframes`) that `POLISH-2`–`POLISH-5` will consume:
  - `.sg-reveal-up` (`+6px` → `0`, opacity `0 → 1`, `--sg-duration-base`)
  - `.sg-icon-pop` (`.85 → 1` with `--sg-ease-pop`, `--sg-duration-base`)
  - `.sg-accordion` (`grid-template-rows: 0fr → 1fr` smooth disclosure wrapper)
- Audit spinners in `WeeklyPlanSection.tsx` (Reroll), `DealsPage.tsx` (Refresh Flyers), and `MealDetailPage.tsx` to use `motion-safe:animate-spin` consistently (no uncontrolled spinning under `prefers-reduced-motion: reduce`!).

### 2.4 Directional Warm Shimmer Skeletons (`frontend/src/index.css`)
Upgrade `.skeleton-shimmer`:
- Replace flat `animate-pulse` gray rectangles with a subtle warm stone base (`bg-stone-200/70 dark:bg-stone-800/70 relative overflow-hidden`) carrying a clipped `::after` diagonal warm-cream sheen (`linear-gradient(110deg, transparent 30%, rgba(255, 245, 229, 0.45) 50%, transparent 70%)` light / `rgba(255, 245, 229, 0.08)` dark) gliding cleanly left-to-right (`1100ms linear`, disabled completely under `@media (prefers-reduced-motion: reduce)` so reduced-motion renders a calm static skeleton!).

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** add Framer Motion (`motion`), `@formkit/auto-animate`, or any runtime JS animation library.
- Do **NOT** redesign Tonight hero band, illustrated meal plates, Shopping rows, bottom sheets, or Insights charts in this PR (those belong to `POLISH-2`–`POLISH-5`).
- Do **NOT** modify `backend/app/` or `extension/`.
- Preserve ALL `UX6` guardrails: `>= 16px` mobile inputs, `>= 4.5:1` contrast (Light & Dark), `>= 44×44` primary touch targets, zero horizontal overflow at `375px` & `390px`.

---

## 4. Verification & Acceptance Criteria
1. **Bundle & Font Audit:** Report `vite build` JS/CSS gzip sizes and self-hosted WOFF2 asset sizes in the PR description (confirming zero external font requests and clean offline rendering with fallback fonts if blocked).
2. **Contrast & Visual Check:** Verify Light & Dark contrast on `.btn-primary`, `.muted`, `.surface-cream`, `.surface-sage`, and `.card-raised` meets WCAG AA (`>= 4.5:1` text, `>= 3:1` UI boundaries).
3. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly (all tests green, zero regressions).
