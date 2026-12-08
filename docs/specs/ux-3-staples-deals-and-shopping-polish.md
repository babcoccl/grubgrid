# Spec: UX-3 — Staples Inline Editing & Grouping, Visual Deals Gallery & Shopping List Polish

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/ux-3-staples-deals-and-shopping-polish`  
> **Recommended Devin Model:** Lite *(focused frontend polish across `/staples`, `/deals`, and `/shopping` reusing shared `StoreEmblem` & `CategoryBadge` primitives from UX-1 and existing Phase 1F APIs)*  
> **Prerequisite:** `ux-1-design-system-shell-and-onboarding` merged to `main` (recommended after `ux-2` for cleanest sequential merge)  
> **Reference Docs:** `AGENTS.md`, `docs/05-ux-refinement-design-brief.md`, `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/specs/phase-1f-mvp-functional-polish.md`

---

## 1. Objective

Complete the **Warm Kitchen Editorial** UX Refinement Sprint across SupperGrid's three grocery-execution surfaces—**Staples (`/staples`)**, **Weekly Deals (`/deals`)**, and **Weekly Shopping List (`/shopping`)**:
1. **Fix `/staples` Inline Editing Bug & Add Actionable Grouping:** Eliminate the broken below-the-fold edit panel by expanding edit controls **inline inside the exact clicked staple card**, add a collapsible grouping toggle (**Purpose / Store / Category**), add 1-click inline store assignment per row, and frame clearly how active staples feed the weekly Shopping List.
2. **Transform `/deals` into a Visual Flyer Photo Gallery:** Showcase Phase 1F's Flipp `image_url` food photos inside an appetizing responsive card grid (with styled category-icon fallback tiles when no photo exists or on image error), store brand emblems, prominent emerald sale price pills, corner star toggles, and a collapsible `Add Deal` form so deals appear immediately above the fold.
3. **Polish `/shopping` Store Headers, Aisle Icons & Mobile Density:** Integrate `<StoreEmblem />` and `<CategoryIcon />` from UX-1, fix `?week_start=` query syncing via React Router `useSearchParams()`, tighten mobile item rows so in-store check-off never wraps awkwardly, and warmly style Phase 1F's Staples-Only empty state.
4. **100% Consistent Title Case Categories Everywhere:** Eliminate every remaining raw lowercase category string (`meat`, `dairy`, `produce`, etc.) across Staples, Deals, and Shopping using `frontend/src/lib/categories.ts`.

### Explicit Non-Goals (Out of Scope for UX-3)
- **Zero backend changes:** Do NOT modify any files under `backend/` or regenerate `openapi.json` / `schema.d.ts`.
- Do **NOT** modify `OnboardingPage.tsx`, `DashboardPage.tsx`, `WeeklyPlanSection.tsx`, `MealsPage.tsx`, or `MealDetailPage.tsx`.

---

## 2. Staples Page Redesign & Inline-Edit Bug Fix (`frontend/src/pages/StaplesPage.tsx`)

### 2.1 Clear Framing & Header
- Heading: `<h1>Staples</h1>`
- Subtitle: *"Active weekly and biweekly staples are automatically merged into your Shopping List each week."*
- Live summary pill in header: e.g., `{activeCount} active of {totalCount}`.

### 2.2 Critical Bug Fix: True Inline Card-Expand Editing
- **Remove** the bottom-of-page `{editing && <EditStapleModal ... />}` block completely!
- Track `editingId: string | null`. Clicking the edit pencil button (`aria-label="Edit ${staple.display_name}"`, `aria-expanded={editingId === staple.id}`) expands an inline edit form **directly inside that exact staple's `<li>` card** (separated by a crisp top border `border-t border-stone-200 pt-3 mt-3 dark:border-stone-800`).
- Inline edit form preserves all editable fields: `Name`, `Quantity`, `Unit`, `Group`, `Category` (using `CATEGORY_ORDER` and `categoryLabel()` for Title Case!), `Cadence`, `Store`, `Notes`, **`Cancel`** (closes inline form; pressing `Escape` also closes), and **`Save changes`**.
- Clicking edit on a second staple smoothly switches the expanded inline editor to that staple without jumping scroll position.

### 2.3 Actionable Collapsible Grouping (`Group by`)
Add a clean segmented toggle in the toolbar: **`Group by:`**
- **`Purpose`** *(default)* — groups into `School Lunch`, `Breakfast`, `Pantry Core`, `Household` (hiding empty groups when filters narrow the list).
- **`Store`** — groups by each household store (showing `<StoreEmblem size="sm" />` + store name, primary curbside first) + `Unassigned` at the bottom.
- **`Category`** — groups in `CATEGORY_ORDER` showing `<CategoryIcon />` + Title Case label (`Produce`, `Meat & Seafood`, `Dairy & Eggs`, etc.).

Each group renders as a **collapsible section** (expanded by default; track collapsed group keys in a `Set<string>`):
- Section header button (`aria-expanded`) shows group icon/emblem, group title, count badge (e.g., `6 items · 5 active`), and rotating `<ChevronDown />`.
- Preserve existing group filter tabs (`All`, `School Lunch`, `Breakfast`, `Pantry Core`, `Household`), store filter dropdown, search box, `Active only` checkbox, Quick Add bar (upgrading its category defaults/labels if exposed), and `Quick-Pick Starter Staples` drawer (styled cleanly with warm stone surfaces).

### 2.4 Compact Row with 1-Click Inline Store Assignment
Each staple `<li>` displays:
- Active switch (`role="switch"`, `aria-checked={staple.is_active}`, `aria-label="${staple.display_name} active"`)
- Staple name (strikethrough + muted when inactive) + quantity/unit hint
- Clean metadata pills: `<CategoryBadge size="sm" />`, purpose badge (when not grouped by Purpose), cadence label (`Weekly` / `Biweekly` / `As needed`)
- **1-Click Inline Store `<select>`** (`aria-label="Store for ${staple.display_name}"`) paired with `<StoreEmblem size="xs" />` when a store is assigned—changing the store fires `PATCH /api/v1/staples/{staple_id}` (`default_store_id` / `clear_default_store`) immediately with zero modal required!
- Edit pencil button (`aria-label="Edit ${staple.display_name}"`) and Delete trash button (`aria-label="Delete ${staple.display_name}"`).

---

## 3. Visual Deals Gallery (`frontend/src/pages/DealsPage.tsx`)

### 3.1 Decluttered Header & Collapsible Quick Add
- Header shows `Weekly Store Deals`, week badge (`Week of MMM D`), `Last refreshed` timestamp, and 3 crisp buttons:
  1. **`Refresh Flyers`** (primary emerald)
  2. **`Import Flyer Text`** (secondary — toggles `ImportTextModal`)
  3. **`Add Deal`** (secondary, `aria-expanded={quickAddOpen}` — toggles `QuickAddBar` open/closed; closed by default so deals appear immediately above the fold!)
- Inside `QuickAddBar`, format Category `<select>` options with `CATEGORY_ORDER` + `categoryLabel()` (`Produce`, `Meat & Seafood`, etc.).

### 3.2 Enhanced Store & Category Filter Strip
- Store filter chips render **`All Stores`** + each household store chip displaying `<StoreEmblem size="xs" />` + `store.name`.
- Category `<select>` (`aria-label="Filter by category"`) displays `All categories` + Title Case labels from `CATEGORY_ORDER` (`Produce`, `Meat & Seafood`, `Dairy & Eggs`, `Bakery`, `Frozen`, `Pantry`, `Household`, `Other`).
- Search input (`Search deals…`) and **`Starred Only`** toggle button remain right in the strip.

### 3.3 Flyer-Inspired Visual Deal Cards
Replace the flat `divide-y` `<ul>` list with a responsive visual gallery grid:
`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4`

Each deal card (`<article>` or `<li>` inside `<ul className="grid ...">`) features:
1. **Visual Media Header (`relative h-36 overflow-hidden rounded-t-2xl border-b border-stone-200/80 dark:border-stone-800`):**
   - **When `deal.image_url` is present and has not errored (`!imgError`):**
     - Render `<img src={deal.image_url} alt={deal.item_name} loading="lazy" onError={() => setImgError(true)} className="h-full w-full bg-white object-contain p-3" />` *(using `bg-white object-contain p-3` so Flipp product cutouts look clean in both Light and Dark modes without awkward cropping!)*.
   - **Fallback Tile (when `deal.image_url` is null/empty OR `onError` fires):**
     - Render a styled category-tinted fallback surface (`getCategoryMeta(deal.category).tileClass`) centered with a soft circular icon badge (`<CategoryIcon category={deal.category} className="size-8" />`) and subtle category caption—looking crisp and intentional even when a flyer lacks photos!
   - **Top-Left Overlay:** Compact `<StoreBadge slug={deal.store_slug} name={deal.store_name} size="sm" />` with subtle shadow (`shadow-xs`).
   - **Top-Right Overlay:** Circular **Star Toggle** button (`aria-pressed={deal.is_featured}`, `aria-label={deal.is_featured ? "Unstar ..." : "Star ..."}`) in crisp frosted white/dark circle (`bg-white/90 dark:bg-stone-900/90 shadow-xs`), amber filled star when featured.
2. **Card Body (`p-4 flex flex-1 flex-col`):**
   - **Prominent Sale Price Pill:** Bold emerald badge (`.badge-deal text-sm px-3 py-1`) displaying `deal.sale_price_text` (e.g., `$1.99/lb`, `2/$4.00`) right at the top of the card body for instant scanning!
   - **Item Title:** `font-semibold text-stone-900 dark:text-stone-100 line-clamp-2` + subtle `normalized_ingredient` hint if meaningfully different from `item_name`.
   - **Footer Row (`mt-auto pt-3 flex items-center justify-between gap-2`):**
     - Left: `<CategoryBadge category={deal.category} size="sm" />` + optional `thru M/D` muted text + source badge (`Flipp` / `AI Import` / `Manual`).
     - Right: Subtle delete icon button (`aria-label="Delete ${deal.item_name}"`).
3. **Empty / Loading States:**
   - Loading: 8 `.skeleton-shimmer` gallery card placeholders in the same responsive grid.
   - Empty: Clean centered empty card preserving `"No deals yet this week"` copy and quick action hints.

---

## 4. Shopping List Visual & Mobile Polish (`frontend/src/pages/ShoppingPage.tsx`)

1. **Fix URL Query Syncing (`useSearchParams`):**
   - Replace `new URLSearchParams(window.location.search).get('week_start')` with React Router's `useSearchParams()` so navigating from `/` (`Build Shopping List` link with `?week_start=YYYY-MM-DD`) always selects the linked week cleanly in both live browsing and `MemoryRouter` tests!
   - Updating the displayed week via `Prev` / `Next` updates `weekStart` smoothly.
2. **Use Canonical Category Taxonomy:**
   - Remove the local duplicated `CATEGORY_ORDER` / `CATEGORY_LABELS` constants and import them from `frontend/src/lib/categories.ts`.
   - Render each category aisle subheading with `<CategoryIcon category={entry.category} className="size-3.5" />` + Title Case label (`Produce`, `Meat & Seafood`, etc.).
3. **Store Group Headers with Emblems & Progress:**
   - Render `<StoreEmblem slug={group.slug} name={group.name} size="md" />` beside each store heading (`group.slug` sourced from the store's `chain_slug` / `item.store_slug`).
   - Show subtle `Primary curbside` pill when `group.isPrimary` is true.
   - Show crisp count summary (`{neededCount} needed` + thin emerald progress bar showing percentage checked off / handled in that store!).
   - Keep `Copy Store List` button per store.
4. **Thumb-Friendly Mobile Item Rows (`ItemRow`):**
   - Structure each `<li>` cleanly so mobile rows never tangle into messy 4-line wraps:
     - **Primary Row (top / left):** Large `size-6` check-off box (`role="checkbox"`), item `display_name` + quantity pill + emerald `.badge-deal` pill, and right-aligned external store search link (`Search {item} on {store}` with `<ExternalLink />`, prominently styled for Hannaford To Go handoff!).
     - **Secondary / Right Controls Row:** Provenance subtitle (`For: Tacos` / `Staple` / `Added`), **`Have it`** / **`Have it ✓`** toggle button, compact Store `<select>` (`aria-label="Store for ${item.display_name}"`), and Delete icon button—arranged inline on `md:` desktop and cleanly right-aligned on a single tidy sub-row on mobile!
5. **Warm Empty State & Phase 1F Staples-Only Integration:**
   - Keep Phase 1F's no-meal-plan notice and **`Build Staples-Only List`** (`allow_staples_only: true`) button cleanly styled inside a warm centered empty state card alongside the primary **`Plan This Week's Dinners`** (`/`) link.
   - Ensure `shoppingList.status` badge is Title Case (`Draft` / `Active` / `Completed`) instead of raw lowercase `draft`.

