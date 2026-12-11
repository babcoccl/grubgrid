# Spec: ONBOARD-5 — Onboarding v2 Live-Test UX Polish

> **Spec ID:** `ONBOARD-5`  
> **Status:** Ready for Devin.ai *(run on current `main` after `ONBOARD-4`)*  
> **Target Branch:** `feat/onboard-5-onboarding-ux-polish`  
> **Recommended Devin Model:** Lite *(tight frontend-only UX polish across 4 onboarding components + tests; zero backend changes; zero migrations)*  
> **Prerequisites:** `ONBOARD-4` (`1edad21`) merged on `main`  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`, `docs/specs/onboard-4-onboarding-v2-wizard-and-launch-screen.md`

---

## 1. Objective

Address five direct usability refinements surfaced during live end-to-end testing of the new Onboarding v2 flow (`ONBOARD-4`), strictly within `frontend/`:

1. **Allergies Step (`AllergiesStep.tsx` & `OnboardingStepper.tsx`) — Clearer Title & Visual Separation:**
   - Rename the step heading to **`Allergies and Likes`** (and update the Step 2 label in `OnboardingStepper.tsx` to **`Allergies & Likes`**).
   - Inside every family member card, clearly separate **Allergies** from **Likes & Dislikes** into two visually distinct sub-sections (each with its own clear label and a subtle bordered/divider boundary so medical allergy toggles never blend visually into casual food preferences).
2. **Favorite Meals Step (`FavoriteMealsStep.tsx`) — Growing `Recipe URLs` List:**
   - Rename **`Recipe URLs to scrape`** → **`Recipe URLs`** (drop `"to scrape"`).
   - Replace the raw `<textarea>` with a clean **growing list**: a single-line URL input + **`Add`** button that validates and appends URLs to a list beneath it (with per-item `X` remove buttons, duplicate prevention, Enter-to-add, smart batch paste splitting if multiple newline-separated URLs are pasted, and auto-including any still-typed valid URL when clicking `Save & Continue`).
3. **Staples Step (`StaplesStep.tsx`) — Unmistakable Visual Tabbed Container:**
   - Replace the pill-styled `chipClass(...)` tab buttons (which looked identical to the selectable staple chips underneath!) with a clear **folder-tab / bordered tab-panel container** (`role="tablist"` attached flush to the top border of a `role="tabpanel"` container, displaying live selected counts on each tab like `Always in my pantry (12)` and `Buy regularly (3)`).
4. **Building Your First Week Screen (`OnboardingLaunchScreen.tsx`) — Remove Premature Early-Exit Button:**
   - Remove the 25-second timeout (`setCanContinue(true)`) that showed **`Continue to This Week now`** during normal active generation (local LLM enrichment routinely takes 25–45s and should run cleanly to completion!).
   - Keep **`Continue to This Week now`** strictly for genuine error / failed-recipe / allergy-blocked-existing-week states so users are never stranded on a failure, while normal active generation runs uninterrupted straight through `All set!` → This Week.
5. **Adopt the Same Animated Step-by-Step Progress Screen for `Plan My Week` & `Regenerate Week` (`WeeklyPlanSection.tsx`):**
   - Replace the generic `PlanningSkeleton` on This Week with the same crisp, transparent step-by-step progress card style used in `OnboardingLaunchScreen.tsx` whenever a user clicks **`Plan My Week`** or **`Regenerate Week`**:
     1. **Planning your weekly lineup** *(matching favorites, local deals & web recipes to your dinner nights…)*
     2. **Writing full recipes & matching dish photos** *(live `X of N ready` counter with each actual dinner title ticking from amber spinner → green checkmark as enrichment finishes!)*
   - Automatically reveals the completed dinner cards once all planned recipes finish enriching (or exits immediately on a recipe failure / API error so the user can retry from the cards). Single-slot **Reroll** and direct loads of already-pending plans stay inline on individual cards.

### Explicit Non-Goals (Out of Scope for ONBOARD-5)
- **Zero backend edits and zero Alembic migrations.**
- Do **NOT** modify `StoresStep.tsx` or `HouseholdStep.tsx` (both tested cleanly in live walkthrough!).
- Do **NOT** break `390px` mobile responsiveness or Playwright E2E (`31/31`).

---

## 2. Frontend Specification (`frontend/`)

### 2.1 `AllergiesStep.tsx` & `OnboardingStepper.tsx`
- **`frontend/src/components/onboarding/OnboardingStepper.tsx`:**
  - Change Step 2 label in `STEPS` from `'Allergies'` to `'Allergies & Likes'`.
- **`frontend/src/components/onboarding/AllergiesStep.tsx`:**
  - Change heading `<h2 id="allergies-step-heading">` to **`Allergies and Likes`**.
  - Update subtitle cleanly: *"Allergies are checked on every meal. Likes and dislikes help tailor your week."*
  - Keep the prominent **`No known allergies`** quick-confirm button (add a brief muted hint next to/below it: *"No allergies? Tap to skip ahead, or add Likes & Dislikes below and click Confirm & Continue."*).
  - Inside each member `<article>` card, render **two clearly separated visual blocks**:
    1. **Allergies sub-section:** Tinted/subtle bordered panel (`mt-3 rounded-lg border border-amber-200/80 bg-amber-50/40 p-3 dark:border-amber-900/50 dark:bg-amber-950/20`) with explicit header **`Allergies`** (`text-xs font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-300`), containing the FDA Top 9 chips, custom allergen chips + add input, and the conditional `Keep out of all family meals` checkbox.
    2. **Likes & Dislikes sub-section:** Separated cleanly (`mt-3 rounded-lg border border-stone-200 bg-stone-50/60 p-3 dark:border-stone-800 dark:bg-stone-950/30`) with explicit header **`Likes & Dislikes`** (`text-xs font-semibold uppercase tracking-wide text-stone-600 dark:text-stone-400`) + optional tag, containing the `Likes` and `Dislikes` inputs (`grid gap-3 sm:grid-cols-2`).

### 2.2 `FavoriteMealsStep.tsx`
- Replace `recipeUrls: string` textarea state with:
  - `recipeUrlList: string[]` (array of added URLs)
  - `recipeUrlInput: string` (current single-line input)
  - `recipeUrlError: string | null` (inline validation hint if user attempts to add a non-`http(s)://` string)
