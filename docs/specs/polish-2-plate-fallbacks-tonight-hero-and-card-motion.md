# Spec: POLISH-2 — Consistent Culinary Plate Fallbacks, Tonight Hero Band, Compact Prep & Dinner Card Motion

> **Spec ID:** `POLISH-2`  
> **Status:** Ready for Devin.ai *(run after `POLISH-1` merges — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-2-plate-fallbacks-tonight-hero-and-card-motion`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(visual craft, SVG culinary fallback composition, hero framing & card micro-interactions)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `POLISH-1` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-5-visual-craft-and-motion-report.md` (§2 plate fallback, §3 interactions #1, #5, #10, §4.1, §4.2, §4.4, §7)

---

## 1. Objective

Transform **This Week (`/`)**, **Meals (`/meals`)**, and **Recipe Detail (`/meals/:mealId`)** so food—not admin controls—immediately commands the eye:
1. **Consistent Illustrated Plate Fallback (`MealMediaFrame`):** Give every unpictured (or failed-photo) meal a warm, editorial, protein-colored illustrated plate motif carried identically from `This Week` → `Meals` → `Meal Detail`, with reserved aspect/height frames so cards never jump and unpictured dinners look intentionally designed alongside photographed meals!
2. **Tonight Editorial Hero Band & Compact Prep Disclosure (`This Week`):** Upgrade the tiny `Tonight` jump chip into a warm cream editorial hero band (`>= 96px` tall) showing tonight's thumbnail/plate, serif dish title, and cook time—and collapse 5 stacked prep reminders into a clean sage strip (`Next prep + All N` disclosure) so dinner is immediately recognizable above the fold on mobile!
3. **Signature Dinner-Card Micro-Interactions (Pure CSS):**
   - Smooth crossfade / `+4px` settle (`180ms`) when a night is rerolled or swapped (never losing focus or controls).
   - Staggered fade-up reveal (`0 / 40 / 80ms`) on the first 3 visible cards when a freshly generated week lands after `WeekGenerationProgress`.
   - Tactile icon fill + `--ease-pop` bounce (`180ms`) on `+ Favorite` and Thumbs Up / Down (`FeedbackBar.tsx`).

---

## 2. Scope & Exact Technical Requirements

### 2.1 Shared `MealMediaFrame` & Deterministic Illustrated Plate Fallback (`frontend/src/lib/mealVisuals.ts`, `frontend/src/components/MealPhoto.tsx`)
1. Extend `mealVisual(tags)` in `frontend/src/lib/mealVisuals.ts` with warm culinary palette tokens for each protein/tag category:
   - `poultry` (`chicken`, `turkey`): **Saffron** warm tint (`Drumstick`)
   - `beef` (`beef`, `pork`, `steak`, `bacon`, `ham`): **Paprika / Terracotta** warm tint (`Beef`)
   - `fish` (`fish`, `salmon`, `shrimp`, `cod`, `tuna`): **Sea Glass** calm tint (`Fish`)
   - `plant` (`vegetarian`, `tofu`, `bean`, `lentil`, `veggie`): **Sage** herb tint (`Leaf`)
   - `fallback` (unknown): **Warm Oat** tint (`UtensilsCrossed`)
2. Create a shared `MealPlateArtwork` / enhanced `MealPhoto.tsx` component that:
   - Always reserves consistent media geometry **outside** the `<img>` (never collapsing to `0px`!):
     - Weekly card variant: `h-24` (`96px`) clean rounded top/inset frame
     - Meals library card variant: `h-36` (`144px`) visual card header
     - Meal Detail variant: crisp `aspect-[4/3] w-full max-w-[320px]` frame (side-by-side with title on desktop, stacked cleanly on mobile)
   - Renders the deterministic **Illustrated Plate Fallback** underneath until any real photo decodes (and as the permanent artwork when a meal has no image or its image fails to load!):
     - Soft diagonal `125deg` culinary gradient (cream blended into category accent in Light mode; deep stone blended into category accent in Dark mode).
     - Decorative (`aria-hidden="true"`) off-center subtle double plate-rim SVG circles + centered `36px` Lucide motif + 3 tiny organic seed/herb accent marks.
     - Deterministic left/right rim placement based on the parity of the last hex character of `mealId` so a 5-night grid feels subtly varied yet the **same dish looks identical** across This Week, Meals, and Meal Detail!
   - When a real cached photo is present and decodes cleanly, smoothly fades the `<img>` in (`opacity 0 → 1`, `180ms`) over the plate fallback (`object-cover`).
   - Preserves attribution (`"Similar dish"` / source link) and in-flow `Try another photo` / `Upload` / `Remove` recovery on `MealDetailPage` (`UX-F15` zero overlap!).
   - **Never** renders media on skipped/leftovers/eat-out slots.

### 2.2 Tonight Editorial Hero Band & Compact Prep Strip (`DashboardPage.tsx`, `WeeklyPlanSection.tsx`)
1. **Unify Top Hierarchy on `/`:**
   - Avoid competing double headings/duplicate Shopping links between `DashboardPage.tsx` and `WeeklyPlanSection.tsx`; keep one crisp editorial `<h1>This Week</h1>` paired cleanly with date navigation and subtle quick links (`Weekly Deals` with deal count badge + `Shopping List`), using `.card-raised` for dinner cards.
2. **Tonight Warm Cream Hero Band (`WeeklyPlanSection.tsx`):**
   - Upgrade the `Jump to Tonight` chip into a sleek, clickable `.surface-cream` hero band (`min-h-[96px]`, rounded-2xl, subtle warm shadow) when today matches a planned dinner slot in the current week:
     - Shows a compact thumbnail (`MealPhoto` / illustrated plate), `"TONIGHT"` uppercase eyebrow, editorial serif dish title (`.font-editorial`), cook time (`.tabular-meta`), and subtle arrow cue (`Jump to Tonight` accessible name preserved!).
     - Clicking scrolls smoothly (`instant` under `prefers-reduced-motion`) to `#tonight-slot-card` (keeping chronological week order intact!).
     - If tonight is `Leftovers` / `Eat Out` / `Skip`, show a compact single-line Tonight note instead of an oversized empty box.
3. **Compact Sage Prep Strip (`WeeklyPlanSection.tsx`):**
   - Restyle the weekly pre-prep reminder strip with `.surface-sage` (matching `MealDetailPage`'s `.callout-prep` so amber stays exclusively for Kid Fork!).
   - When `>= 2` prep reminders exist, show the **next upcoming prep item** inline plus an accessible `"All {N} prep notes"` disclosure toggle so 5 prep reminders don't eat `294px` above Monday's dinner card!
4. **Calmer Breakfast/Lunch Footer Contrast on Dinner Cards:**
   - Replace loud dark-mode filled lunch mode pills (`blue`/`green` overpowering the dish title) with quieter subtle tinted markers + crisp text so the serif dish name always wins the visual hierarchy!

### 2.3 Editorial Recipe Masthead (`MealDetailPage.tsx`) & Visual Meal Cards (`MealsPage.tsx`)
- **`MealDetailPage.tsx`:** Pair the editorial `<h1>` title, source attribution, cook times (`.tabular-meta`), and `Jump to Ingredients & Steps` alongside the `4:3` `MealPhoto`/plate frame on desktop (`md:grid-cols-[1fr_320px]`), stacking cleanly on mobile—putting secondary maintenance (`Delete`, photo replacement/upload) in a tidy secondary action row/disclosure below the primary `Edit` button while keeping Allergy, Kid Fork, and Sage Pre-Prep callouts clearly above Ingredients & Steps!
- **`MealsPage.tsx`:** Upgrade meal cards to `.card-raised` with the `144px` `MealPhoto`/plate header, editorial serif dish title, plain-baseline time & ingredient count (`.tabular-meta`), and SafetyBadge—moving secondary card maintenance cleanly so cards read like a modern recipe gallery on both desktop (2-column grid) and mobile (1-column visual feed).

### 2.4 Signature Dinner Card Micro-Interactions (`WeeklyPlanSection.tsx`, `FeedbackBar.tsx`)
1. **Reroll / Swap Settle (`QA-5` Interaction #1):**
   - Keep the `<article>` card, focus, and buttons mounted; key the inner title/media wrapper on `slot.meal_id ?? slot.slot_type` so when a reroll or swap returns a new dinner, the dish title/media settles in smoothly (`sg-reveal-up`, `+4px`, `180ms`, `0ms` under reduced motion). On error, keep the existing dish untouched.
2. **Staggered Week Reveal (`QA-5` Interaction #10):**
   - Right when `showGenerationProgress` transitions from active generation to displaying the freshly generated week, apply staggered `.sg-reveal-up` delays (`0ms`, `40ms`, `80ms`) to the first 3 visible dinner cards (all hit targets immediately interactive; never replays on cache refetch or single-night reroll!).
3. **`+ Favorite` & Thumbs Pop (`QA-5` Interaction #5):**
   - Apply `.sg-icon-pop` (`--ease-pop`, `180ms`) on the star/heart/thumbs icon when `+ Favorite` succeeds or Thumbs Up/Down is toggled, keeping clear `aria-pressed` state and distinct up/down visual contrast.

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** change Shopping List rows, Deals cards, bottom sheets, or Settings/Onboarding in this PR (`POLISH-3`–`POLISH-5`).
- Do **NOT** remove or alter Feedback on planned dinners or break any existing allergy safety badges, Kid Fork notes, or `UX6` confirmation guards.
- Do **NOT** modify `backend/app/` or `extension/`.

---

## 4. Verification & Acceptance Criteria
1. **Unit Tests (`frontend/src/tests/`):**
   - `MealPhoto` / `mealVisuals`: verifies deterministic plate fallback renders for every protein category (`poultry`, `beef`, `fish`, `plant`, `fallback`), stays consistent for the same `mealId`, and shows clean fallback on image `error` without collapsing height.
   - `WeeklyPlanSection`: verifies Tonight cream hero band renders dish title & jumps to `#tonight-slot-card`; `>= 2` prep reminders collapse behind `"All N prep notes"` disclosure and expand cleanly; Reroll keeps controls mounted and updates keyed dish content.
   - `MealDetailPage` & `MealsPage`: verify editorial headers, reserved media frames, and all existing tests pass cleanly.
2. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly (all tests green on desktop + `@mobile` `390px`, zero horizontal overflow).
