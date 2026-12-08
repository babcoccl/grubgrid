# SupperGrid — UX Refinement Sprint Design Brief

> **Status:** Specs Authored — Ready for Sequential Devin Execution (`UX-1` → `UX-2` → `UX-3`)  
> **Reference ADRs:** `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`  
> **Prerequisite:** `docs/specs/phase-1f-mvp-functional-polish.md` (supplies flyer photos, `403` fallbacks, staples-only shopping lists, Hannaford URL fix, and preferred blogs)  
> **Last Updated:** 2026-12-07

---

## 1. Core UX Thesis: "Plan First, Configure Later"

Live testing of the Phase 1 MVP proved that SupperGrid's backend intelligence (local Qwen 27B enrichment, Southern Maine weekly flyers, 4-stage planner, merged shopping lists) works great—**but the UI currently feels like an admin configuration dashboard rather than an effortless, appetizing family kitchen app.**

### North-Star User Journey
> **"A new family finishes a quick, crystal-clear onboarding and can immediately generate their first weekly meal plan and shopping list. Every advanced configuration option stays cleanly available afterward to enhance future plans—never standing in the way of tonight's dinner."**

---

## 2. Specific Pain Points Captured from Live Family Testing

Every item below came directly from dogfooding `suppergrid.com` and MUST be addressed in the UX Refinement Sprint specifications:

### A. Onboarding Flow (`/onboarding`)
1. **Store Logos / Brand Emblems on Grocery Tiles:** Display recognizable, crisp visual marks on grocery store tiles (Hannaford, Aldi, Trader Joe's, Costco, Market Basket, Shaw's, Target, Walmart + clean custom fallback) across Onboarding, Settings, Deals, and Shopping—working sharply in both Light and Dark mode. *(Confirm preference with user: custom copyright-safe brand-colored emblems/monograms vs. actual store logos.)*
2. **Separate Allergies (Required) vs. Preferences (Optional) Steps:** Split Step 2 into two distinct wizard steps so the top stepper clearly shows:
   - `1. Stores & ZIP`
   - `2. Allergies (Required)`
   - `3. Preferences (Optional)`
   - `4. Staples (Optional)`
   - *(Optional Step 5 or immediate transition: Quick-Seed Dinners → Instant "Plan My Week"!)*
3. **Onboarding Staples List View + Per-Item Store + Freeform Add:** Replace the bubble selector + single global store dropdown with a clean grouped checklist/list view where each staple row has its own compact Store picker (pre-filled from a top "Default store" selector so you only override exceptions) PLUS an inline freeform add row.
4. **Immediate Forward Momentum After Onboarding:** Never drop a freshly onboarded user onto `/staples` with no guidance. Land cleanly on **This Week (`/`)** ready to generate a first week's meal plan & shopping list (with a crisp, dismissible Quick-Start banner guiding them to seed dinners/flyers if desired, and disappearing once they've planned a week).

### B. "This Week" Dinner Planner (`/`)
5. **Declutter the Weekly Menu (~80% Fewer Permanent Controls):** Today each draft dinner card exposes 3 permanent dropdowns + 6 buttons (21 dropdowns across 7 days!), competing with admin cards (API health, Members list, Invite card).
   - Move **Household Members**, **Invite Generator**, and **API Status** cleanly into **Settings** (or a subtle header/account drawer) so `/` is 100% focused on **This Week's Dinners** (with a crisp link to Weekly Deals & Shopping List!).
   - Redesign each dinner card as a **clean, appetizing visual card**: clear day badge, meal title, protein/cuisine icon, cook time pill, deal savings badge, soft callouts for **Kid Fork** and **Pre-Prep**, plus ONLY a **1-click Reroll** action and a subtle **"Edit / Swap"** disclosure that reveals Swap Meal / Dinner Type / Edit Notes *only* when clicked.
   - Show the **1-tap Feedback Rating strip** (`Loved / OK / Skip / Never Again`) only once the plan is **Locked** (not while drafting an unconfirmed week!).
6. **Staged Loading Experience While Generating a Plan:** Replace the static disabled button with animated shimmer dinner-card skeletons and friendly step progress (*"Checking this week's store deals… → Discovering fresh dinner ideas… → Balancing weeknights & kid forks…"*).