---

## 5. Required Tests (`frontend/src/tests/`)

1. **Update `onboarding_and_staples.test.tsx` (Staples suite):**
   - **Inline Card-Expand Test:** Click `Edit Milk` and verify the edit form (`Save changes` button & `Name` input) renders **inside the Milk `<li>` element** (using `within(milkRow)` — proving the below-the-fold bug is fixed!), update a field, save, and verify the inline editor closes.
   - **Grouping Toggle Test:** Switch `Group by` between `Purpose`, `Store`, and `Category`, verifying section headings update (including Title Case category heading `Dairy & Eggs`) and collapse/expand works.
   - **1-Click Inline Store Assignment Test:** Change `Store for Milk` inline and verify `PATCH /api/v1/staples/st1` sends the selected `default_store_id`.
   - Preserve existing quick-add, filter tabs, active switch, and Starter Pack tests.
2. **Update `deals.test.tsx`:**
   - Verify deal cards render a food photo `<img>` when `image_url` is set, and fall back to the styled category fallback tile (no broken `<img>`) when `image_url` is `null` or fires `error`.
   - Verify Title Case category labels (`Meat & Seafood`, `Produce`) appear on deal cards and in the category filter dropdown.
   - Verify clicking **`Add Deal`** expands the collapsible Quick Add form, submits a manual deal, and preserves starring, starred-only filtering, store filtering, deleting, Refresh Flyers, Import Flyer Text, and no-ZIP Settings prompt tests.
