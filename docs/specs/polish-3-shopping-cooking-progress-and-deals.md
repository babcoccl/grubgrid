# Spec: POLISH-3 — Tactile Checkmarks, Animated Shopping & Cooking Progress Bars, Store-Complete Moment & Deals Polish

> **Spec ID:** `POLISH-3`  
> **Status:** Ready for Devin.ai *(run after `POLISH-2` merges — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-3-shopping-cooking-progress-and-deals`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(tactile SVG checkmark motion, progress bars, scroll-stability rigor & Deals card hierarchy)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `POLISH-2` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-5-visual-craft-and-motion-report.md` (§3 interactions #2, #3, #4, #12, #13, §4.2, §4.3, §4.5, §6, §7)

---

## 1. Objective

Make **Shopping (`/shopping`)**, **Cooking (`/meals/:mealId`)**, and **Weekly Deals (`/deals`)** feel tangibly responsive, sleek, and rewarding:
1. **Shared Tactile Animated Checkmark (`TactileCheckbox`):** Press-compress (`scale 0.95`, `120ms`), crisp SVG checkmark stroke draw (`stroke-dashoffset 1 → 0`, `120ms`) + spring badge pop (`180ms`), smooth text ink transition — shared identically between Shopping rows and Meal Detail cooking checklist!
2. **Shopping Above-the-Fold Progress & Store-Complete Celebration:**
   - Lead `/shopping` with a crisp editorial trip total (`"{handled} of {eligible} handled · {atHome} at home"`) and collapse the 5-field manual Add form behind a clean `+ Add item` button so the **first grocery row is visible above the fold** on a `390×844` phone!
   - Give every store group a full-width animated progress bar (`scaleX` retargeted smoothly over `180ms`, computed from whole-store eligible items independent of Search / `Hide Done`!).
   - When the shopper checks off the **last needed item** in a store (only on an actual transition `> 0 → 0`, never on initial page load or filter change!), pulse the store emblem (`1 → 1.05 → 1`, `240ms`) and display a subtle emerald `"Store complete"` pill!
   - Upgrade the floating `Undo` toast with `.surface-floating` and a crisp `+8px` slide-up entrance (`180ms`, `120ms` ease-in exit).
3. **Sticky Two-Track Cooking Progress Bar (`/meals/:mealId`):**
   - Replace the buried left-column progress text strip with a sleek two-track progress summary (`Ingredients` + `Steps` animated `scaleX` bars) that stays subtly pinned beneath the header while cooking (whenever `>= 1` item is checked), with `Reset checklist` always 1 tap away!
4. **Deals Visual Hierarchy & Tactile `Add → ✓` (`/deals`):**
   - Replace loud repetitive full-pink meat tiles with a calm, refined category wash + off-center culinary motif when unpictured (preserving contained product images cleanly when present).
   - Give sale prices bold `.tabular-meta` typography aligned cleanly with unit, validity, and store emblem; fix duplicate `+`/`✓` glyphs beside Lucide icons; add a smooth `180ms` press tint + icon crossfade on `Add to List` → `On List` (with stable reserved button width so cards never jitter!).

---

## 2. Scope & Exact Technical Requirements

### 2.1 Shared `TactileCheckmark` SVG & `ProgressTrack` Components (`frontend/src/components/TactileCheckmark.tsx`)
1. **`TactileCheckmark`:**
   - Pure SVG (`viewBox="0 0 16 16"`, `aria-hidden="true"`) with `pathLength={1}` on the checkmark `<path>` so CSS animates `stroke-dashoffset` cleanly from `1` to `0` over `var(--sg-duration-fast)` (`120ms`), paired with `sg-icon-pop` (`180ms`) on the emerald check box when transitioning to checked.
   - Instant final state (zero delay, zero animation) under `prefers-reduced-motion: reduce`.
   - Parent check-off button uses `active:scale-[0.98]` (or check-box `group-active:scale-95`) for instant next-paint tactile feedback!
2. **`ProgressTrack`:**
   - Sleek `h-1.5` rounded-full warm stone track (`bg-stone-200/80 dark:bg-stone-800`) with an emerald fill (`bg-emerald-600 dark:bg-emerald-500`) driven by `transform: scaleX(ratio)` with `transform-origin: left` and `transition-transform duration-[var(--sg-duration-base)] ease-[var(--sg-ease-out)]` (GPU-composited, zero layout reflow!).
   - Accessible `role="progressbar"`, `aria-valuenow`, `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-label`.

### 2.2 Shopping List Progress, Collapsed Add Composer & Store-Complete Cue (`frontend/src/pages/ShoppingPage.tsx`)
1. **Promoted Trip Summary & Collapsible Add Form:**
   - Compute whole-trip & per-store progress from **all eligible non-dismissed items** (independent of Search or `Hide Done` filter — counting `purchased` items as handled, excluding `already_have` / dismissed items, and displaying dismissed count cleanly as `"{handled} of {total} handled · {atHome} at home"`!).
   - Place the trip summary + overall `ProgressTrack` + compact `Refresh` & **`+ Add item`** toggle right under the editorial `<h1>Shopping List</h1>` header.
   - Keep the 5-field manual Add form collapsed by default on populated lists (auto-expanded when the list is empty or when the user taps `+ Add item`, keeping all existing accessible input labels intact when opened!).
   - On desktop (`md:`+), align item name/quantity/provenance cleanly on the left and store selector/product actions in a tidy right-hand trailing column instead of hugging the left edge.
2. **Per-Store Full-Width Progress Bar & `"Store complete"` Pulse (`QA-5` Interaction #4):**
   - Render each store card header with `StoreEmblem`, store name, tabular `"{handled} / {total}"` count (or `"Store complete"` emerald badge when `needed === 0 && total > 0`), and a full-width `<ProgressTrack />` directly beneath the header.
   - Track previous `neededCount` per store in a `useRef<Map<string, number>>`: trigger a one-shot `240ms` emblem pulse (`scale 1 → 1.05 → 1`, disabled under reduced motion) **strictly** when a store transitions from `prevNeeded > 0` to `currentNeeded === 0` after a user check-off (NEVER on initial load, refetch, filter change, or zero-item store!).
3. **Strict Scroll Stability (`UX-F06` & `QA-5` §6):**
   - Checking off 10 consecutive items with `Hide Done` off MUST keep `window.scrollY` and every row's vertical position 100% stable (zero list-reordering animation, zero height change on rows!).
   - Floating Undo bar uses `.surface-floating` and `.sg-reveal-up` (`+8px`, `180ms`), keeping safe-area clearance above mobile bottom nav and immediate `role="status"` live announcement.

### 2.3 Sticky Two-Track Cooking Progress (`frontend/src/pages/MealDetailPage.tsx` — `QA-5` Interaction #3)
- Upgrade `MealDetailPage`'s ingredient & step check-off controls to use `<TactileCheckmark />` (keeping existing `role="checkbox"`, `aria-checked`, and plain text intact!).
- Render a slim, refined two-track progress bar (`Ingredients {x}/{y}` + `Steps {a}/{b}` with two `<ProgressTrack />` bars and a `Reset checklist` button) above both columns.
- When `checkedCount > 0`, subtly pin this slim progress bar beneath the sticky shell header (`sticky top-[49px] md:top-0 z-20 .surface-floating rounded-xl px-3 py-2`) so a cook scrolled halfway through Step 4 always sees their progress and `Reset` without scrolling back up!
- Keep strikethrough on the step summary/title rather than washing out temperatures/times in body contrast (`>= 4.5:1`).

### 2.4 Deals Visual Hierarchy & Tactile Feedback (`frontend/src/pages/DealsPage.tsx` — `QA-5` Interaction #13)
- Upgrade deal cards to `.card-raised`.
- When a deal lacks a product image, render a quiet, soft category-tinted wash with an off-center `CategoryBadge` / culinary motif (eliminating loud wall-to-wall pink/red meat blocks!) and display the category label **once** (no duplicated category chip beside the button!).
- Style the deal price with bold `.tabular-meta text-xl sm:text-2xl` cleanly paired with unit, validity date, and `StoreEmblem`. Reserve the emerald savings badge for verified savings; print bundle offers (e.g., `"2 for $5"`) verbatim cleanly.
- Remove duplicate literal `+` / `✓` text prefixes beside Lucide `Plus` / `Check` icons on `Add to List` / `On List` buttons, reserve stable button width (`min-w-[116px]`), and animate the `Plus` → `Check` swap (`sg-icon-pop`, `180ms`) cleanly on success!
- Collapse secondary Deals filters (`Category`, `Search`, `Starred`) cleanly on mobile behind a compact filter summary row while keeping store pills visible.

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** introduce slide-up mobile bottom sheets or Customize 7-day strip yet (`POLISH-4`).
- Do **NOT** add AutoAnimate or Framer Motion (zero layout animation on shopping rows!).
- Do **NOT** modify `backend/app/` or `extension/`.

---

## 4. Verification & Acceptance Criteria
1. **Unit Tests (`frontend/src/tests/`):**
   - `ShoppingPage`: verifies whole-store progress denominator ignores Search / `Hide Done`; `+ Add item` expands the manual add form (and updates any existing test that adds a manual item to click `+ Add item` first if the list is non-empty!); checking the last needed item transitions a store to `"Store complete"` without triggering on initial render.
   - `MealDetailPage`: verifies two-track cooking progress updates accurately when toggling ingredients & steps and resets cleanly.
   - `DealsPage`: verifies clean `Add to List` → `On List` transition without duplicated `+`/`✓` glyphs.
2. **Playwright E2E (`scripts/run_e2e.sh`):**
   - Update any E2E step in `05-deals-shopping-staples-and-navigation.spec.ts` that fills the Shopping manual add form on a populated list to tap `+ Add item` first.
   - Verify 10 consecutive shopping check-offs maintain exact scroll stability (`scrollY` unchanged) and zero horizontal overflow on `375px` & `390px`.
3. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly.
