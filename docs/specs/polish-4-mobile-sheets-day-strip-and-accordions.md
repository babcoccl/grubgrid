# Spec: POLISH-4 — Slide-Up Mobile Bottom Sheets, Visual 7-Day Schedule Strip & Smooth Accordions

> **Spec ID:** `POLISH-4`  
> **Status:** Ready for Devin.ai *(run after `POLISH-3` merges — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/polish-4-mobile-sheets-day-strip-and-accordions`  
> **Recommended Devin Model:** **Astra 6.3** *(authored the `QA-5` §3 sheet/focus/inert/keyboard accessibility contract — ideal for clean dialog focus management & mobile sheet UX)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `POLISH-3` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-5-visual-craft-and-motion-report.md` (§3 interactions #6, #7 + Sheet Contract, §4.1, §5 De-forming catalog, §6, §7)

---

## 1. Objective

Replace SupperGrid's most "data-entry" mobile controls with sleek, tactile, consumer-grade interactions:
1. **Accessible Slide-Up Mobile Bottom Sheet (`MobileSheet.tsx` — `QA-5` §3 Interaction #7 & Sheet Contract):**
   - Below `768px` (`< md`), replace cramped dropdown menus and raw `<select>` pickers in **This Week's Reroll / Pick Saved Meal** flow with a crisp slide-up modal sheet (`24px` top corners, `40%` scrim, `+24px` slide-up over `240ms`, `120ms` ease-in exit, full keyboard Tab trap, `Escape` + visible Close button, focus restoration to trigger, `85dvh` max-height with internal scroll & safe-area padding — **no fake drag handle** until gesture physics are ever needed!).
   - Keep anchored popover menus / native desktop ergonomics at `md:`+ (`>= 768px`).
2. **Tactile 7-Day Button Strip in `Customize this week` (`WeeklyPlanSection.tsx` — `QA-5` §5 De-forming):**
   - Replace the 7 stacked native `<select>` dropdowns in `Customize this week` with a sleek **7-day button strip** (Mon–Sun pills showing each day's short status like `Dinner`, `Eat Out`, `Leftovers`, `Skip`, wrapping cleanly 4 + 3 on `375px` phones).
   - Tapping any day highlights it and reveals **one clean radio pill group** (`Planned Dinner` / `Leftovers` / `Eat Out` / `Skip`) for the active day — cutting 7 clunky dropdowns down to one tactile, scannable strip while preserving `UX6-A`'s explicit exception protection & conflict message!
   - Also reuse this same clean 7-day strip pattern in `SettingsPage.tsx`'s Weekly Schedule section (`QA-5` §5) so Settings stops repeating 7 × 4 = 28 form fields vertically on mobile!
3. **Smooth CSS Grid `0fr → 1fr` Accordion Transitions (`QA-5` §3 Interaction #6):**
   - Create a reusable `<SmoothDisclosure>` wrapper using CSS Grid `grid-template-rows: 0fr → 1fr` (`180ms` open / `120ms` close, `inert` when closed, instant under `prefers-reduced-motion: reduce`) and apply it to `Customize this week`, `Already at home` (Shopping), `Show examples` (Meals), and the weekly `All N prep notes` disclosure!

---

## 2. Scope & Exact Technical Requirements

### 2.1 Reusable `MobileSheet` Component (`frontend/src/components/MobileSheet.tsx`)
Implement the exact accessible sheet contract from `QA-5` §3:
- **Props:** `open: boolean`, `onClose: () => void`, `title: string`, `subtitle?: string`, `onBack?: () => void`, `children: ReactNode`, `footer?: ReactNode`, `triggerRef?: RefObject<HTMLElement | null>`
- **Behavior & Accessibility:**
  - Uses a clean modal dialog (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`), rendered in a portal or top-level fixed layer (`z-50`).
  - **Animations (Pure CSS, `prefers-reduced-motion` aware):**
    - Backdrop scrim (`bg-stone-950/40`, optional `backdrop-blur-[6px]` via `supports-[backdrop-filter]`) fades in over `var(--sg-duration-base)` (`180ms`).
    - Sheet panel (`rounded-t-3xl bg-white dark:bg-stone-900 shadow-[0_-16px_40px_rgba(0,0,0,0.18)] max-h-[85dvh] flex flex-col pb-[env(safe-area-inset-bottom)]`) slides up from `+24px` + opacity `0 → 1` over `var(--sg-duration-expressive)` (`240ms`, `--sg-ease-out`), closing in `120ms` (`--sg-ease-in`) with exit layer `pointer-events-none`.
    - Do **NOT** render a decorative drag handle (per `QA-5` §3, avoids implying swipe-dismissal before gesture physics exist).
  - **Header:** Optional `← Back` button (`min-h-11 min-w-11`), editorial `title` (`tabIndex={-1}`, focused on open), and explicit visible `Close` (`×`) button (`min-h-11 min-w-11`, `aria-label="Close {title}"`).
  - **Focus & Scroll Hygiene:** Trap `Tab`/`Shift+Tab` inside the dialog (matching `WelcomeEasterEggOverlay.tsx`), lock background scroll without losing `window.scrollY`, dismiss on `Escape` and backdrop tap (only when no unsaved text would be lost), and restore focus cleanly to `triggerRef.current` (or parent card) on close!

### 2.2 Pilot `MobileSheet` on This Week Reroll & Pick Saved Meal (`WeeklyPlanSection.tsx`)
- Keep the primary `Reroll` button as 1-tap immediate reroll on both mobile and desktop!
- On **desktop (`>= 768px`, `md:`)**: keep the anchored `role="menu"` dropdown (`More reroll options for {day}`) unchanged so existing desktop ergonomics & tests work seamlessly.
- On **mobile (`< 768px`)**: tapping `More reroll options for {day}` opens `<MobileSheet title="{Day} dinner options">` with large, well-grouped `min-h-12` choice rows:
  - Group 1 — **Swap Dinner:** `Reroll any dinner`, `Swap to a Family Favorite`, `Try a New Idea`, `Use a Weekly Deal`, **`Pick a saved meal…`**
  - Group 2 — **Change Night Type:** `Leftovers`, `Eat Out`, `Skip this night` (or `Restore planned dinner` if currently non-meal)
- Selecting **`Pick a saved meal…`** inside the mobile sheet transitions **in place** to a searchable saved-meal list inside the same sheet (with `← Back` returning to options!), showing each eligible safe favorite's **compact thumbnail/plate**, **title**, and **cook time** (`min-h-12` rows, preserving blocked-allergen filtering and marking the current meal!).
- *(Note: Verify existing `@mobile` Playwright test in `05-deals-shopping-staples-and-navigation.spec.ts` that opens `More reroll options for ` — keep `role="menu"` or update the `@mobile` assertion cleanly to match the named sheet dialog so all E2E tests pass!)*

### 2.3 Tactile 7-Day Button Strip (`frontend/src/components/DayScheduleStrip.tsx`, `WeeklyPlanSection.tsx`, `SettingsPage.tsx`)
Create a clean, reusable 7-day strip component:
- **In `WeeklyPlanSection.tsx` (`Customize this week`):**
  - Replace the 7 stacked `<select>` elements (`WeeklyPlanSection.tsx:1619-1699`) with 7 tactile day buttons (`Mon`–`Sun`, wrapping cleanly `grid-cols-4 sm:grid-cols-7 gap-2`, each `min-h-12` showing short day name + crisp status pill like `Dinner`, `Eat Out`, `Leftovers`, `Skip` with subtle tint for non-dinner exceptions).
  - Tapping a day selects it (`aria-pressed="true"`) and reveals **one horizontal radio pill group** (`role="radiogroup"`, `aria-label="{Day} plan type"`) directly below the strip: `Planned Dinner` | `Leftovers` | `Eat Out` | `Skip` (`min-h-11` buttons).
  - Changing the active day's type updates `dayTypes[activeDay]` immediately and keeps `UX6-A`'s `IntegerStepper` + exception preservation + conflict notice 100% intact!
- **In `SettingsPage.tsx` (Weekly Schedule):**
  - Upgrade the 7 stacked weekday schedule rows on mobile/desktop to use the same 7-day selector strip (showing each day's summary, e.g., `Tue · ≤30m`, `Wed · Leftovers`) opening **one active day editor** below it (Day Type radio pills, Max Active Time quick-pick pills `Any` / `20m` / `30m` / `45m` / `60m` / `90m`, Preferred Appliance radio pills including `No preference`, and Day Label input) — dramatically shrinking Settings' vertical length while keeping section-level `Save` and dirty tracking (`UX6-E`) 100% intact!
  - Ensure any validation error on a non-active day surfaces cleanly above the strip with a 1-tap jump to that day.

### 2.4 Reusable `SmoothDisclosure` Accordion (`frontend/src/components/SmoothDisclosure.tsx`)
- Pure CSS Grid disclosure (`grid transition-[grid-template-rows,opacity] duration-[var(--sg-duration-base)] ease-[var(--sg-ease-out)]` toggling `grid-rows-[0fr] opacity-0` ↔ `grid-rows-[1fr] opacity-100`, inner wrapper `overflow-hidden min-h-0`, `inert` attribute set on inner content while closed so keyboard focus never enters collapsed controls!).
- Wire `<SmoothDisclosure>` cleanly onto:
  1. `Customize this week` (`WeeklyPlanSection.tsx`)
  2. `All N prep notes` (`WeeklyPlanSection.tsx`)
  3. `Already at home` (`ShoppingPage.tsx`)
  4. `Show examples` (`MealsPage.tsx`)
- Keep all existing button labels, `aria-expanded` attributes, and E2E expectations working (when closed, ensure tests that expect inputs not to be visible/present still pass — e.g., conditionally unmount after close OR verify `04-this-week-*.spec.ts:54` `expect(page.getByLabel('Dinners this week')).toHaveCount(0)` by unmounting children on `transitionend` / immediately under reduced motion or when closed!). **Important check:** Look at `04-this-week-meals-and-breakfast-lunch.spec.ts:54` which asserts `toHaveCount(0)` when Customize closes — handle unmount-after-exit cleanly (with a `200ms` fallback timer or `0ms` under reduced motion) so closing animates smoothly AND removes hidden controls from the DOM!

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** add swipe-to-dismiss gestures or Framer Motion (`motion`).
- Do **NOT** convert Breakfast/Lunch or Shopping Saved-Product-Link editors to sheets in this PR (pilot the sheet on Reroll & Pick Saved Meal first per `QA-5` §7!).
- Do **NOT** modify `backend/app/` or `extension/`.

---

## 4. Verification & Acceptance Criteria
1. **Unit Tests (`frontend/src/tests/`):**
   - `MobileSheet`: verifies focus moves to dialog heading, `Tab`/`Shift+Tab` stay trapped, `Escape` & Close button dismiss and restore focus to trigger.
   - `WeeklyPlanSection`: verifies mobile Reroll sheet opens, switches in-place to Pick Saved Meal (filtering out blocked-allergen meals) with working `← Back`, and Customize 7-day strip updates day types while preserving explicit exceptions on dinner-count edits.
   - `SettingsPage`: verifies 7-day schedule strip selects a day, edits time/type/label, triggers dirty state, and saves cleanly (updating any E2E/unit test in `03-settings-toggles-appliances-and-schedule.spec.ts` to click the day pill first before choosing time/type/label!).
   - `SmoothDisclosure`: verifies `aria-expanded`, smooth class toggle, and clean DOM removal after close.
2. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly at desktop (`1440×900`) and `@mobile` (`390×844` & `375×667`).
