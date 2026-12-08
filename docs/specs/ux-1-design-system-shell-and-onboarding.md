# Spec: UX-1 — Warm Kitchen Design System, Shared Primitives, App Shell, Settings Admin & 5-Step Onboarding

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/ux-1-design-system-shell-and-onboarding`  
> **Recommended Devin Model:** Lite *(pure frontend design tokens, reusable SVG/badge components, shell/settings layout reorganization, and 5-step onboarding wizard backed 100% by existing APIs)*  
> **Prerequisite:** `phase-1f-mvp-functional-polish` merged to `main`  
> **Reference Docs:** `AGENTS.md`, `docs/05-ux-refinement-design-brief.md`, `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

---

## 1. Objective

Establish SupperGrid's **Warm Kitchen Editorial** design foundation and streamline first-time family setup so users move smoothly from onboarding straight to **This Week (`/`)**:
1. **Warm Kitchen Editorial Design Tokens:** Shift base neutral surfaces in `frontend/src/index.css` from cool `zinc` to warm `stone` (Light & Dark modes), add reusable culinary callout and shimmer skeleton utilities, and update `frontend/index.html` theme colors.
2. **Shared Visual Primitives:** Introduce a canonical UI category taxonomy (`frontend/src/lib/categories.ts` + `CategoryBadge.tsx`) and copyright-safe, brand-colored custom SVG grocery store emblems (`frontend/src/components/StoreEmblem.tsx`).
3. **App Shell & Mobile Nav Polish:** Widen `<main>` to `max-w-6xl`, refine sidebar/header warm styling, display subtle household context in the sidebar, and make Weekly Deals clearly labeled and discoverable in the mobile header.
4. **Kitchen vs. Admin Separation (`/` vs. `/settings`):** Move **Household Members**, **Invite Generator**, and **API Status** cleanly out of `DashboardPage.tsx` (`/`) into `SettingsPage.tsx` (`/settings`), add store emblems to Settings store cards, and leave `/` clean and focused on **This Week's Dinners** + a compact Deals/Shopping strip + a dismissible Quick-Start banner for brand-new households.
5. **5-Step Progressive Onboarding (`/onboarding`):** Upgrade `OnboardingPage.tsx` into a crisp 5-step wizard (`1. Stores & ZIP` → `2. Allergies [Required]` → `3. Preferences [Optional]` → `4. Staples [Optional]` → `5. Favorite Dinners [Optional]`) featuring store emblems, a grouped staples checklist with per-item store overrides + inline freeform add, optional dinner quick-seeding, and an exit that **always** lands on `/` (`This Week`).

### Explicit Non-Goals (Out of Scope for UX-1)
- **Zero backend changes:** Do NOT modify any files under `backend/` or regenerate `openapi.json` / `schema.d.ts`. Every endpoint needed already exists (`PATCH /api/v1/households/current`, `POST /api/v1/households/stores/bulk`, `POST /api/v1/staples/bulk`, `POST /api/v1/meals/bulk`, `GET /api/v1/health/ready`, `GET/POST/DELETE /api/v1/households/invites`).
- Do **NOT** redesign `WeeklyPlanSection.tsx` dinner cards, `MealsPage.tsx`, or `MealDetailPage.tsx` here (that is `UX-2`).
- Do **NOT** redesign `StaplesPage.tsx`, `DealsPage.tsx`, or `ShoppingPage.tsx` here (that is `UX-3`).

---

## 2. Warm Kitchen Editorial Design Tokens (`frontend/src/index.css` & `frontend/index.html`)

### 2.1 `frontend/index.html`
Update the two `theme-color` meta tags to match warm stone surfaces:
- Light: `<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)" />`
- Dark: `<meta name="theme-color" content="#0c0a09" media="(prefers-color-scheme: dark)" />`

