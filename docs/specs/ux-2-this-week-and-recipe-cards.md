# Spec: UX-2 — Decluttered "This Week" Dinner Cards, Staged Planner Loading & Read-First Recipe Cards

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/ux-2-this-week-and-recipe-cards`  
> **Recommended Devin Model:** Higher *(core family UX centerpiece: progressive-disclosure dinner cards with split Reroll menu + Edit Night drawer + lock-gated feedback + staged shimmer generation skeleton, plus transforming `/meals/:mealId` into a Read-First Recipe Card with Edit mode toggle and Phase 1F `403` fallback integration)*  
> **Prerequisite:** `ux-1-design-system-shell-and-onboarding` merged to `main` (provides Warm Kitchen tokens, `StoreEmblem`, `CategoryBadge`, `.callout-kid`, `.callout-prep`, `.badge-deal`, `.skeleton-shimmer`)  
> **Reference Docs:** `AGENTS.md`, `docs/05-ux-refinement-design-brief.md`, `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/specs/phase-1f-mvp-functional-polish.md`

---

## 1. Objective

Transform SupperGrid's two highest-frequency kitchen workflows—**This Week (`/`)** and **Meals / Recipe Detail (`/meals`, `/meals/:mealId`)**—into calm, appetizing, read-first experiences:
1. **Decluttered "This Week" Dinner Cards (~80% Fewer Permanent Controls):** Replace the 21 permanent dropdowns + 49 buttons on draft weekly plans with calm visual dinner cards exposing ONLY an **instant 1-click Reroll split-button** (with compact mode popover for `Favorite` / `New Idea` / `On Sale`) and a collapsible **`Edit Night`** disclosure (Swap Meal, Dinner Type, Kid Fork / Pre-Prep notes).
2. **Lock-Gated Post-Meal Feedback:** Render `<FeedbackBar />` on dinner cards **only** when the plan is `locked` (or `completed`), never while drafting an unconfirmed week.
3. **Calm Handling of Non-Planned Nights:** Keep cooked dinners visually dominant in the primary grid while rendering `Skip / Unplanned` days in a compact, 1-click-editable strip underneath so empty days never bloat the menu.
4. **Staged Animated Planning Skeleton:** Replace the static disabled `"Planning…"` button during `POST /api/v1/meal-plans/generate` with animated shimmer dinner-card skeletons and cycling friendly 4-stage progress text.
5. **Read-First Recipe / Assembly Card (`/meals/:mealId`):** Default every meal detail page to a sleek, scannable kitchen recipe card (header, cook times, tags, prominent external recipe link button, Kid Fork & Pre-Prep callout cards, ingredients checklist with icons & optional scratch check-off while cooking, structured assembly/components list with store-bought shortcut badges, and Family Feedback), tucking full editing cleanly behind an explicit **`Edit Meal`** toggle.
6. **"Less Is More" Meals Intake Guidance (`/meals`):** Add clear 3-path intake guidance (Simple 2–3 words / Casual + family tweaks / Recipe URL) explaining why ~10 dinners supercharge planning, and polish Phase 1F's failed-enrichment & `403` fallback UX cleanly inside both `/meals` and `/meals/:mealId`.

### Explicit Non-Goals (Out of Scope for UX-2)
- **Zero backend changes:** Do NOT modify any files under `backend/` or alter OpenAPI schemas.
- Do **NOT** redesign `StaplesPage.tsx`, `DealsPage.tsx`, or `ShoppingPage.tsx` (those belong to `UX-3`).
- Do **NOT** re-introduce Members, Invites, or API Status onto `/`.

---

## 2. "This Week" Dinner Planner (`frontend/src/components/WeeklyPlanSection.tsx`)

### 2.1 Header & Adaptive Primary Action Hierarchy
Keep week navigation (`Prev Week` / `Week of MMM D` / `Next Week`) and Draft/Locked status pill crisp and scannable, and align primary CTA emphasis with the weekly journey:
- **No plan yet:**
  - Primary emerald button: **`Plan My Week`** (disabled with clear onboarding link if `!allergiesConfirmed`)
  - Secondary button: **`Customize this week`** (collapsible options panel for dinner count, deals switch, week notes, per-day slot types)
- **Draft plan (`plan.status === 'draft'`):**
  - Primary emerald button: **`Lock Plan`** (`<Lock />`)
  - Secondary buttons: **`Regenerate Draft`**, **`Customize this week`**, and subtle link **`View Shopping List`** (`/shopping?week_start=${displayedWeekStart}`)
- **Locked plan (`plan.status === 'locked'`):**
  - Primary emerald link button: **`Build Shopping List`** (`/shopping?week_start=${displayedWeekStart}`)
  - Secondary button: **`Unlock to Edit`**
  - Keep a crisp soft-emerald locked confirmation banner (`This week's plan is locked` + link to `Build Shopping List`).