- Section heading/label: **`Recipe URLs`** (never `"to scrape"`).
- Input row (`<form>` with `onSubmit`):
  - `<input className="input min-w-0 flex-1" type="text" inputMode="url" aria-label="Recipe URL" placeholder="https://www.budgetbytes.com/..." value={recipeUrlInput} ... />`
  - `<button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button>`
- Adding behavior (`addRecipeUrls(raw: string)`):
  - Split `raw` on newlines/whitespace so pasting 1 URL OR pasting multiple URLs both work smoothly.
  - Validate each trimmed entry starts with `http://` or `https://` and parses via `new URL(...)`; if invalid, set `recipeUrlError` (*"Enter a full recipe URL starting with https:// or http://"*).
  - Deduplicate and append valid URLs into `recipeUrlList` (respecting the overall 30-meal bulk cap).
- Growing list rendering beneath the input:
  - When `recipeUrlList.length > 0`, render `<ul aria-label="Added recipe URLs" className="mt-2 space-y-1.5">` where each item displays a crisp card/row (`flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs dark:border-stone-800 dark:bg-stone-950/40`) with the hostname bolded + truncated URL (`min-w-0 flex-1 truncate`) and an accessible remove button (`<X className="size-3.5" />`, `aria-label={\`Remove ${url}\`}`).
  - When empty, render a subtle helper line: *"Paste a link and click Add — repeat for as many recipes as you'd like."*
- On **`Save & Continue`**: if `recipeUrlInput.trim()` is a valid `http(s)://` URL, include it automatically alongside `recipeUrlList` and `favoriteMeals` before calling `POST /api/v1/meals/bulk`!

### 2.3 `StaplesStep.tsx`
- Compute live selection counts per tab:
  - `pantrySelectedCount`: number of selected keys starting with `'always_on_hand:'`
  - `weeklySelectedCount`: number of selected keys starting with `'buy_regularly:'`
- Replace the pill-chip tab buttons with a **connected folder-tab visual container**:
  - Outer container `<div className="min-w-0">`:
    - Tab bar (`<div className="flex items-end gap-1 border-b border-stone-200 dark:border-stone-700" role="tablist" aria-label="Staple types">`):
      - Each tab button (`role="tab"`, `aria-selected={tab === mode}`, `id={\`staples-tab-${mode}\`}`, `aria-controls={\`staples-panel-${mode}\`}`):
        - Active tab: `-mb-px inline-flex items-center gap-1.5 rounded-t-xl border border-b-0 border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-emerald-700 dark:border-stone-700 dark:bg-stone-900 dark:text-emerald-300`
        - Inactive tab: `inline-flex items-center gap-1.5 rounded-t-xl border border-transparent px-4 py-2.5 text-sm font-medium text-stone-600 hover:bg-stone-100/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/60 dark:hover:text-stone-200`
        - Show a small count badge inside each tab when count > 0 (e.g., `<span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">{count}</span>`).
    - Tab panel directly underneath (`<div role="tabpanel" id={\`staples-panel-${tab}\`} aria-labelledby={\`staples-tab-${tab}\`} className="space-y-4 rounded-b-xl rounded-tr-xl border border-t-0 border-stone-200 bg-white p-4 dark:border-stone-700 dark:bg-stone-900">`):
      - Houses the 1-line tab description, `Select all standard basics` / `Clear` actions (when on `always_on_hand`), categorized selectable item chips (`chipClass(...)`), and the custom staple add form!
  - Ensure tab labels wrap/truncate cleanly with zero horizontal overflow at `390px` mobile width.