### 2.2 `frontend/src/index.css`
Preserve `@import 'tailwindcss';` and `@custom-variant dark (&:where(.dark, .dark *));`. Upgrade `@layer base` and `@layer components`:
- `body`: `@apply bg-stone-50 text-stone-900 antialiased dark:bg-stone-950 dark:text-stone-100;`
- `.card`: `@apply rounded-2xl border border-stone-200/90 bg-white p-5 shadow-xs dark:border-stone-800 dark:bg-stone-900;`
- `.input`: `@apply w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/25 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100 dark:placeholder:text-stone-500;`
- `.label`: `@apply mb-1 block text-sm font-medium text-stone-700 dark:text-stone-300;`
- `.btn`: keep focus/disabled accessibility intact (`focus-visible:ring-2 focus-visible:ring-emerald-600/40`).
- `.btn-primary`: `@apply bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-stone-950 dark:hover:bg-emerald-400;`
- `.btn-secondary`: `@apply border border-stone-300 bg-white text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800;`
- `.muted`: `@apply text-stone-500 dark:text-stone-400;`
- `.error-banner`: keep accessible red alert contrast in Light & Dark modes.
- **New reusable semantic classes in `@layer components`:**
  - `.callout-kid`: `@apply rounded-xl border border-amber-200/80 bg-amber-50/80 px-3 py-2 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200;`
  - `.callout-prep`: `@apply rounded-xl border border-stone-200 bg-stone-100/80 px-3 py-2 text-sm text-stone-800 dark:border-stone-700/80 dark:bg-stone-800/60 dark:text-stone-200;`
  - `.badge-deal`: `@apply inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300;`
  - `.skeleton-shimmer`: `@apply animate-pulse rounded-xl bg-stone-200/80 dark:bg-stone-800/80;`

Also ensure `AuthCard.tsx` (login/register) naturally inherits the warm `stone` canvas and `.card` surface without breaking existing auth tests.

---

## 3. Shared UI Primitives

### 3.1 Canonical Category Taxonomy (`frontend/src/lib/categories.ts` & `frontend/src/components/CategoryBadge.tsx`)
Create `frontend/src/lib/categories.ts` as the single frontend source of truth for the 8 backend `Category` enum values:

| Key (`Category`) | Display Label (Title Case) | Suggested `lucide-react` Icon | Light / Dark Badge Tint |
|---|---|---|---|
| `produce` | `Produce` | `Carrot` *(or `Leaf`)* | `bg-emerald-50 text-emerald-800 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60` |
| `meat` | `Meat & Seafood` | `Beef` | `bg-rose-50 text-rose-800 border-rose-200/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/60` |
| `dairy` | `Dairy & Eggs` | `Milk` | `bg-sky-50 text-sky-800 border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/60` |
| `bakery` | `Bakery` | `Wheat` | `bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60` |
| `frozen` | `Frozen` | `Snowflake` | `bg-cyan-50 text-cyan-800 border-cyan-200/80 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-900/60` |
| `pantry` | `Pantry` | `Package` | `bg-orange-50 text-orange-800 border-orange-200/80 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900/60` |
| `household` | `Household` | `Home` | `bg-violet-50 text-violet-800 border-violet-200/80 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900/60` |
| `other` | `Other` | `ShoppingBasket` | `bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700` |

*(Verify exact `lucide-react` v1.88.0 icon exports via `npm run typecheck`; substitute closest culinary icon if any name differs.)*

Exports required:
- `CATEGORY_ORDER`: `readonly ['produce', 'meat', 'dairy', 'bakery', 'frozen', 'pantry', 'household', 'other']`
- `CATEGORY_META`: typed record mapping each key to `{ label, Icon, badgeClass, tileClass }` (where `tileClass` provides soft tinted fallback card backgrounds for Deals photo fallbacks in UX-3)
- `categoryLabel(category: string): string` (returns Title Case label, falling back cleanly to Title Cased input or `'Other'`)
- `getCategoryMeta(category: string)` (safe lookup defaulting to `other`)

Create `frontend/src/components/CategoryBadge.tsx`:
- `<CategoryIcon category={string} className?: string />` (renders icon with `aria-hidden="true"`)
- `<CategoryBadge category={string} size?: 'sm' | 'md' />` (pill with `<CategoryIcon />` + Title Case label using `badgeClass`)