### 2.2 Animated Staged Loading Experience (`generate.isPending`)
When `generate.isPending` is `true`, render a dedicated loading section **in place of** the empty state or previous grid:
- Friendly live-region header (`role="status"`, `aria-live="polite"`) with subtle spinning icon and cycling stage text advancing every `3200ms` (cleaned up on unmount/settle, resetting to stage 0 on each new run):
  1. `"Checking this week's store deals…"`
  2. `"Matching your family favorites…"`
  3. `"Discovering fresh weeknight ideas…"`
  4. `"Balancing cook times & kid forks…"`
- Small step indicator dots (4 dots highlighting the active/completed stages).
- Grid (`grid gap-4 md:grid-cols-2 lg:grid-cols-3`) of **5 animated dinner card skeletons** using `.skeleton-shimmer` bars matching the real dinner card proportions (day pill, title bar, badge row, callout strip).

### 2.3 Calm Visual `DinnerSlotCard` Design
Create a small helper (e.g., `frontend/src/lib/mealVisuals.ts`) mapping a meal's `tags.proteins` / `tags.cuisines` to a subtle `lucide-react` icon + warm soft tint (e.g., chicken/turkey → `Drumstick`, beef/pork/steak → `Beef`, fish/salmon/shrimp → `Fish`, vegetarian/tofu/beans → `Leaf`, fallback → `UtensilsCrossed`).

#### Planned Dinner Card (`slot.slot_type === 'planned_meal'`)
Every planned dinner card (`<article aria-label="${dayName} dinner">`) displays:
1. **Top Meta Row:**
   - Crisp **Day Badge**: e.g., bold `Monday` + muted `Jan 7` (from `slot.slot_date`).
   - Right-aligned **Cook Time Pill** (`<Clock className="size-3" /> 30 min`) when total minutes > 0.
2. **Meal Title & Origin Row:**
   - Small soft-tinted culinary icon badge (from `mealVisuals.ts`) beside prominent meal title `<Link to="/meals/${meal.id}">` (`text-base font-semibold text-stone-900 hover:text-emerald-700 dark:text-stone-100 dark:hover:text-emerald-400`).
   - Clean origin pill: **`Favorite`** (soft emerald) for `active` meals vs. **`New Idea`** (soft sky) for `candidate` meals.
3. **Deal Savings & Reasoning Strip** (rendered only when `reasoning_badge` or `matched_deals.length > 0`):
   - Deal pills using `.badge-deal` with `<Tag className="size-3" />` (e.g., `Chicken thighs $1.99/lb`) and a subtle pill for `slot.reasoning_badge`.
4. **Warm Kitchen Callouts** (rendered only when non-empty):
   - **Kid Fork** (`slot.custom_kid_notes ?? meal.kid_variation_notes`): `.callout-kid` compact strip with bold `Kid Fork:` prefix.
   - **Pre-Prep** (`slot.custom_pre_prep_notes ?? meal.pre_prep_notes`): `.callout-prep` compact strip with bold `Pre-Prep:` prefix.
