# Spec: POLISH-7 — Unified Modern Sans Typography & Noticeable Motion Pacing

> **Spec ID:** `POLISH-7`  
> **Status:** Ready for Devin.ai *(quick visual tuning pass after `POLISH-6` — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-7-unified-sans-and-motion-pacing`  
> **Recommended Devin Model:** **Devin SWE 2.1+** *(or Lite — small, surgical CSS/component tuning PR)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `POLISH-6` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `frontend/src/index.css`, `frontend/src/pages/OnboardingPage.tsx`

---

## 1. Objective

Address two concrete live-testing observations from walking through the newly polished app:
1. **Unify Typography to Modern Sans (`DM Sans` Everywhere):** Replace the two-font Serif (`Source Serif 4`) + Sans (`DM Sans`) mix with a single sleek, cohesive **`DM Sans`** font family across headings and body text—creating crisp modern hierarchy via weight (`700` headings vs. `400/500` body) and tight geometric tracking (`-0.025em`) while removing the `@fontsource/source-serif-4` package.
2. **Make Wizard & UI Transitions Unmistakably Fluid (Still Snappy & `prefers-reduced-motion` Safe):** The current `180ms` / `12px` wizard step slide and `120ms` / `0.88 → 1` route fade are too fast/subtle to notice. Tune the motion tokens, easing curve, and travel distances so step slides, route transitions, card reveals, accordions, icon pops, and mobile bottom sheets feel visibly sleek and dynamic without ever feeling sluggish.

---

## 2. Scope & Exact Technical Requirements

### 2.1 Unified `DM Sans` Typography
1. **`frontend/package.json` & `frontend/package-lock.json`:** Uninstall `@fontsource/source-serif-4` (`npm uninstall @fontsource/source-serif-4`).
2. **`frontend/src/main.tsx`:** Remove `import '@fontsource/source-serif-4/latin-600.css'`.
3. **`frontend/src/index.css`:**
   - Point `--font-display` to the unified sans stack:
     `--font-display: 'DM Sans Variable', 'DM Sans', ui-sans-serif, system-ui, -apple-system, sans-serif;`
   - Refine `.font-editorial` to clean modern display sans hierarchy:
     `font-family: var(--font-display); font-weight: 700; letter-spacing: -0.025em; text-wrap: balance;`
4. **`frontend/e2e/09-polish-1-foundation.spec.ts`:** Update the heading font assertion (line 17) from `Source Serif 4` to `DM Sans Variable`.

### 2.2 Tuned Motion Pacing & Travel Distances
1. **Motion Tokens (`frontend/src/index.css`):**
   - Update `:root` timing & deceleration curve (keeping `0ms` across all three durations inside `@media (prefers-reduced-motion: reduce)`!):
     - `--sg-duration-fast: 150ms;` *(was `120ms`)*
     - `--sg-duration-base: 260ms;` *(was `180ms`)*
     - `--sg-duration-expressive: 340ms;` *(was `240ms`)*
     - `--sg-ease-out: cubic-bezier(0.22, 1, 0.36, 1);` *(smoother modern deceleration)*
     - `--sg-ease-in: cubic-bezier(0.4, 0, 1, 1);`
     - `--sg-ease-pop: cubic-bezier(0.2, 1.35, 0.4, 1);`
2. **Onboarding Wizard Step Glide (`frontend/src/pages/OnboardingPage.tsx` & `frontend/src/index.css`):**
   - Change `--sg-step-x` in `OnboardingPage.tsx:74` from `${direction * 12}px` to **`${direction * 36}px`**.
   - In `frontend/src/index.css`, animate `.sg-step-enter > section > :not([data-step-footer])` with `var(--sg-duration-expressive)` (`340ms`) and `var(--sg-ease-out)` so moving forward/back between Steps 1–5 produces an unmistakably smooth, modern horizontal glide (keeping the stepper & sticky footer stationary!).
   - On directional step change (`direction !== null`), smoothly scroll the window to top (`window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' })`) so users advancing from the bottom of a long step land cleanly at the top of the next step.
   - Update `frontend/src/tests/onboarding_and_staples.test.tsx:1411` (`-12px` → `-36px`).
3. **App-Wide Transition Polish (`frontend/src/index.css`, `MobileSheet.tsx`, `WeeklyPlanSection.tsx`, `useExitTransition.ts`):**
   - `.sg-route-fade` (`index.css`): animate `opacity: 0 → 1` and `transform: translateY(6px) → 0` over `220ms` (`var(--sg-ease-out)`) so switching bottom tabs feels smoothly connected (`0ms` & no transform under reduced motion).
   - `@keyframes sg-reveal-up` (`index.css`): raise default `--sg-reveal-y` from `6px` to **`12px`** (and in `WeeklyPlanSection.tsx:1294` update reroll settle `[--sg-reveal-y:4px]` → `[--sg-reveal-y:10px]`, and week stagger delays to `0ms` / `60ms` / `120ms`).
   - `@keyframes sg-icon-pop` (`index.css`): deepen initial scale from `0.85` to **`0.75`** over `var(--sg-duration-base)` (`260ms`) with `--sg-ease-pop`.
   - `.sg-accordion` (`index.css`): use `200ms` close (`var(--sg-ease-in)`) and `280ms` open (`var(--sg-ease-out)`).
   - `MobileSheet.tsx`: increase slide travel from `translate-y-6` (`24px`) to **`translate-y-10`** (`40px`) over `var(--sg-duration-expressive)` (`340ms`) open and `200ms` close.
   - `useExitTransition.ts`: bump safety unmount fallback timeout from `200ms` to **`260ms`** so `200ms` exit transitions complete cleanly while still unmounting immediately on `onTransitionEnd` (and `0ms` under reduced motion).

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** modify `backend/app/`, `extension/`, or database schemas.
- Do **NOT** add Framer Motion or any runtime JS animation library.
- Do **NOT** weaken `prefers-reduced-motion: reduce`, WCAG AA contrast, `>= 16px` mobile inputs, `>= 44×44` targets, or shopping 10-check scroll stability.

---

## 4. Verification & Acceptance Criteria
- `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass cleanly (and `@fontsource/source-serif-4` is gone from `package.json` & build output).
- Offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green across desktop and mobile.