### 3.2 Copyright-Safe Brand-Colored Store Emblems (`frontend/src/components/StoreEmblem.tsx`)
Create `frontend/src/components/StoreEmblem.tsx` rendering **100% locally authored inline SVGs** (never `<img src="https://...">`, zero trademarked logo files) with crisp contrast in both Light and Dark modes:
- Props: `slug?: string | null`, `name: string`, `size?: 'xs' | 'sm' | 'md' | 'lg'` (e.g., `xs: size-5`, `sm: size-6`, `md: size-9`, `lg: size-11`), `className?: string`.
- All `<svg>` emblems include `aria-hidden="true"` and `data-store-emblem={normalizedSlug}` for deterministic testing.
- **8 Regional Preset Emblems** (distinct geometric silhouettes + brand-inspired palettes):
  1. `hannaford`: Deep red (`#B91C1C`) rounded square with subtle bottom-right leaf green (`#15803D`) accent corner and crisp white `H` monogram.
  2. `aldi`: Royal blue (`#1D4ED8`) rounded square framed by a warm amber/orange (`#F59E0B` / `#EA580C`) inner accent border and bold white `A`.
  3. `trader_joes`: Warm burgundy (`#991B1B`) stamp-style rounded badge with dashed/framed inner border and bold cream `TJ` monogram.
  4. `costco`: Crisp red (`#DC2626`) top bar + deep navy (`#1E3A8A`) bottom accent stripe with bold white `C` monogram.
  5. `market_basket`: Classic navy (`#1E3A8A`) badge with bold red (`#DC2626`) diagonal/top stripe and crisp white `MB` monogram.
  6. `shaws`: Vibrant red (`#DC2626`) rounded badge with warm gold accent arc and crisp white `S` monogram.
  7. `target`: Bold red (`#DC2626`) badge featuring clean white concentric geometric rings (abstract ring emblem).
  8. `walmart`: Bright blue (`#2563EB`) rounded badge with a golden-yellow (`#FACC15`) 6-ray geometric spark + crisp accent dot.
- **Custom Store Fallback (`custom` or unknown slug):**
  - Extract 1–2 uppercase initials from `name` (e.g. `"Whole Foods"` → `"WF"`, `"Local Co-op"` → `"LC"`, `"BJs"` → `"BJ"`).
  - Deterministically select a rich, accessible background palette from a 6-color warm array (`#047857`, `#0F766E`, `#B45309`, `#4338CA`, `#BE123C`, `#57534E`) by hashing `name.toLowerCase()`.
- Also export `<StoreBadge slug?: string | null name: string size?: 'sm' | 'md' className?: string />` displaying `<StoreEmblem size="xs" />` + store name inside a warm stone pill (`border-stone-200 bg-stone-50 dark:border-stone-700 dark:bg-stone-800/80`).

---

## 4. AppShell & Navigation Polish (`frontend/src/components/AppShell.tsx`)

1. **Wider Editorial Canvas:** Update `<main>` from `max-w-4xl` to `max-w-6xl` (`mx-auto w-full max-w-6xl flex-1 p-4 pb-24 md:p-8`).
2. **Warm Stone Chrome:** Update sidebar, sticky mobile header, and mobile bottom nav borders/surfaces from `zinc-*` to `stone-*`.
3. **Subtle Household Grounding:** Beneath the `SupperGrid` brand lockup in the desktop sidebar, show `session?.household.name` in subtle `text-xs text-stone-500 dark:text-stone-400 truncate` when available.
4. **Clear Mobile Access to Deals:** In the sticky mobile header, upgrade the bare `<Tag />` icon link to a crisp labeled pill link: `<Tag className="size-3.5" /> Deals` (preserving accessible name `"Deals"`, clearly recognizable to mobile users while keeping the 5-tab bottom nav uncluttered).

---

## 5. Kitchen vs. Admin IA Cleanup (`DashboardPage.tsx` & `SettingsPage.tsx`)