3. **Update `shopping_and_feedback.test.tsx`:**
   - Verify `<StoreEmblem />` renders on the `Hannaford` store group header and Title Case category heading (`Meat & Seafood`) renders on the aisle.
   - Verify navigating to `/shopping?week_start=2030-01-13` selects that week via `useSearchParams()`.
   - Preserve all existing Build List, Check off, Have it, Search link, Manual add, Hide Have at Home, Copy List, Phase 1F Staples-Only list, and Feedback tests.
4. **Keep all other test files (`auth.test.tsx`, `planner.test.tsx`, `meals.test.tsx`, `theme.test.tsx`, `design_system.test.tsx`) 100% green.**

---

## 6. Acceptance Criteria

1. Clicking edit on any staple in `/staples` expands the edit form **inline inside that staple's card** (never rendered below the page list).
2. `/staples` provides collapsible sections switchable between **Purpose**, **Store**, and **Category**, plus 1-click inline store assignment per row and clear framing of how active staples flow into `/shopping`.
3. `/deals` renders a responsive flyer-inspired visual card gallery showcasing Flipp food photos (with styled category-icon fallback tiles on missing/broken photos), `<StoreBadge />`, bold emerald sale price pills, corner star buttons, and a collapsible `Add Deal` bar.
4. `/shopping` displays `<StoreEmblem />` on store headers, `<CategoryIcon />` + Title Case labels on aisles, clean mobile row layout, `useSearchParams()` week syncing, and warm Staples-Only empty state styling.
5. Every category label across Staples, Deals, and Shopping uses Title Case from `frontend/src/lib/categories.ts` with zero raw lowercase duplicates.
6. Zero backend files are modified; `npm run lint`, `npm run typecheck`, `npm run test`, and `npm run build` all pass with zero errors.