### C. Meal Cards & Meals Catalog (`/meals` and `/meals/:mealId`)
7. **Read-First Recipe Card (`/meals/:mealId`):** Opening a casual or AI-generated meal (e.g., *"Beef Tacos"* or *"Tikka Masala"*) must look like a **sleek, lightweight recipe/assembly card**—NOT a sprawling configuration form!
   - Default view: Appetizing header (title, total time, tags, external recipe link button if URL-backed), highlighted **Kid Fork** & **Pre-Prep** callout cards, clean bulleted **Ingredients** checklist, simple **Assembly / Components** list (noting store-bought shortcuts like *Frozen Spanish rice*), and **Family Feedback** history.
   - Editing (changing ingredients, components, URL, status, tags) lives cleanly behind a single **"Edit Meal"** toggle/drawer!
8. **Crystal-Clear "Less Is More" Meals Intake Guidance (`/meals`):**
   - Explain clearly *why* adding ~10 family dinners helps (teaches SupperGrid your family's rotation & lets AI fill in ingredients/kid tweaks automatically).
   - Display the **3-Path Examples** clearly (and note that simple 2-word names work great, while adding more detail yields a closer match to how your family cooks):
     1. **Simple (2–3 words):** `Beef tacos`
     2. **Casual + your tweaks:** `Beef tacos — plain beef for kids, frozen Spanish rice, broccoli`
     3. **Recipe URL:** `https://...`

### D. Staples, Deals & Visual Consistency (`/staples`, `/deals`, `/shopping`)
9. **Inline Card-Expand Editing on `/staples` (Bug Fix):** Clicking the edit pencil on a staple row MUST expand that exact card inline in place—never rendering the edit form below the page fold.
10. **Actionable, Grouped `/staples` View:** Replace the long flat dump with collapsible sections toggleable by **Purpose** (*School Lunch / Breakfast / Pantry Core / Household*), **Store**, or **Category**, with 1-click inline store assignment and clear framing of how active staples feed the Shopping List.
11. **Title Case Category Labels & Color-Coded Category Icons Everywhere:** Standardize `Produce`, `Meat & Seafood`, `Dairy & Eggs`, `Bakery`, `Frozen`, `Pantry`, `Household`, `Other` with consistent `lucide-react` icons across **Deals**, **Staples**, **Meals**, and **Shopping**.
12. **Visual Deals Gallery (`/deals`):** Showcase Flipp food photos cleanly in a flyer-inspired visual card grid (with styled category-icon fallback tiles when no photo exists) alongside store brand badges and prominent emerald sale price pills.

---

## 4. Approved UX Refinement Sprint Specifications

All 12 dogfooding pain points above are decomposed into 3 non-overlapping, PR-sized frontend specifications sequenced directly after `phase-1f-mvp-functional-polish`:

| Order | Spec | Model Tier | Focus |
|---|---|---|---|
| **1** | [`ux-1-design-system-shell-and-onboarding.md`](./specs/ux-1-design-system-shell-and-onboarding.md) | **Lite** | Warm Kitchen Editorial tokens (`stone`/`emerald`/`amber`), copyright-safe `StoreEmblem` & `CategoryBadge` primitives, `max-w-6xl` `AppShell` + mobile Deals link, Members/Invites/API status moved to Settings, and 5-step Onboarding landing on `/` |
| **2** | [`ux-2-this-week-and-recipe-cards.md`](./specs/ux-2-this-week-and-recipe-cards.md) | **Higher** | Decluttered "This Week" dinner cards (1-click split Reroll, collapsible `Edit Night`, lock-gated feedback, compact unplanned strip, staged shimmer loading), Read-First Recipe Card (`/meals/:mealId`), and 3-path Meals intake guidance |
| **3** | [`ux-3-staples-deals-and-shopping-polish.md`](./specs/ux-3-staples-deals-and-shopping-polish.md) | **Lite** | `/staples` inline card-expand editing bug fix + Purpose/Store/Category grouping + inline store picker, `/deals` visual flyer photo gallery, and `/shopping` store emblems, aisle icons & mobile row polish |