### 5.1 Streamlined `DashboardPage.tsx` (`/`)
Remove `HealthBadge`, `Household Members`, and `InviteCard` completely from `DashboardPage.tsx`. Keep `/` laser-focused on **This Week**:
1. **Clean Warm Header:**
   - Primary heading: `<h1>` with `This Week` (or `{household.name} — This Week`; keep the household name visible in the header subtitle/heading so users feel grounded, e.g., `<h1>This Week</h1>` + subtitle `{household.name}` or `Welcome, {user.display_name} · {household.name}`).
   - Compact right-side quick-link strip:
     - Link to `/deals`: `<Tag /> Weekly Deals` + emerald count pill if `deals.data.deals.length > 0` (preserve `GET /api/v1/deals` query with `retry: false` so offline/mocked tests that omit `/deals` degrade gracefully without errors).
     - Link to `/shopping`: `<ShoppingCart /> Shopping List`.
2. **Required Setup Gate (when `household.allergies_confirmed_at === null`):**
   - Warm emerald-tinted card: `Finish setting up {household.name}` with concise copy (*"Confirm allergies, pick your stores, and start planning dinners in 2 minutes."*) and primary **`Finish setup`** link to `/onboarding`.
3. **Dismissible Quick-Start Banner (when `household.allergies_confirmed_at !== null` AND current week has no plan yet):**
   - Check current plan query (`['meal-plan', 'current', 'household-current']` — reuses the exact same TanStack Query cache key as `WeeklyPlanSection` so zero extra network call is made!).
   - Display only when `planQuery.data && planQuery.data.plan === null` and localStorage key `suppergrid-quickstart-dismissed` is not `'1'`.
   - Warm, concise, non-intrusive card with dismiss (`×`, `aria-label="Dismiss quick start"`) button:
     - Headline: `Ready to plan your first week`
     - Copy: `Click Plan My Week below to generate tonight's menu and shopping list. You can also add more family favorites or refresh local store flyers anytime.`
     - Subtle quick links: `Add Favorite Meals` (`/meals`) and `Browse Store Deals` (`/deals`).
   - Automatically disappears as soon as a meal plan exists!
4. **Hero Content:** `<WeeklyPlanSection />` (no `WeeklyDealsCard` block below, no Members card, no Invite card, no API health badge).

