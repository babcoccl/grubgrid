# Spec: UX6-D — This Week Mobile Ergonomics, Tonight Highlight, Cooking Continuity & Library Polish

> **Spec ID:** `UX6-D`  
> **Status:** Ready for Devin.ai *(run after `UX6-C` merges — zero DB migrations, frontend-only!)*  
> **Target Branch:** `feat/ux6-d-this-week-cooking-and-library-ux`  
> **Recommended Devin Model:** **Lite** *(focused This Week, MealDetail cooking checklist & Meals/Insights mobile UX PR)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `UX6-C` merged to `main`  
> **Addresses `QA-4` Findings & Proposals:** `UX-F10` (P2), `UX-F11` (P2), `UX-F12` (P2), `UX-F17` (P3), `UX-F18` (P3), **Strategic Proposal #4** (Lightweight Hands-Busy Cooking Continuity) & **Strategic Proposal #5** (Compact Mobile Top Bar + Tonight Highlight + Touch Precision — keeping all cards visible without collapsing the week behind an accordion)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-4-mobile-ux-audit-report.md`, `docs/adr/0009-onboarding-flow-and-read-first-recipe-cards.md`

---

## 1. Objective

Make SupperGrid's two highest-frequency daily phone screens—**This Week (`/`)** and **Recipe Detail (`/meals/:mealId`)**—dramatically easier to scan and tap with one hand, plus polish Meals Library & Insights discovery:
1. **This Week Compact Mobile Header & Tonight Highlight (`UX-F10`, Strategic #5):**
   - Today on `390×844`, Monday's dinner card starts at `y = 973px` (0% of any dinner visible on load!), and on `375×667` `WeekGenerationProgress` starts below the fold.
   - Compact the mobile top controls so the first dinner card header begins above (or right at) the fold, highlight **Tonight's** card when viewing the current week with a 1-tap **`Jump to Tonight`** pill, and auto-scroll `WeekGenerationProgress` into view when regenerating.
2. **Planner Touch Precision (`UX-F11`, `UX-F18`):**
   - Physically separate `Reroll` from `More reroll options` (`▾`) so thumb taps never trigger accidental rerolls.
   - Enlarge `NewMealRatioSlider` touch hit area + add 1-tap `0%` / `50%` / `100%` quick presets.
   - Enlarge `+ Favorite`, Breakfast/Lunch `✎`, Breakfast option chips, and child lunch tabs (`>= 36–40px`), repeat the active child's name on the Save button, and link to recurring lunch routines (`/staples?tab=routines`) from the lunch editor.
3. **Hands-Busy Cooking Continuity on `/meals/:mealId` (`UX-F12`, Strategic #4):**
   - Keep the read-first recipe layout (`ADR-0009`), add an early **`Jump to Recipe`** pill near the top, enlarge the `Back` link, and add **tap-to-check Ingredients & Steps** persisted locally per `(meal.id, meal.updated_at)` with a `Reset checklist` button so interrupted cooks never lose their place!
4. **Returning-Family Meals Library & Insights Targets (`UX-F17`, `UX-F18`):**
   - Collapse first-time quick-add examples behind a disclosure when the household already has meals so Search & Add lead `/meals`; enlarge Insights period buttons.

---

## 2. Scope & Exact Technical Requirements

### 2.1 This Week Compact Mobile Top Bar & Tonight Highlight (`WeeklyPlanSection.tsx`, `WeekGenerationProgress.tsx` — `UX-F10`, Strategic #5)
1. **Compact Mobile Top Layout (`< md`):**
   - Tighten vertical padding/margins on the `This Week's Dinners` header block, week navigation row (`Prev` / date range / `Next`), primary CTA row (`Regenerate Week` / `View Shopping List`), and collapsed `Customize this week` summary bar on mobile (`p-3.5 sm:p-5`, tighter vertical stacks, concise inline secondary links) so the first dinner card starts visibly above the fold on `390×844` (significantly above the current `y = 973px`!).
   - Keep all planned dinner cards visible in the list (do **NOT** hide the week behind a collapsed accordion).
2. **Tonight Highlight & `Jump to Tonight` Pill:**
   - Compute local today's ISO date (`YYYY-MM-DD`). If today matches one of the current week's rendered slot cards (`slot.slot_date === todayIso`):
     - Add a crisp **`Tonight`** badge (`bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300`) and subtle `ring-2 ring-emerald-600/35` highlight on tonight's card (`id="tonight-slot-card"` with `scroll-mt-20`).
     - Render a compact 1-tap **`Tonight: {title}`** (or **`Jump to Tonight`**) pill near the top of `WeeklyPlanSection` (`min-h-10`) that smoothly scrolls `#tonight-slot-card` into view when tapped.
3. **Auto-Scroll Generation Progress (`WeekGenerationProgress.tsx` & `WeeklyPlanSection.tsx`):**
   - Attach a ref to `WeekGenerationProgress`'s container/heading (`scroll-mt-20`, `tabIndex={-1}`). When `showGenerationProgress` transitions from `false` to `true`, scroll it smoothly into view (`block: 'start'`) and move focus to the heading so small-phone (`375×667`) users immediately see Stage 1 & Stage 2 progress instead of an empty screen above the fold!

### 2.2 Planner Touch Precision (`WeeklyPlanSection.tsx`, `NewMealRatioSlider.tsx` — `UX-F11`, `UX-F18`)
1. **Separate `Reroll` vs. `More reroll options`:**
   - Replace the fused split-button border between `Reroll` and the `30×34` chevron (`More reroll options for {day}`) with two distinct, clearly separated buttons (`gap-2`, both `min-h-10`, chevron `min-w-10`) so tapping the menu never accidentally rerolls the night!
   - Keep exact `aria-label="More reroll options for ..."` and menu `role="menu"` semantics so all existing E2E tests pass.
   - Ensure each item inside the reroll menu has `min-h-11` (`44px`) row height.
2. **Touch-Friendly `NewMealRatioSlider.tsx`:**
   - Wrap the native `<input type="range">` in a generous `min-h-11 flex items-center` container and style a larger, easy-to-grab thumb (`24px` circle via Tailwind `[&::-webkit-slider-thumb]` / `[&::-moz-range-thumb]`) while keeping vertical page scrolling smooth (`touch-pan-y` on the container).
   - Add 3 compact quick-preset buttons (`Favorites only (0%)`, `Balanced (50%)`, `All new (100%)` — `min-h-9 px-2.5 text-xs`, `aria-pressed` when matched) so mobile users can jump to common ratios in a single tap without dragging!
3. **Weekly Card & Breakfast/Lunch Touch Targets:**
   - Enlarge `+ Favorite` pill to `min-h-9 px-3`, Thumbs Up/Down buttons to `min-h-10 min-w-10`, Breakfast/Lunch `✎` buttons to `min-h-10 min-w-10`, and Breakfast option chips to `min-h-10 px-3` (`gap-2`).
   - Enlarge per-child lunch selector tabs from `20px` high to `min-h-10 px-3 text-sm` (`gap-2`) with unmistakable selected state, and repeat the selected child's name in the Save button label (e.g., `Save {selectedChild.name}'s lunch`) so parents never accidentally save to the wrong child!
   - Add a subtle link inside the lunch editor (`Manage recurring lunch routines →` linking to `/staples?tab=routines`) to bridge the discoverability gap noted in `UX-F18`.
   - When expanding Breakfast or Lunch editors on mobile, call `scrollIntoView({ block: 'nearest' })` so the editor isn't hidden underneath the fixed bottom nav.

### 2.3 Hands-Busy Cooking Continuity on `/meals/:mealId` (`MealDetailPage.tsx` — `UX-F12`, Strategic #4)
- **Preserve the read-first recipe page (`ADR-0009`):** keep allergen `SafetyBadge`, Kid Fork callout, and Pre-Prep callout clearly ahead of Ingredients & Steps.
- **Enlarge Back link:** give `Back to This Week` / `Back to Meals` `min-h-10 inline-flex items-center gap-1.5` hit height.
- **Early `Jump to Recipe` Pill:** render a compact secondary pill (`Jump to Ingredients & Steps`, `min-h-10`) right under the meal title & metadata tags (above the photo) that smoothly scrolls to `#recipe-ingredients` (`scroll-mt-20`).
- **Tap-to-Check Ingredients & Cooking Steps (Local Cooking Checklist):**
  - Each ingredient item (`#recipe-ingredients`) and each component cooking step (`#recipe-steps`) becomes interactively checkable via an accessible `<button type="button" role="checkbox" aria-checked={done}>` (or labeled `<input type="checkbox">`) with `min-h-11 w-full text-left` tap target:
    - Checked ingredients & steps render a subtle emerald checkmark, muted color, and line-through so a cook can glance at the phone across the counter and immediately see what's next!
    - Keep plain ingredient/step text unchanged in the DOM so existing tests asserting on ingredient text continue to pass cleanly.
  - **Local Persistence with Revision Invalidation:**
    - Store progress in `localStorage` under `suppergrid:cook-progress:${meal.id}` as `{ revision: meal.updated_at ?? '', ingredients: string[], steps: string[] }`.
    - When `meal.updated_at` changes (e.g., user edited the recipe), discard stale checked entries automatically.
    - Whenever `checkedCount > 0`, display a compact status bar above Ingredients (`{checkedIngredients}/{totalIngredients} ingredients · {checkedSteps}/{totalSteps} steps`) with a **`Reset checklist`** button (`min-h-9`).

### 2.4 Meals Library Returning-Family Layout & Insights Targets (`MealsPage.tsx`, `InsightsPage.tsx` — `UX-F17`, `UX-F18`)
- **`MealsPage.tsx` (`UX-F17`):**
  - When `meals.length === 0` (first-time empty library): keep the 3 quick-add example cards expanded just as today.
  - When `meals.length > 0` (returning household): place the **Search bar** (with a clear `×` button when non-empty, `min-h-10`), **Status filter tabs** (`min-h-10`), and compact **Add Meal** disclosure/input ahead of the meal list, and tuck the 3 quick-add example cards behind an expandable `Show examples` toggle (`<details>` or button) so returning families don't scroll `720–1035px` past instructions to find a saved meal!
  - Preserve existing quick-add functionality and E2E selectors (`Simple (2–3 words)…`, etc. — verify `05-...` Finding #4 mobile test opens examples or runs on an empty library; update the test cleanly if needed!).
- **`InsightsPage.tsx` (`UX-F18`):**
  - Enlarge the `4w` / `8w` / `16w` period selector buttons to `min-h-10 px-3` with `gap-2` (`>= 8px` separation), and enlarge the `Add to This Week` day-picker buttons to `min-h-10`.

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** build a full-screen modal "Cook Mode" or collapse This Week's dinner cards into a closed accordion.
- Do **NOT** modify `backend/app/` or `extension/`.
- Do **NOT** modify `SettingsPage` navigation/dirty-state or `OnboardingPage` drafts (those belong to `UX6-E`).

---

## 4. Verification & Acceptance Criteria
1. **Vitest Unit Tests (`frontend/src/tests/`):**
   - `WeeklyPlanSection`: verifies `Tonight` badge & `Jump to Tonight` pill appear when a slot matches today; `Reroll` and `More reroll options` are separate buttons; child lunch editor Save button includes the selected child's name and links to `/staples?tab=routines`; `NewMealRatioSlider` presets (`0%`/`50%`/`100%`) update value in 1 click.
   - `MealDetailPage`: checking off an ingredient and a cooking step updates `aria-checked`, persists across remount in `localStorage`, resets on `Reset checklist`, and invalidates cleanly when `meal.updated_at` changes.
   - `MealsPage`: examples are expanded when library is empty and collapsed behind `Show examples` when meals exist; Search clear `×` clears query.
2. **Playwright E2E:**
   - All existing E2E specs pass (`scripts/run_e2e.sh`); verify `05-deals-shopping-staples-and-navigation.spec.ts` Finding #4 mobile check remains green (remembering that test runs on an empty or newly seeded household—verify explicitly!).
3. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly.