---

## 7. Ready-to-Paste Devin.ai Prompt

```markdown
Repository: babcoccl/grubgrid
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement the product increment defined in:
- Spec: `docs/specs/ux-3-staples-deals-and-shopping-polish.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux-3-staples-deals-and-shopping-polish.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0009-plan-first-ux-and-read-first-cards.md` and `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (ensure `ux-1` and `ux-2` are merged first) and create a new feature branch named:
   `feat/ux-3-staples-deals-and-shopping-polish`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/ux-3-staples-deals-and-shopping-polish.md`. Do not modify backend files and do not edit Onboarding, This Week, or Meals pages.
4. Reuse `frontend/src/lib/categories.ts`, `CategoryBadge.tsx`, and `StoreEmblem.tsx` created in UX-1 (do not duplicate category maps or store badge logic).
5. Run every applicable frontend check listed in `AGENTS.md` (`npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`) and fix all failures.

## Mandatory Self-Review Before Opening PR
Before creating the Pull Request, inspect your complete diff (`git diff main...HEAD`) and explicitly verify:
- [ ] Every acceptance criterion in `docs/specs/ux-3-staples-deals-and-shopping-polish.md` is satisfied and tested.
- [ ] Zero files under `backend/` were changed.
- [ ] Staples inline edit form renders inside the exact clicked staple `<li>` card (verified in Vitest with `within()`).
- [ ] Deal card images handle missing/broken `image_url` cleanly with a styled category-icon fallback tile.
- [ ] Shopping page preserves Phase 1F's Staples-Only empty state and Hannaford search deep-links cleanly.
- [ ] No secrets, leftover debug code, or dead code exist in the diff.

## Pull Request Output
1. Push branch `feat/ux-3-staples-deals-and-shopping-polish` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. In the PR description, include:
   - Summary of changes mapped to the spec's acceptance criteria
   - Commands run and pass/fail results for all frontend quality gates
   - Notes from your self-review (mobile row ergonomics, image fallback behavior, Light/Dark contrast)
```
