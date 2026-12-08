# Spec: Phase 2C — Taste Profile & Weekly Deal Insights Dashboard

> **Spec ID:** `PHASE-2C`  
> **Status:** Ready for Devin.ai *(run after `PHASE-2B` merges)*  
> **Target Branch:** `feat/phase-2c-taste-profile-and-insights`  
> **Recommended Devin Model:** Lite *(clean tenant-scoped SQL aggregations + Warm Kitchen visual summary cards; zero DB migrations)*  
> **Prerequisites:** `PHASE-2B` merged  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/03-phased-roadmap.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

---

## 1. Objective

Give families a crisp, motivating **Taste Profile & Deal Insights** view (`/insights`) powered by their real meal history, feedback ratings, and weekly store sales—helping break out of the "same five dinners" rut and highlighting forgotten favorites:
1. **Tenant-Scoped Insights API (`GET /api/v1/insights/summary`):** Compute overview metrics, top family hits, **overdue favorites** (loved/frequent meals not planned in 21+ days!), weekly store deal utilization across recent plans & shopping lists, and protein/cuisine/source breakdowns—with **zero new database migrations**.
2. **1-Click "Bring Back This Week":** Allow parents to drop any overdue favorite directly into an open day of this week's draft meal plan (reusing existing `PATCH /api/v1/meal-plans/{plan_id}/slots/{slot_id}`).
3. **Warm Kitchen Editorial Insights Page (`/insights`):** Sleek, calm, zero-chart-library-bloat cards using existing `StoreEmblem` badges, Tailwind horizontal bars, and clear empty states for newer households.

### Explicit Non-Goals (Out of Scope for Phase 2C)
- Do **NOT** add new database tables or Alembic migrations (all metrics compute cleanly from existing `meals`, `meal_plans`, `meal_plan_slots`, `meal_feedback`, `store_deals`, `household_stores`, and `shopping_list_items`).
- Do **NOT** install heavy charting libraries (Chart.js, Recharts, D3)—use crisp, accessible Tailwind progress/bar visuals.
- Do **NOT** alter the 5-tab mobile bottom navigation bar (`This Week`, `Meals`, `Shopping`, `Staples`, `Settings`).

---

## 2. Backend API Specification (`backend/app/insights/`)

Create `backend/app/insights/` (`__init__.py`, `schemas.py`, `service.py`, `router.py`) and register `insights_router` in `backend/app/main.py` under `/api/v1/insights` (`tags=["insights"]`).

### Endpoint: `GET /api/v1/insights/summary` (`CurrentContext`) → `HouseholdInsightsOut`
All queries MUST filter strictly by `ctx.household_id`. Optional query param: `weeks: int = Field(default=8, ge=1, le=52)` (controls lookback window for recent deal utilization).

Response schema `HouseholdInsightsOut`:
1. **`overview: InsightsOverviewOut`**
   - `total_active_meals: int` (`Meal.status == "active"`)
   - `meals_with_kid_forks: int` (active meals where `kid_variation_notes IS NOT NULL AND trim(kid_variation_notes) != ''`)
   - `kid_fork_coverage_pct: int` (`0..100`, rounded integer; `0` when `total_active_meals == 0`)
   - `total_plans_locked: int` (`MealPlan.status in {"locked", "completed"}`)
   - `total_feedback_count: int` (count of `MealFeedback` rows in `ctx.household_id`)
   - `blocked_meals_count: int` (`Meal.status == "blocked"`)
   - `source_breakdown: list[LabelCountOut]` (`label`: `"text_casual" | "recipe_url" | "ai_discovered" | "meal_helper"`, `count: int` across active meals, ordered `count DESC`)

2. **`top_favorites: list[FavoriteMealInsightOut]`** *(up to 8 active meals)*
   - Selected from `Meal.status == "active"` where `avg_rating IS NOT NULL OR times_planned > 0`.
   - Ordered by `avg_rating DESC NULLS LAST, times_planned DESC, updated_at DESC`.
   - Fields: `meal_id: UUID`, `title: str`, `avg_rating: float | None`, `times_planned: int`, `last_planned_at: datetime | None`, `kid_variation_notes: str | None`, `source_type: str`.

3. **`overdue_favorites: list[OverdueFavoriteOut]`** *(up to 6 active meals)*
   - Active meals with `(avg_rating >= 4.0 OR times_planned >= 2)` AND `last_planned_at IS NOT NULL` AND `last_planned_at < now(UTC) - timedelta(days=21)`.
   - Ordered by `last_planned_at ASC` (longest overdue first!).
   - Fields: `meal_id: UUID`, `title: str`, `avg_rating: float | None`, `times_planned: int`, `days_since_planned: int`, `last_planned_at: datetime`.

4. **`deal_utilization: DealUtilizationOut`** *(within `weeks` lookback window)*
   - `weeks_analyzed: int`
   - `plans_in_window: int` (plans in `ctx.household_id` with `week_start_date >= cutoff_date`)
   - `plans_using_deals: int` (distinct plans in window that have >= 1 slot with non-empty `matched_deal_ids`)
   - `deal_matched_dinners: int` (count of `MealPlanSlot` rows in window where `slot_type == "planned_meal"` and `matched_deal_ids` is non-empty)
   - `shopping_items_on_sale: int` (count of `ShoppingListItem` rows in window where `deal_badge IS NOT NULL AND deal_badge != ''`)
   - `top_deal_stores: list[StoreDealWinOut]` (up to 6 stores: `store_id: UUID`, `store_name: str`, `store_slug: str`, `matched_count: int` counted from deals referenced by `matched_deal_ids` in window OR `ShoppingListItem.deal_badge` per store, ordered `matched_count DESC`).