### 2.4 `OnboardingLaunchScreen.tsx`
- **Remove** the 25-second timeout `useEffect` (`window.setTimeout(() => setCanContinue(true), 25_000)`).
- Keep `setCanContinue(true)` **ONLY** in the three genuine halt/error branches:
  1. `failed > 0` recipes during enrichment polling
  2. `reportPipelineError(error)` (unexpected API/network failure)
  3. `blockedSlots.length > 0` (existing week has allergy-blocked dinners requiring user choice)
- During normal active progress (`!canContinue && !allSet`), do **not** render `Continue to This Week now`; keep the calm status text (*"This usually takes less than a minute."*) so the launch screen runs cleanly to completion and navigates automatically to `/`!

### 2.5 Reusable Animated Progress Screen for `Plan My Week` / `Regenerate Week` (`WeeklyPlanSection.tsx`)
- Extract a clean shared visual component (e.g., `frontend/src/components/GenerationProgressCard.tsx`) or dedicated `WeekGenerationProgress` matching `OnboardingLaunchScreen.tsx`'s exact Warm Kitchen visual language (centered icon badge with `LoaderCircle` / `Check`, crisp numbered step cards with done/active/warning/failed icons, live `X of N ready` recipe checklist showing each meal title ticking green, and `motion-safe:` animation classes).
- In `frontend/src/components/WeeklyPlanSection.tsx`:
  - Track a local boolean `trackingGeneration` (default `false`):
    - Set `trackingGeneration = true` ONLY when the user triggers `Plan My Week` or `Regenerate Week` (`generate.mutate()`).
    - Do **NOT** trigger `trackingGeneration` on initial page mount or single-slot `reroll` (preserving existing inline pending-card behavior tested in `planner.test.tsx` and `harden2.test.tsx`!).
  - While `trackingGeneration` is `true` (and `generate.isPending` OR any planned dinner slot in the freshly generated `plan` still has `enrichment_status === 'pending'`):
    - Render the animated progress view in place of `PlanningSkeleton` and the dinner card grid, wrapped with `role="status"` and `aria-label="Planning this week"` (preserving E2E test selector `page.getByRole('status', { name: 'Planning this week' })` in `03-settings-toggles-appliances-and-schedule.spec.ts`!).
    - Show **2 clear live stages**:
      1. **Planning your weekly lineup** (`active` while `generate.isPending`, `done` once `/meal-plans/generate` returns) — *"Matching your household profile, favorites, local deals & web recipes…"*
      2. **Writing full recipes & matching dish photos** (`waiting` until stage 1 finishes, `active` while `pending > 0`, `done` once `pending === 0`) — live `ready of total ready` badge + actual meal titles ticking from amber spinner → green checkmark!
    - Poll `planQuery` gently (`1500ms` while `trackingGeneration` is active and `pending > 0`, existing `2500ms` otherwise).
  - Exit condition (set `trackingGeneration = false`):
    - Immediately when `generate.isError` (so the error banner renders cleanly), OR
    - Once `!generate.isPending` AND (`failed > 0` OR `pending === 0`) so the newly enriched dinner cards (with photos and full recipes!) reveal seamlessly right away with zero artificial delay that could flake tests!
  - Remove the now-unused `PlanningSkeleton` and `PLANNING_STAGES` timer.

---

## 3. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Frontend Vitest (`npm run test`)
- Update `frontend/src/tests/onboarding_and_staples.test.tsx`:
  1. Step 2 (`AllergiesStep`): asserts heading **`Allergies and Likes`** and distinct `Allergies` vs `Likes & Dislikes` sections inside each member card.
  2. Step 3 (`FavoriteMealsStep`): asserts label **`Recipe URLs`** (and zero `"to scrape"` text), verifies adding URLs via the input + `Add` appends rows to `Added recipe URLs`, removing a URL deletes it cleanly, invalid URLs show an inline error, and submitting sends all added URLs + manual favorites to `POST /api/v1/meals/bulk`.
  3. Step 4 (`StaplesStep`): verifies `role="tablist"` and `role="tabpanel"` render cleanly, tab selection counts update as chips are toggled, and switching tabs swaps panel contents cleanly.
  4. Launch Screen (`OnboardingLaunchScreen`): verifies **`Continue to This Week now` is NOT rendered** during normal active generation (even after advancing fake timers past 30s!), and **IS rendered** when a recipe fails enrichment, a fatal API error occurs, or an existing week has a `blocked_allergen` dinner.
  5. `WeeklyPlanSection` (`frontend/src/tests/planner.test.tsx`): verifies clicking `Plan My Week` / `Regenerate Week` renders the animated step-by-step progress view (`role="status"`, `aria-label="Planning this week"`) showing live meal titles while recipes are `pending`, transitions cleanly to the dinner cards once `pending === 0`, and leaves initial-load pending cards (`harden2.test.tsx` / `planner.test.tsx`) unaffected.

### Playwright E2E (`scripts/run_e2e.sh`)
- Update `frontend/e2e/01-onboarding-and-auth.spec.ts` for any updated heading/URL-list interactions and verify all **31/31** Playwright E2E tests pass cleanly (including Desktop + Mobile `390px` zero horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q` *(confirm zero regressions)*.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green).