### 5.2 Consolidated Admin Sections in `SettingsPage.tsx` (`/settings`)
Keep all existing Settings cards (`HouseholdCard`, `AllergiesCard`, Phase 1F's `Favorite Food Blogs` card, `StoresCard`) and add/upgrade:
1. **Store Emblems in `StoresCard`:**
   - Render `<StoreEmblem slug={store.chain_slug} name={store.name} size="sm" />` on every configured `StoreRow`.
   - Render `<StoreEmblem slug={preset.chain_slug} name={preset.name} size="xs" />` on every quick-add regional preset button.
2. **Relocated `Household Members & Invites` Section (in `SettingsPage.tsx`):**
   - `Household Members` card showing every member from `session.members` (`display_name`, `email`, role pill).
   - When `session.role === 'owner'`, render the `Invite Household Member` card (`GET/POST/DELETE /api/v1/households/invites`, one-time link copy + revoke, identical security/revocation behavior to Phase 0; **must NOT** render or query `/api/v1/households/invites` when `role !== 'owner'`).
3. **Relocated `System Status` Card (bottom of `SettingsPage.tsx`):**
   - Renders the `HealthBadge` polling `GET /api/v1/health/ready` (`Checking API…` / `API online` / `API unavailable`) cleanly inside a compact `"System Status"` card so technical health never clutters the family kitchen screen on `/`.

---

## 6. 5-Step Progressive Onboarding Wizard (`frontend/src/pages/OnboardingPage.tsx`)

Preserve Phase 1F's error banner + Retry button when `presets`, `stores`, or `starterPack` fail to load. Replace the 3-step stepper with a clean **5-step wizard** (`max-w-3xl mx-auto`):

### Stepper Bar
5 clearly numbered steps with checkmarks on completed steps and compact labels on `sm:`+ (`step` 1–5):
1. `Stores & ZIP`
2. `Allergies`
3. `Preferences`
4. `Staples`
5. `Dinners`

Display a subtle pill in each step's heading showing **`Required`** (Step 2) or **`Optional`** (Steps 3, 4, 5).

### Step 1: Stores & ZIP
- Heading: `Where do you shop?`
- ZIP code input (`id="zip"`, `label="ZIP code"`, placeholder `04101`).
- **Store Tile Grid (`grid-cols-2 sm:grid-cols-4 gap-2.5`):**
  - Render each preset from `store-presets` as an interactive selectable tile button (`aria-pressed={selectedPresets.has(preset.chain_slug)}`) displaying `<StoreEmblem slug={preset.chain_slug} name={preset.name} size="md" />`, `preset.name`, optional truncated `preset.note`, and a crisp emerald selected check indicator.
  - Render added custom stores as removable chips/tiles with `<StoreEmblem name={name} size="sm" />`.
- Inline `Add a custom store…` input + `Add` button.
- Action: **`Next: Allergies`** (saves `zip_code` via `PATCH /api/v1/households/current` and selected stores via `POST /api/v1/households/stores/bulk`, refreshes session & stores, advances to Step 2).

### Step 2: Allergies (`Required`)
- Heading: `Any food allergies in your household?` + `Required` badge.
- Dedicated solely to allergy safety—**no dislikes mixed into Step 2**.
- Prominent primary quick-path button: **`No known allergies`** (submits `PATCH /api/v1/households/current` with `{ allergies: [], confirm_allergies: true }`, refreshes session, advances cleanly to Step 3).
- Divider: `or select specific allergies`.
- FDA Top 9 selectable chips (display Title Case visually, e.g., `Peanuts`, `Tree Nuts`, `Milk`, `Eggs`, `Wheat`, `Soy`, `Fish`, `Shellfish`, `Sesame`, while submitting normalized lowercase strings matching existing backend schema!).
- Custom allergen input + `Add` button (and fold pending untabbed text on submit just like today).
- Footer: **`Back`** (Step 1) and **`Confirm Allergies & Continue`** (`{ allergies: finalAllergies, confirm_allergies: true }` → Step 3).

### Step 3: Food Preferences (`Optional`)
- Heading: `Food preferences & weekly rhythm` + `Optional` badge.
- Subtitle: `Helps SupperGrid tailor dinner suggestions. You can skip this or change it anytime in Settings.`
- **Dislikes:** Tag chips + `Add a dislike` form (`e.g. "onions", "mushrooms"`).
- **Default Dinners per Week:** Segmented quick-pick buttons `3`, `4`, `5`, `6`, `7` (pre-selected to `session.household.default_dinners_per_week ?? 5`).
- **Dietary / Kitchen Notes (optional):** Short textarea (`aria-label="Dietary notes"`, placeholder `e.g. 3 kids under 10, quick 30-min weeknights`).
- Footer: **`Back`** (Step 2), **`Skip`** (advances to Step 4 with zero PATCH required), and **`Save & Continue`** (submits `PATCH /api/v1/households/current` with `{ dislikes, dietary_notes, default_dinners_per_week }`, refreshes session, advances to Step 4).

### Step 4: Family Staples (`Optional`)
- Heading: `Quick-pick family staples` + `Optional` badge.
- Subtitle: `Pick regulars you buy every week or two so they flow right onto your Shopping List.`
- **Top "Default store" selector (`id="default-staple-store"`, label `Default store for selected staples`):**
  - Defaults automatically to the household's primary curbside store (`stores.find(s => s.is_primary_curbside)?.id`) or `stores[0]?.id` or `""` once `stores.data` loads.
  - Changing the default store updates all checked items whose store was **not manually overridden** by the user, while preserving per-item overrides!
- **Grouped Checklist / List View (replaces pill bubbles):**
  - Render collapsible/titled sections for `School Lunch`, `Breakfast`, `Pantry Core`, and `Household`.
  - Each row shows:
    - Checkbox / toggle (`role="checkbox"` or `<input type="checkbox">` with item name as accessible label) + item name + default qty/unit muted hint (e.g., `1 gallon`) + subtle `<CategoryBadge size="sm" />`.
    - When checked (or always compact on the right), an inline compact **Per-Item Store `<select>`** (`aria-label="Store for {item.display_name}"`) pre-filled with the default store and independently overridable per staple!
- **Inline Freeform Add Row:**
  - Compact form directly below or at the top of the checklist: `Staple name` (`aria-label="Add custom staple"`), `Group` `<select>`, `Store` `<select>` (defaults to Default Store), and `Add` button.
  - Added freeform staples appear checked in their respective group list with removable `×` button and their own per-item Store selector, and are submitted together with checked starter-pack items in `POST /api/v1/staples/bulk`!
- Footer: **`Back`** (Step 3), **`Skip`** (advances to Step 5 without submitting staples), and **`Save Staples & Continue`** (submits checked + custom items with each item's resolved `default_store_id` to `POST /api/v1/staples/bulk`, invalidates `['staples']`, advances to Step 5).

### Step 5: Favorite Dinners (`Optional`)
- Heading: `Add a few favorite dinners` + `Optional` badge.
- Friendly **"Less Is More"** guidance: *"Even 2-word names like `Beef tacos` work great — SupperGrid automatically expands ingredients, cook times, and kid-friendly tweaks in the background. You can also add details or paste recipe URLs, one per line."*
- **Clickable Inspiration Chips** (6 quick-add buttons): `Beef tacos`, `Spaghetti & meatballs`, `Sheet-pan chicken & broccoli`, `Cheeseburgers`, `Chicken stir-fry`, `Baked salmon` — clicking one appends it as a new line in the textarea (if not already present) and marks it subtle-selected.
- Multi-line `<textarea>` (`aria-label="Favorite dinners"`, placeholder showing the 3 paths: `Beef tacos\nTacos — plain beef for kids, frozen Spanish rice\nhttps://budgetbytes.com/...`).
- Footer:
  - **`Back`** (Step 4)
  - **`Skip & Plan My Week`** → navigates directly to **`/`**!
  - **`Add Dinners & Plan My Week`** (disabled when textarea is empty or pending) → splits non-empty lines (up to 30), calls `POST /api/v1/meals/bulk` with `{ entries, auto_enrich: true }`, invalidates `['meals']`, and navigates directly to **`/`**!
- **Critical Invariant:** Onboarding **NEVER** navigates to `/staples`. Every completion/skip path exits cleanly onto `/` (`This Week`).

---

## 7. Required Tests (`frontend/src/tests/`)

1. **New `design_system.test.tsx`:**
   - `StoreEmblem` renders inline `<svg>` (never `<img>`) for all 8 known chain slugs (`hannaford`, `aldi`, `trader_joes`, `costco`, `market_basket`, `shaws`, `target`, `walmart`) plus a deterministic initials fallback for custom store names (e.g., `"Whole Foods"` → `"WF"`).
   - `CategoryBadge` / `categoryLabel` renders Title Case labels (`Produce`, `Meat & Seafood`, `Dairy & Eggs`, `Bakery`, `Frozen`, `Pantry`, `Household`, `Other`) for all 8 canonical keys.
2. **Update `auth.test.tsx`:**
   - After login/register, `/` (`DashboardPage`) displays `This Week` and household context without `Household Members`, `Invite Household Member`, or `API online` / `API unavailable`.
   - Navigating to `/settings` renders `Household Members`, `API online` / `API unavailable` (`GET /api/v1/health/ready`), and owner-only `Invite Household Member` (generate, copy, revoke); verify `member` role still hides `Invite Household Member` and makes zero requests to `/api/v1/households/invites`.
3. **Update `onboarding_and_staples.test.tsx`:**
   - Walk through the complete **5-step onboarding wizard**:
     - Step 1: Enter ZIP, toggle store tile (`Aldi`), advance to Step 2.
     - Step 2: Click `No known allergies`, advance to Step 3 (Preferences).
     - Step 3: Add a dislike (or skip) and advance to Step 4 (Staples).
     - Step 4: Check `Milk`, override its per-item store to a specific store, add a freeform custom staple (e.g. `"Bananas"`), click `Save Staples & Continue`, verify `POST /api/v1/staples/bulk` receives BOTH items with their respective `default_store_id` values and advances to Step 5.
     - Step 5: Click an inspiration chip or type dinners, click `Add Dinners & Plan My Week`, verify `POST /api/v1/meals/bulk` is called with `auto_enrich: true` and the app lands on **`/` (`This Week`)** (not `/staples`).
   - Verify onboarding preserves Phase 1F error banner + Retry when `store-presets` fails.
   - Verify dismissible Quick-Start banner on `/` appears when allergies are confirmed and no plan exists, and hides cleanly when dismissed.
4. **Keep `planner.test.tsx`, `meals.test.tsx`, `deals.test.tsx`, `shopping_and_feedback.test.tsx`, `theme.test.tsx` 100% green** (update any `GET /api/v1/deals` or dashboard heading assertion in existing tests if affected by moving admin cards off `/`).

---

## 8. Acceptance Criteria

1. `frontend/src/index.css` and `frontend/index.html` implement the **Warm Kitchen Editorial** palette (`stone` neutrals, `emerald` primary/deals, warm `amber` Kid Fork & `stone` Pre-Prep callouts) cleanly in Light and Dark modes.
2. `frontend/src/lib/categories.ts`, `CategoryBadge.tsx`, and `StoreEmblem.tsx` exist with copyright-safe inline SVG emblems for all 8 store presets + custom fallback and Title Case labels/icons for all 8 categories.
3. `AppShell.tsx` widens `<main>` to `max-w-6xl`, shows subtle household context, and provides a clearly labeled mobile `Deals` link.
4. `Household Members`, `Invite Generator` (owner-only), and `API Status` live cleanly inside `/settings`; `/` (`This Week`) contains zero admin cards and displays a dismissible Quick-Start banner when confirmed with no plan yet.
5. `OnboardingPage.tsx` implements the 5-step wizard (`Stores & ZIP` → `Allergies [Required]` → `Preferences [Optional]` → `Staples [Optional]` with per-item store overrides & inline freeform add → `Favorite Dinners [Optional]`) and **always** lands on `/` (`This Week`).
6. Zero backend files are modified; `npm run lint`, `npm run typecheck`, `npm run test`, and `npm run build` all pass with zero errors.

---

## 9. Ready-to-Paste Devin.ai Prompt

```markdown
Repository: babcoccl/grubgrid
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement the product increment defined in:
- Spec: `docs/specs/ux-1-design-system-shell-and-onboarding.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/ux-1-design-system-shell-and-onboarding.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0009-plan-first-ux-and-read-first-cards.md` and `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (ensure `phase-1f-mvp-functional-polish` is merged first) and create a new feature branch named:
   `feat/ux-1-design-system-shell-and-onboarding`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/ux-1-design-system-shell-and-onboarding.md`. Do not modify backend files and do not redesign `WeeklyPlanSection.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`, `StaplesPage.tsx`, `DealsPage.tsx`, or `ShoppingPage.tsx` (those belong to UX-2 and UX-3).
4. Keep all Store Emblems 100% inline SVG (zero external image URLs or trademarked assets) and verify sharp Light & Dark contrast.
5. Run every applicable frontend check listed in `AGENTS.md` (`npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`) and fix all failures.

## Mandatory Self-Review Before Opening PR
Before creating the Pull Request, inspect your complete diff (`git diff main...HEAD`) and explicitly verify:
- [ ] Every acceptance criterion in `docs/specs/ux-1-design-system-shell-and-onboarding.md` is satisfied and tested.
- [ ] Zero files under `backend/` were changed.
- [ ] Onboarding always lands on `/` (`This Week`) and never dumps users onto `/staples`.
- [ ] `Invite Household Member` remains strictly owner-only on `/settings` and makes zero invite API calls for `member` role.
- [ ] No secrets, hardcoded URLs, or dead code exist in the diff.

## Pull Request Output
1. Push branch `feat/ux-1-design-system-shell-and-onboarding` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. In the PR description, include:
   - Summary of changes mapped to the spec's acceptance criteria
   - Commands run and pass/fail results for all frontend quality gates
   - Notes from your self-review (Light/Dark contrast, mobile width behavior, test updates)
```
