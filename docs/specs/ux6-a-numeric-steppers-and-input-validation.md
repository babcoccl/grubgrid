# Spec: UX6-A — Numeric Drafts, Dinner-Count Steppers & Safe Input Validation

> **Spec ID:** `UX6-A`  
> **Status:** Ready for Devin.ai *(run first in the `UX6` mobile usability sprint — zero DB migrations, frontend-only!)*  
> **Target Branch:** `feat/ux6-a-numeric-steppers-and-validation`  
> **Recommended Devin Model:** **Lite** *(focused frontend input-state & validation PR)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** Latest `main` (post-`QA-4`)  
> **Addresses `QA-4` Findings:** `UX-F01` (P1), `UX-F03` (P1), plus Settings ZIP validation from `QA-4` Section 3  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-4-mobile-ux-audit-report.md`

---

## 1. Objective

Fix the two highest-severity data-integrity & mobile-input bugs uncovered in `QA-4`:
1. **`UX-F01` (Dinner Count Leading Zero & Overwritten Day Exceptions):**
   - In `SettingsPage.tsx` (`Dinners per week (1–7)`), clearing the `<input type="number">` evaluates `Number("") -> 0`, forcing `0` into the box so typing `4` leaves a stuck `"04"`.
   - In `WeeklyPlanSection.tsx` (`Dinners this week`), clearing `5` clamps `0` to `1` and immediately calls `defaultDayTypes(1)`, **silently erasing explicit day overrides** (such as Tuesday `Eat Out` or Wednesday `Leftovers`), and typing `4` next turns `"1"` into `"14"` → clamped to `7` dinners!
2. **`UX-F03` (Malformed Numbers Silently Overwrite Saved Values with `null`):**
   - In `MealEditor.tsx` (prep/cook minutes), `StaplesPage.tsx` (quantity), and `ShoppingPage.tsx` (manual add quantity), pasting or typing non-numeric text (e.g., `"abc"`) evaluates `Number("abc") -> NaN`, which JSON-serializes as `null` and succeeds with `200`/`201` — silently deleting previously saved minutes or quantities!

---

## 2. Scope & Exact Technical Requirements

### 2.1 Shared `IntegerStepper` Component (`frontend/src/components/IntegerStepper.tsx`)
Create a clean, reusable, mobile-friendly bounded integer stepper component:
- **Props:**
  - `id: string`, `label: string` (or `ariaLabel`), `value: number`, `min: number`, `max: number`
  - `onChange: (nextValue: number) => void`
  - `onDraftValidChange?: (valid: boolean) => void` *(optional hook so parent forms can disable submit while draft is blank/invalid)*
  - `compact?: boolean`, `hint?: string`
- **Behavior:**
  - Renders `−` (`Decrease {label}`) button, a controlled **text input** (`type="text"`, `inputMode="numeric"`, `pattern="[0-9]*"`, labeled identically to the current inputs so existing tests using `getByLabel('Dinners per week (1–7)')` and `getByLabel('Dinners this week')` keep working!), and `+` (`Increase {label}`) button.
  - Both `−` and `+` buttons have comfortable touch targets (`min-h-11 min-w-11` — `>= 44×44px`), disable cleanly at `min`/`max`, and step `value` by `±1`.
  - **String-Draft Editing:** Maintain local `draft: string` synced when `value` changes externally.
    - Clearing the box (`""`) stays empty while typing — **NEVER** injects `"0"` or `"1"` mid-keystroke!
    - Typing `"4"` into an empty box produces `"4"` (not `"04"`, not `"14"` → `"7"`), commits `onChange(4)` cleanly without leading zeros.
    - Typing/pasting non-digits or out-of-range integers (e.g., `"abc"`, `"0"`, `"9"`) keeps the draft editable, shows a concise inline error (`Enter a whole number from ${min} to ${max}.`), calls `onDraftValidChange?.(false)`, and does **not** emit a bogus `onChange`.
    - On `blur`: if draft is valid in `[min, max]`, normalize (strip leading zeros like `"04"` → `"4"`) and commit; if draft is empty, revert display to the last committed `value` (or if invalid, retain the inline error and block parent Save/Generate until fixed).

### 2.2 Preserve Explicit Day Choices in `WeeklyPlanSection.tsx` (`UX-F01`)
Replace the raw `<input type="number">` for `Dinners this week` (`WeeklyPlanSection.tsx:1483-1491`) with `<IntegerStepper id="planner-dinner-count" label="Dinners this week" min={1} max={7} ... />` AND fix `updateDinnerCount(count: number)`:
- **NEVER** blindly call `setDayTypes(defaultDayTypes(count))` when `daysCustomized` is true or any day currently has an explicit exception (`eat_out`, `leftovers`, or user-set `skip`)!
- Implement deterministic reconciliation helper `reconcileDayTypesForCount(currentDayTypes, targetCount, defaultScheduleTypes)`:
  - Let `currentPlanned` = days currently set to `'planned_meal'`.
  - Let `nonExceptionSkips` = days currently `'skip'` (not `'eat_out'` and not `'leftovers'`).
  - **When decreasing** (`targetCount < currentPlanned.length`): flip the lowest-priority `'planned_meal'` days (reverse `DAY_PRIORITY` order: Sun, Sat, Fri, Thu, Wed, Tue, Mon) to `'skip'` until `planned === targetCount`. All `'eat_out'` and `'leftovers'` days stay 100% untouched!
  - **When increasing** (`targetCount > currentPlanned.length`): flip `'skip'` days (in `DAY_PRIORITY` order: Mon–Fri, then Sat–Sun) to `'planned_meal'` until `planned === targetCount` or no `'skip'` days remain.
  - **Conflict handling:** If the user has explicit `'eat_out'` / `'leftovers'` overrides such that fewer than `targetCount` non-exception days exist (e.g., 2 nights set to `Eat Out` and user steps count to `6`), keep the explicit `'eat_out'`/`'leftovers'` days untouched, clamp effective planned nights to the available slots, and display a concise inline helper note right below the stepper (e.g., *"You have 2 nights set to Eat Out or Leftovers — change a day below to plan more dinners."*).
- Block `Plan My Week` / `Regenerate Week` inside `Customize` if the dinner-count draft is currently invalid.

### 2.3 Wire `IntegerStepper` & ZIP Validation in `SettingsPage.tsx`
- Replace `Dinners per week (1–7)` (`SettingsPage.tsx:144-152`) with `<IntegerStepper id="settings-dinners-per-week" label="Dinners per week (1–7)" min={1} max={7} ... />`.
- Disable the Defaults `Save` button (or block submit with inline error) while the dinner-count draft is invalid.
- **Settings ZIP validation (`SettingsPage.tsx:128-132`):**
  - Add `inputMode="numeric"` and `autoComplete="postal-code"`.
  - Before submitting Defaults save: if `zip_code.trim()` is non-empty and does NOT match `/^\d{5}$/`, show a clear inline error (`Enter a 5-digit US ZIP code (or leave blank).`) and block the `PATCH` instead of silently persisting `"x123456"`. Allow empty string (clears ZIP) and preserve leading zeros (`"04101"`).

### 2.4 Shared Strict Numeric Parsing & Validation (`UX-F03`)
Create a small pure utility module `frontend/src/utils/numberValidation.ts`:
- `parseOptionalWholeMinutes(raw: string, { min = 0, max = 1440 }): { ok: true; value: number | null } | { ok: false; error: string }`
  - Empty / whitespace-only → `{ ok: true, value: null }` *(intentional clear preserved!)*
  - Strict whole non-negative integer within `[min, max]` (rejects `"abc"`, `"-3.5"`, `"12.5"`, `"1e3"`) → `{ ok: true, value: n }`
  - Otherwise → `{ ok: false, error: 'Enter whole minutes (0–1440).' }`
- `parseOptionalQuantity(raw: string, { allowFractions = false, allowZero = false }): { ok: true; value: number | null } | { ok: false; error: string }`
  - Empty / whitespace-only → `{ ok: true, value: null }` *(intentional clear preserved!)*
  - Validates finite positive (or `>= 0` when `allowZero`) decimal (and common fractions like `1/2`, `3/4`, `1 1/2` when `allowFractions` is true, matching `MealEditor`'s existing fraction parser!).
  - Rejects `"abc"`, `"bad"`, `"NaN"`, `"Infinity"`, negative numbers with a clear inline message.

Apply across all 4 affected editors — **never** sending `null` on malformed input, keeping the user's draft intact, and showing the error right next to the invalid field:
1. **`MealEditor.tsx` (`prep_minutes`, `cook_minutes`):** Validate with `parseOptionalWholeMinutes` before `PATCH`/`POST`; show field-specific inline error and abort mutation if invalid; keep existing fraction validation on ingredient quantities.
2. **`StaplesPage.tsx` (Add & Edit staple `quantity`):** Validate with `parseOptionalQuantity(raw, { allowFractions: true, allowZero: true })`. Distinguish intentional clear (explicit `null`) from malformed input (blocked locally with inline error — never silently wipes `1` to `null`!).
3. **`ShoppingPage.tsx` (Manual add `quantity`):** Add `inputMode="decimal"` to the Qty input (`ShoppingPage.tsx:792`), validate with `parseOptionalQuantity(raw, { allowFractions: true, allowZero: false })`, show inline error and preserve draft instead of creating a `null`-quantity row on `"abc"`.
4. **`RoutinesManager.tsx` (Routine item `quantity`):** Reuse `parseOptionalQuantity(raw, { allowFractions: true, allowZero: false })` so fraction/decimal handling is 100% consistent with `MealEditor`, `StaplesPage`, and `ShoppingPage`, with inline row-level guidance.

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** modify `backend/app/` or `extension/`.
- Do **NOT** redesign mobile header, shopping row layout, Settings navigation, or `index.css` typography/contrast in this PR (those belong to `UX6-B` through `UX6-E`).

---

## 4. Verification & Acceptance Criteria
1. **Vitest Unit Tests (`frontend/src/tests/`):**
   - `IntegerStepper` / `SettingsPage` test: clearing `5` leaves box empty (no `0`), typing `4` commits `4` (no `04`), `−`/`+` buttons respect `1–7` bounds, invalid paste shows error and blocks save.
   - `WeeklyPlanSection` Customize test: set Tuesday to `Eat Out`, clear `Dinners this week` and type `4` → value is `4` (NOT `7`), and Tuesday **remains `Eat Out`**! Also test stepping count past available non-exception days shows the conflict hint without erasing `Eat Out`.
   - `numberValidation` + component tests (`MealEditor`, `StaplesPage`, `ShoppingPage`, `RoutinesManager`): pasting `"abc"` or `"-3.5"` displays an inline error and triggers **zero** API write calls; intentional empty clear still sends `null`; valid fractions (`"3/4"`) and decimals (`"2.5"`) succeed.
   - `SettingsPage` ZIP test: `"04101"` saves cleanly, `"x123456"` shows inline error and blocks save.
2. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly (all 31+ tests green, zero regressions).