5. **Draft Footer (`plan.status === 'draft'`) — ONLY 2 Visible Controls:**
   - **Split Reroll Button** (inline-flex attached pair):
     - Left button (`type="button"`, accessible name **`Reroll`**): triggers immediate 1-click `onReroll(slot, 'any')` with `<RefreshCw />` (spinning if this specific slot is currently rerolling!).
     - Right chevron button (`type="button"`, `aria-label="More reroll options for ${dayName}"`, `aria-haspopup="menu"`, `aria-expanded={menuOpen}`): toggles a compact floating menu (`role="menu"`) with 4 items (`role="menuitem"`):
       - `Any idea` (`mode: 'any'`)
       - `Family Favorite` (`mode: 'favorite'`)
       - `New Idea` (`mode: 'new'`)
       - `On Sale` (`mode: 'deal_focused'`)
       Clicking any item calls `onReroll(slot, mode)` and closes the menu. Pressing `Escape` or clicking outside closes the menu cleanly.
   - **`Edit Night` Disclosure Button** (`type="button"`, `aria-expanded={editOpen}`):
     - Hidden by default (`editOpen = false`)!
     - When toggled open, expands an inline drawer at the bottom of the card containing:
       - `Swap meal for ${dayName}` `<select>` (populated from active meals)
       - `Dinner type for ${dayName}` `<select>` (`Dinner`, `Leftovers`, `Eat Out`, `Skip`)
       - `Kid Fork note` textarea + `Pre-Prep note` textarea + **`Save Notes`** primary button (closes editor or shows subtle saved state on success).
6. **Lock-Gated Feedback Footer (`plan.status !== 'draft'`):**
   - Render `<FeedbackBar mealId={meal.id} slotId={slot.id} latestRating={slot.latest_feedback?.rating ?? null} onSaved={onFeedbackSaved} />` **ONLY** when `plan.status === 'locked'` or `plan.status === 'completed'`.
   - Do **NOT** render `<FeedbackBar />` while `plan.status === 'draft'`.

#### Non-Planned Slots (`leftovers`, `eat_out`, `skip`)
- **`leftovers` and `eat_out`:** Render in chronological order inside the main weekly grid as calm, lower-contrast dashed/tinted cards showing Day Badge, clear label (`Leftovers` / `Eat Out` in `<p>`), and—when `draft`—a single **`Edit Night`** button to change slot type or swap in a meal.
- **`skip` (Unplanned nights):**
  - Do **NOT** take up full heavy cards in the main dinner grid (when at least 1 non-skip night exists).
  - Render them cleanly underneath the main grid in a compact **"Unplanned nights"** strip (`grid gap-2 sm:grid-cols-2 lg:grid-cols-3` or wrapped compact rows), where each skipped day is a compact `<article aria-label="${dayName} dinner">` showing the day label, muted `Unplanned / Skip` text, and (when `draft`) an **`Edit Night`** button that expands inline to switch that day to `Dinner` / `Leftovers` / `Eat Out` or assign a meal!
  - *(Edge case: if ALL 7 slots are `skip`, render them directly so the plan still feels grounded and editable.)*

---

## 3. Read-First Recipe / Assembly Card (`frontend/src/pages/MealDetailPage.tsx`)

Transform `/meals/:mealId` from an always-open form into a **Read-First Recipe Card** with an explicit **`Edit Meal`** toggle (`const [isEditing, setIsEditing] = useState(false)`):

