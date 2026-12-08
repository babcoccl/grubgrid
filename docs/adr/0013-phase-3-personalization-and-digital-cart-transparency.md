# ADR-0013: Phase 3 Personalization — Per-Person Allergy Alerts, Lightweight Routines & Store Digital-Cart Transparency

- **Status:** Accepted
- **Date:** 2026-12-08
- **Extends:** [ADR-0005](./0005-multi-tenant-and-allergy-readiness.md), [ADR-0011](./0011-companion-extension-and-safety-engine.md), [ADR-0012](./0012-selective-retailer-integrations-and-product-memory.md)

## Context
As SupperGrid expands in Phase 3 from household-level planning to multi-person family personalization (profiles, appliances, schedules, breakfasts/lunches, and selective Instacart IDP cart integration), three key product design choices arose:

1. **Per-Person Allergies vs. Whole-Household Meal Blocking:**
   - Blocking an entire household from planning any meal that contains one individual's allergen can be overly restrictive when families routinely accommodate an individual via parallel forks or substitutions.
   - At the same time, households dealing with severe airborne/kitchen-wide allergies (e.g., anaphylactic peanut allergy) still need the option to hard-block meals across the entire plan.
2. **Breakfast & School-Lunch Weight vs. Utility:**
   - Heavyweight 21-slot weekly meal cards for breakfast and school lunch create UI noise and manual planning chores. What families actually need is a lightweight repeating routine list (e.g., *"Breakfast cereal — Frosted Flakes"*, per-child school lunchbox items) whose main job is cleanly populating the weekly shopping list with clear per-person indicators—while leaving room for future **school lunch calendar scraping** (parsing digital school newsletters/calendars day-by-day so cafeteria hot-lunch days automatically reduce packed-lunch shopping items).
3. **Grocery Vendor Digital Cart Transparency:**
   - Because SupperGrid selectively integrates only with retailers offering low-friction official interfaces (ADR-0012), shoppers should clearly see in the UI which stores support **Digital Cart Integration** (e.g., Aldi, Costco, Target, Walmart, Shaw's via Instacart IDP) versus which stores use **Manual Check-Off + Household Product Memory** (e.g., Hannaford To Go, Trader Joe's, Market Basket).

## Decision
1. **Two-Tier Allergy Enforcement (Household Hard-Block + Bold Per-Person Alert):**
   - Retain **household-level `households.allergies`** as a **hard block** in planner Stage 1 & Stage 4 for kitchen-wide severe allergens.
   - Add non-login **`household_people`** profiles (adults & kids) with individual `allergies`, `dislikes`, `likes`, and an optional per-person `block_household_plan: bool` (default **`False`**).
   - When `block_household_plan` is `False` (default), meals triggering an individual's allergen are **not** removed from the household's meal plan; instead, the deterministic Phase 2B safety engine attaches structured **`person_alerts`** to `AllergenAssessment`, and the UI displays a **bold, high-contrast alert badge naming that exact person and matched allergen/ingredient** (e.g., `⚠ Emma: Milk allergen (cheddar cheese)`). When `block_household_plan` is `True`, that person's allergies hard-block planner candidates identically to `households.allergies`.
2. **Lightweight Routine Templates for Breakfast & School Lunch (`routine_meal_templates` + `routine_meal_items`):**
   - Model recurring breakfasts and school lunches as lightweight weekly templates optionally assigned to a specific `household_people` member (`person_id`) and active days of the week (`active_days`), with per-week or per-day item quantities flowing automatically into `POST /api/v1/shopping-lists/generate` (and automatically resolving `household_product_links`).
   - Keep This Week uncluttered via a compact collapsible routine summary strip (showing per-person school lunch indicators) rather than expanding the dinner grid into 21 slots.
   - Reserve **School Lunch Calendar Scraping/Import** (parsing digital school newsletters / Nutrislice / PDF menus day-by-day to detect cafeteria hot-lunch days) as a **Phase 4** stretch capability; include extensible metadata fields on `routine_meal_templates` so it attaches cleanly later.
3. **Explicit Store Digital-Cart Capability Badges & Selective Instacart IDP (`POST /idp/v1/products/products_link`):**
   - Add explicit `cart_integration_type` (`"none"` | `"instacart_idp"`), `cart_integration_enabled` (`bool`), and optional `external_retailer_key` (`str | None`) fields to `household_stores` and store presets.
   - Display unmistakable capability indicators across Settings, Onboarding, and Shopping List headers: **`Digital Cart Supported`** (with per-store toggle & Instacart action when configured) vs. **`Manual List + Saved Links`** (for closed/gated retailers).
   - Implement `InstacartIDPAdapter` against Instacart's current `POST /idp/v1/products/products_link` endpoint using `line_item_measurements`, optional `retailer_key` lookup via `GET /idp/v1/retailers`, and deterministic payload-hash URL caching to avoid redundant API calls.

## Consequences
- **Positive:** Balances real-world family flexibility with unmistakable person-specific allergen visibility; keeps breakfast/school-lunch management ultra-lightweight while feeding the shopping list accurately; makes retailer digital-cart capabilities transparent to the shopper so they can decide where to route weekly orders.
- **Negative:** Adds four incremental migrations (`0012`–`0015`) across Phase 3A–3D; followed by a dedicated human UX review before Phase 4 so all new Phase 3 surfaces are polished together.