5. **`top_proteins: list[LabelCountOut]`** & **`top_cuisines: list[LabelCountOut]`**
   - Top 6 proteins and top 6 cuisines tallied across `Meal.status == "active"` `tags["proteins"]` / `tags["cuisines"]` (normalized lowercase, ordered `count DESC, label ASC`).

---

## 3. Frontend Requirements (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types`.

### 3.1 Routing & Navigation (`App.tsx`, `AppShell.tsx`)
- Add protected route `/insights` rendering `InsightsPage`.
- Add **Insights** (`BarChart3` icon from `lucide-react`) to the **desktop sidebar** in `AppShell.tsx` (placed cleanly below `Deals` or `Staples`), and add a subtle link/button to `/insights` in `SettingsPage.tsx` (and/or mobile top header / `MealsPage`) so mobile users can open Insights in 1 tap without adding a 6th tab to the mobile bottom navigation bar!

### 3.2 Insights Page (`frontend/src/pages/InsightsPage.tsx`)
Follow the Warm Kitchen Editorial design system (`stone` + `emerald` + `amber` tokens, `StoreEmblem` from `UX-1`):
1. **Header & Lookback Selector:**
   - Title: **"Kitchen Insights"** + subtitle *"How your family eats, rotates favorites, and saves on weekly deals."*
   - Compact lookback pill selector: `4 weeks` | `8 weeks` (default) | `16 weeks`.
2. **Family Overview Strip (4 Crisp Stat Cards):**
   - **Meals in Library** (`total_active_meals` + blocked count footnote if > 0)
   - **Kid-Fork Ready** (`kid_fork_coverage_pct%` + count)
   - **Weeks Locked** (`total_plans_locked` + feedback count)
   - **Deal-Powered Dinners** (`deal_matched_dinners` + `shopping_items_on_sale` sale items)
3. **"Bring These Back" — Overdue Favorites Card:**
   - Shows `overdue_favorites` with amber pill (`"34 days ago"`), rating badge, and clickable title → `/meals/:mealId`.
   - If the current week has a `"draft"` meal plan (`GET /api/v1/meal-plans/current`), provide a clean 1-click **"Add to This Week"** day picker (`Mon..Sun`) that calls existing `PATCH /api/v1/meal-plans/{planId}/slots/{slotId}` with `{meal_id}` and shows confirmation!
   - Friendly positive empty state when all favorites are in fresh rotation.
4. **Top Family Hits Card:**
   - Ranked list of `top_favorites` showing title (link to `/meals/:mealId`), rating badge (`4.8 ★`), times planned (`5×`), and subtle Kid Fork tag if present.
5. **Weekly Deal Wins Card:**
   - Shows `top_deal_stores` with `StoreEmblem` badges and horizontal emerald progress bars for deal matches per store, plus summary of `plans_using_deals / plans_in_window`.
6. **Rotation & Corpus Mix Card:**
   - Clean horizontal Tailwind bars for **Top Proteins**, **Top Cuisines**, and **Meal Sources** (*Casual*, *Recipe URL*, *AI Discovered*, *Meal Helper*).
7. **Empty State for Brand-New Households:**
   - When `total_active_meals === 0 && total_plans_locked === 0`, show an inviting empty state card with links to **Add Meals (`/meals`)** and **Plan My Week (`/`)**.

---

## 4. Required Tests

### Backend (`backend/tests/test_insights.py`)
Must run 100% offline against the isolated test PostgreSQL DB:
1. Empty household returns zeroed overview, empty lists, and `kid_fork_coverage_pct == 0` (`200 OK`, no division-by-zero!).
2. Populated household accurately computes:
   - `total_active_meals`, `meals_with_kid_forks`, `kid_fork_coverage_pct`, `blocked_meals_count`, `source_breakdown`.
   - `top_favorites` ordering (`avg_rating DESC`, then `times_planned DESC`).
   - `overdue_favorites`: includes a high-rated meal planned 30 days ago; **excludes** a meal planned 5 days ago and excludes `"blocked"` / `"archived"` meals!
   - `deal_utilization`: counts `plans_using_deals`, `deal_matched_dinners`, `shopping_items_on_sale`, and `top_deal_stores` within the requested `weeks` window.
   - `top_proteins` & `top_cuisines` counts.
3. **Multi-tenant isolation (MANDATORY):**
   - Household B's meals, feedback, locked plans, deals, and shopping items NEVER appear in Household A's `/api/v1/insights/summary` counts or lists!

### Frontend (`frontend/src/tests/insights.test.tsx`)
1. Renders `/insights` with populated data: overview stats, Top Family Hits, Overdue Favorites, Store Deal Wins with `StoreEmblem`, and Protein/Cuisine bars.
2. Tests switching the lookback window (`4 weeks` / `8 weeks` / `16 weeks`).
3. Tests 1-click **"Add to This Week"** on an overdue favorite when a draft plan exists (verifying `PATCH /api/v1/meal-plans/{planId}/slots/{slotId}` fires cleanly!).
4. Renders friendly empty state when household has no meals or plans yet.
5. All existing frontend & extension tests remain green.

---

## 5. Acceptance Criteria

1. `GET /api/v1/insights/summary` computes all overview, favorites, overdue, deal-utilization, and taste-mix metrics accurately with strict `household_id` isolation and zero DB migrations.
2. `/insights` renders cleanly in both Light and Dark mode using the Warm Kitchen Editorial design system and existing `StoreEmblem` component, without crowding the 5-tab mobile bottom nav.
3. 1-click **"Add to This Week"** works smoothly from Overdue Favorites onto a draft plan.
4. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated and pass CI drift checks.
5. Every backend, frontend, and extension quality gate in `AGENTS.md` passes with zero errors.