### 3.1 Top Navigation & Header Bar
- Back link: `<Link to="/meals">` (`← Back to Meals`).
- **Read-First Hero Card:**
  - Title (`<h1>`) with culinary icon badge (from `mealVisuals.ts`).
  - Meta pill row:
    - Total time pill (`30 min` — or `Prep 10m · Cook 20m` if both set)
    - Effort level pill (`Quick` / `Medium` / `Project`)
    - Status pill (subtle if `active`; prominent amber/sky/red if `candidate` / `archived` / `blocked`)
    - Source label pill (`Casual Meal` / `Recipe URL` / `AI Discovered` / `Meal Helper`)
  - **Primary Recipe Link:** Whenever `meal.source_url` is set, display a crisp emerald-accented external link button: **`Open Original Recipe`** (`<ExternalLink />`, `target="_blank" rel="noopener noreferrer"`).
  - **Action Controls (top-right):**
    - **`Edit Meal`** (`<Pencil />`, switches to edit mode, resets draft form from fresh `meal` data so unsaved edits don't linger).
    - **`Re-run AI Enrich`** (when `meal.raw_input || meal.source_url` and not currently pending).
  - **Tags Strip:** Clean Title Case pills for proteins, cuisines, and cooking methods.

### 3.2 Enrichment Status & Phase 1F `403` Resilience States
- **`enrichment_status === 'pending'`:** Soft amber status banner (`Enriching recipe details with AI…`) with subtle shimmer placeholders if ingredients/components are still empty.
- **`enrichment_status === 'failed'`:** Clean warm-red recovery card displaying `meal.enrichment_error` plus Phase 1F's zero-dead-end controls:
  - **`Paste Recipe Text`** toggle expanding an inline textarea + **`Enrich from Pasted Text`** button (`POST /api/v1/meals/{id}/enrich` with `{ pasted_text }`)
  - **`Enrich from Title`** button (`POST /api/v1/meals/{id}/enrich` with `{ title_only: true }`)
  - **`Retry URL`** button (`POST /api/v1/meals/{id}/enrich` with empty body)

### 3.3 Read-First Kitchen Body (`!isEditing`)
1. **Kid Fork & Pre-Prep Callout Row** (render only if either note exists; 2-column `sm:grid-cols-2` when both exist):
   - **Kid Fork Card (`.callout-kid`):** Heading `Kid Fork` + readable body text (`meal.kid_variation_notes`).
   - **Pre-Prep Ahead Card (`.callout-prep`):** Heading `Pre-Prep Ahead` + readable body text (`meal.pre_prep_notes`).
2. **2-Column Kitchen Layout (`grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]`):**
   - **Left Column — Ingredients Card:**
     - Heading: `Ingredients` + item count badge.
     - Clean scannable checklist where each ingredient row displays:
       - Optional local scratch checkbox (`checked` state kept only in component state so a parent cooking in the kitchen can check off ingredients on their phone without mutating the database!).
       - Formatted quantity + unit (e.g., `1 lb`) + `display_name`.
       - Compact `<CategoryBadge size="sm" />`, optional `Optional` / `Kid fork` pills, and `<StoreBadge size="sm" />` if `default_store_id` is assigned.
     - Empty state: muted `"No ingredients listed yet — click Edit Meal or Re-run AI Enrich."`
   - **Right Column — Assembly & Steps (`components`) Card:**
     - Heading: `Assembly & Steps` (or `How to Make It`).
     - Ordered cards for each `meal.components` entry displaying:
       - Step number badge (`1`, `2`, …) + component `name`.
       - Clean **Role pill** (`Main`, `Side`, `Kid Fork`, `Sauce & Topping`).
       - Distinct **Prep Style pill**:
         - `store_bought` → highlighted emerald/amber **`Store-Bought Shortcut`** badge (celebrates real-family shortcuts like *Frozen Spanish rice*!)
         - `semi_prepared` → **`Semi-Prepared`**
         - `from_scratch` → **`From Scratch`**
       - Readable `instructions` paragraph (`whitespace-pre-line`).
       - External link (`View component recipe ↗`) if `component.recipe_url` is set.
     - Fallback when `components.length === 0`: if `meal.raw_input` exists, display a clean **`Kitchen Notes`** block showing `meal.raw_input`; otherwise a concise empty note.
3. **Family Feedback Card (always visible in read view):**
   - Preserves existing `Family Feedback` heading, `Average rating: X.X / 5`, `<FeedbackBar />`, and feedback history list with warm stone styling.

### 3.4 Explicit Edit Mode (`isEditing === true`)
Clicking **`Edit Meal`** replaces the read-only recipe body with the structured edit form (keeping ALL existing editable fields & validation intact!):
- Header shows `Editing: {meal.title}` + **`Cancel`** button (returns to Read-First view discarding draft changes).
- Preserves Overview & Family Notes, Meal Components editor, Ingredients editor (upgrading category dropdown options to Title Case using `CATEGORY_ORDER` and `categoryLabel()`!), fraction/decimal validation (`parseQuantity` rejecting `1/8` with `"Quantity must have at most two decimal places"`), and **`Save Changes`** primary button.
- On successful save: invalidates meal queries, exits edit mode back to the Read-First Recipe Card (`setIsEditing(false)`), and displays a crisp emerald status banner (`Saved changes.`).
- **Delete Meal** with inline confirmation (`Delete` → `Confirm Delete` / `Cancel`) lives cleanly in a subtle danger footer inside Edit Mode (preventing accidental taps while cooking!).

---

## 4. "Less Is More" Meals Catalog Intake (`frontend/src/pages/MealsPage.tsx`)

1. **Clear Intake Card with 3-Path Guidance:**
   - Friendly header & subtitle: *"Build your family rotation — adding ~10 go-to dinners teaches SupperGrid what your family loves, and AI automatically fills in ingredients, timing, and kid tweaks."*
   - Quick Add form (`Meal description or recipe URL` input + **`Add Meal`** + **`Quick Seed Multiple`**).
   - **Compact 3-Path Examples Strip** right inside the Quick Add card (clean 3-column `sm:grid-cols-3` muted stone boxes; clicking an example populates the input if empty or acts as clear visual guidance):
     1. **Simple (2–3 words):** `Beef tacos` — *AI expands the full dinner*
     2. **With your tweaks:** `Beef tacos — plain beef for kids, frozen Spanish rice, broccoli`
     3. **Recipe URL:** `https://budgetbytes.com/...` — *Imports ingredients & link*
   - Note beneath: *"Short names work great — add more detail whenever you want an exact match to how your family cooks."*
2. **Polished Meal Catalog Cards:**
   - Warm editorial card layout showing culinary icon (`mealVisuals.ts`), title link, cook time pill, ingredient count, soft `.callout-kid` preview when `kid_variation_notes` is set, and Title Case tags.
   - Preserve and style Phase 1F's failed-enrichment features cleanly:
     - **`Retry All Failed`** button in the page header/filter bar whenever 1+ meals have `enrichment_status === 'failed'`.
     - Concise `enrichment_error` snippet on failed cards with quick recovery actions (**Retry**, **Enrich from Title**, and link/toggle for **Paste Recipe Text**).
3. **Polished `BulkSeedModal`:**
   - Update placeholder & helper text to echo the 3 paths cleanly and use warm stone modal backdrop/card tokens.

---

## 5. Required Tests (`frontend/src/tests/`)

1. **Update `planner.test.tsx`:**
   - Verify default draft dinner card hides `Swap meal`, `Dinner type`, `Kid Fork note`, and `FeedbackBar` until interacted with.
   - Verify clicking **`Reroll`** triggers immediate `POST .../reroll` with `{ mode: 'any' }`.
   - Verify opening **`More reroll options for Monday`** (`aria-haspopup="menu"`) and clicking **`On Sale`** triggers `POST .../reroll` with `{ mode: 'deal_focused' }`.
   - Verify clicking **`Edit Night`** reveals `Swap meal`, `Dinner type`, and Kid Fork / Pre-Prep notes, and preserves saving custom notes and switching Tuesday to `Leftovers`.
   - Verify **staged animated loading skeleton** renders friendly progress text (e.g., `"Checking this week's store deals…"`) while `POST /api/v1/meal-plans/generate` is in-flight.
   - Verify locking the plan hides `Reroll` and `Edit Night`, emphasizes `Build Shopping List`, and reveals `<FeedbackBar />`.
2. **Update `meals.test.tsx`:**
   - Verify `/meals` displays the 3-path intake examples and preserves Quick Add, Quick Seed Multiple, filtering, and Phase 1F's `Retry All Failed` + `403` paste/title fallbacks.
   - Verify `/meals/:mealId` defaults to the **Read-First Recipe Card** (displays title, cook time, Kid Fork callout, Ingredients list, Components list, `Open Original Recipe` when `source_url` is set, and does **NOT** render editable inputs like `Kid Variation Notes` initially).
   - Verify clicking **`Edit Meal`** enters edit mode, preserves updating Kid Variation Notes, adding/removing ingredients, fraction validation (`1/8` error), saving changes, and returning to the read-first view with `"Saved changes."`.
   - Keep the 404 not-found test green.
3. **Keep `shopping_and_feedback.test.tsx`, `auth.test.tsx`, `onboarding_and_staples.test.tsx`, `deals.test.tsx`, `theme.test.tsx`, `design_system.test.tsx` 100% green.** *(Note: `shopping_and_feedback.test.tsx` already tests feedback on a `locked` plan, which aligns cleanly with lock-gated feedback!)*

---

## 6. Acceptance Criteria

1. Draft dinner cards on `/` hide Swap Meal, Dinner Type, and Notes inside an on-demand **`Edit Night`** disclosure and hide `<FeedbackBar />` until the plan is locked.
2. Each draft dinner card exposes a 1-click **`Reroll`** split-button (`Any` on primary click; `Any idea / Family Favorite / New Idea / On Sale` via split chevron menu).
3. Skipped/unplanned nights render in a compact strip below cooked dinners (still editable via `Edit Night` when `draft`).
4. Generating a weekly plan renders animated `.skeleton-shimmer` cards and cycling 4-stage progress text (`aria-live="polite"`).
5. `/meals/:mealId` defaults to a Read-First Recipe Card (ingredients checklist, assembly/components with store-bought shortcut badges, Kid Fork & Pre-Prep callouts, external recipe button, Phase 1F `403` fallbacks, Family Feedback), with full editing cleanly behind **`Edit Meal`**.
6. `/meals` clearly teaches the 3-path "Less Is More" intake model and styles Phase 1F's failed-enrichment actions cleanly.
7. Zero backend files are modified; `npm run lint`, `npm run typecheck`, `npm run test`, and `npm run build` all pass with zero errors.

---

## 7. Ready-to-Paste Devin.ai Prompt

```markdown
Repository: babcoccl/grubgrid
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement the product increment defined in:
- Spec: `docs/specs/ux-2-this-week-and-recipe-cards.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux-2-this-week-and-recipe-cards.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0009-plan-first-ux-and-read-first-cards.md` and `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (ensure `ux-1-design-system-shell-and-onboarding` is merged first) and create a new feature branch named:
   `feat/ux-2-this-week-and-recipe-cards`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/ux-2-this-week-and-recipe-cards.md`. Do not modify backend files and do not redesign `StaplesPage.tsx`, `DealsPage.tsx`, or `ShoppingPage.tsx` (those belong to UX-3).
4. Preserve all Phase 1F functional features on `/meals` and `/meals/:mealId` (`Retry All Failed`, `enrichment_error`, `Paste Recipe Text`, and `Enrich from Title`).
5. Run every applicable frontend check listed in `AGENTS.md` (`npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`) and fix all failures.

## Mandatory Self-Review Before Opening PR
Before creating the Pull Request, inspect your complete diff (`git diff main...HEAD`) and explicitly verify:
- [ ] Every acceptance criterion in `docs/specs/ux-2-this-week-and-recipe-cards.md` is satisfied and tested.
- [ ] Zero files under `backend/` were changed.
- [ ] Draft weekly cards never show `FeedbackBar` or permanent Swap/Type/Notes inputs until `Edit Night` is clicked.
- [ ] Split Reroll menu supports keyboard `Escape` and outside-click dismissal with proper `aria-expanded` / `role="menu"` semantics.
- [ ] `/meals/:mealId` renders as a read-only recipe card by default and cleanly returns to read view after saving in Edit Mode.
- [ ] No secrets, leftover debug code, or dead code exist in the diff.

## Pull Request Output
1. Push branch `feat/ux-2-this-week-and-recipe-cards` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. In the PR description, include:
   - Summary of changes mapped to the spec's acceptance criteria
   - Commands run and pass/fail results for all frontend quality gates
   - Notes from your self-review (accessibility, keyboard dismissal, Light/Dark contrast, updated tests)
```
