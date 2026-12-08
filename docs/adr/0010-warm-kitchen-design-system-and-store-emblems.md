# ADR-0010: Warm Kitchen Editorial Design System, Copyright-Safe Store Emblems & Kitchen/Admin Separation

- **Status:** Accepted
- **Date:** 2026-12-07

## Context
Following [ADR-0009](./0009-plan-first-ux-and-read-first-cards.md) ("Plan First, Configure Later"), a full audit of the Phase 1 MVP frontend (`frontend/src/`) identified four cross-cutting design and information-architecture gaps that must be standardized before executing the UX Refinement Sprint:

1. **Generic B2B Palette & Tight Canvas:** The initial cool `zinc-50`/`zinc-950` palette with a single `emerald-600` accent and narrow `max-w-4xl` layout made SupperGrid feel like a developer admin panel and cramped the 3-column weekly dinner grid.
2. **Grocery Store Visual Recognition vs. Trademark Safety:** Store tiles and badges were plain text pills across Onboarding, Settings, Deals, and Shopping. Using scraped or bundled third-party supermarket logos would introduce hotlinking fragility and trademark/copyright rework before public SaaS expansion (Phase 6).
3. **Duplicated, Inconsistent Category Labels:** The 8 canonical backend categories (`produce`, `meat`, `dairy`, `bakery`, `frozen`, `pantry`, `household`, `other`) were formatted differently across pages (`meat` in Deals/Staples vs. `Meat & Seafood` in Shopping vs. `Meat` in Meal Detail) with no shared visual icon language.
4. **Admin Chrome Competing on `/` & Onboarding Friction:** `DashboardPage` (`/`) displayed Household Members, Invite Link generation, and API readiness status directly alongside the weekly menu, while Onboarding bundled optional dislikes with the required allergy safety gate and ended on `/staples` rather than guiding the family directly into planning their first week.

## Decision
1. **Warm Kitchen Editorial Design System:**
   - Shift base neutral surfaces from cool `zinc` to warm `stone` (`stone-50` canvas with crisp `white` elevated cards in Light mode; `stone-950` canvas with `stone-900` elevated cards in Dark mode).
   - Keep **Emerald** (`emerald-600` / `emerald-500`) as SupperGrid's signature primary CTA and weekly deal-savings accent.
   - Introduce **Warm Amber / Terracotta** (`amber-*` / `orange-*`) strictly as culinary semantic accents for **Kid Fork** highlights, **Starred Deals**, and warmth—paired with calm **Stone/Sage** surfaces for **Pre-Prep** callouts.
   - Expand `<main>` from `max-w-4xl` to `max-w-6xl` so multi-column weekly dinner cards and visual flyer photo galleries breathe cleanly on desktop while staying single-column and thumb-friendly on mobile.
2. **Copyright-Safe Brand-Colored Store Emblems (`StoreEmblem`):**
   - Render locally authored inline SVG geometric emblems/monograms in recognizable brand-inspired palettes for all 8 regional presets (`hannaford`, `aldi`, `trader_joes`, `costco`, `market_basket`, `shaws`, `target`, `walmart`), plus a deterministic warm-palette initials fallback for custom stores.
   - Never rely on external logo URLs or third-party trademarked artwork; emblems remain crisp in both Light and Dark modes, work offline/PWA, and require zero replacement for future SaaS deployment.
3. **Single Canonical UI Category Taxonomy (`frontend/src/lib/categories.ts`):**
   - Centralize all 8 category slugs into one shared frontend module exporting canonical grocery-aisle order, Title Case display labels (`Produce`, `Meat & Seafood`, `Dairy & Eggs`, `Bakery`, `Frozen`, `Pantry`, `Household`, `Other`), `lucide-react` icons, and Light/Dark tint tokens—used consistently across Deals, Staples, Meals, and Shopping.
4. **Kitchen vs. Admin Separation & 5-Step Onboarding:**
   - Keep **`/` (`This Week`)** 100% focused on weekly meal planning, paired with a compact quick-link strip to Weekly Deals and Shopping List.
   - Relocate **Household Members**, **Invite Generator**, and **API Status** cleanly into **`/settings`**.
   - Structure Onboarding (`/onboarding`) as a crisp 5-step progressive wizard:
     1. `Stores & ZIP`
     2. `Allergies (Required)`
     3. `Preferences (Optional)`
     4. `Staples (Optional)` — grouped checklist with per-item store override + inline freeform add
     5. `Favorite Dinners (Optional)` — "Less Is More" quick-seed
     - Exiting or skipping onboarding **always** lands on **`/` (`This Week`)** ready to plan the household's first week.
5. **Instant 1-Click Reroll + Progressive Disclosure on Draft Dinner Cards:**
   - Default draft dinner cards expose only a **split Reroll button** (instant 1-click `'any'` reroll on the main button, plus a compact chevron menu for `Favorite` / `New Idea` / `On Sale`) and a collapsible **`Edit Night`** disclosure (Swap Meal, Dinner Type, Kid Fork / Pre-Prep notes).
   - Post-meal `<FeedbackBar />` renders **only** once a plan is `locked` (or `completed`), never while drafting.

## Consequences
- **Positive:** Establishes a warm, cohesive, appetizing kitchen identity across Light and Dark modes; eliminates trademark risk for store marks; removes ~80% of permanent control clutter on `/`; creates reusable UI primitives (`StoreEmblem`, `CategoryBadge`) that accelerate Phase 2–6 UI work.
- **Negative:** Existing Vitest tests that asserted Members/Invites/API health on `/`, permanent draft dropdowns on `/`, direct form inputs on `/meals/:mealId`, or the 3-step onboarding flow must be updated alongside their respective UX Refinement PRs (`UX-1`, `UX-2`, `UX-3`).
