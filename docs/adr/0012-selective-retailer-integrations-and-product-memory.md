# ADR-0012: Selective Low-Friction Retailer Integrations, Household Product Memory & Backend-First Recipe Discovery

- **Status:** Accepted
- **Date:** 2026-12-08
- **Refines:** [ADR-0004](./0004-grocery-flyers-and-curbside-handoff.md), [ADR-0011](./0011-companion-extension-and-safety-engine.md)

## Context
Live testing of Phase 2 surfaced two critical product and engineering-ROI realities:

1. **Store-by-Store Curbside Cart Integration & Fuzzy SKU Matching Are a Maintenance Trap:**
   - Generic recipe ingredients (e.g., `"Baby potatoes"`) work well for humans, but retailer sites map them to branded, pack-sized SKUs (e.g., *The Little Potato Co. Little Duos Variety Fresh Potatoes Family Size 3 lb Bag*).
   - Closed retailers such as **Hannaford To Go**, **Trader Joe's**, and **Market Basket** do not offer open consumer cart APIs (enterprise brands rely on closed middleware such as Pear Commerce or SmartCommerce). Attempting to build custom catalog scrapers, per-store fuzzy SKU resolvers, or DOM cart-insertion bots creates severe ongoing maintenance fragility for limited upside.
   - Conversely, aggregators/retailers that *do* offer official, low-friction, low-cost developer interfaces—notably the **Instacart Developer Platform (IDP)** (`POST /idp/v1/shopping_lists`, free API with optional affiliate revenue)—outsource real-time fuzzy ingredient-to-SKU resolution and live inventory matching across Aldi (curbside), Costco, Target, Walmart, and Shaw's with minimal code and maintenance.
   - For closed/gated retailers like **Hannaford To Go**, manual cart entry from a clean SupperGrid list is completely acceptable, and repeat-item friction can be reduced dramatically by letting households save an explicit **preferred product URL & label** per recurring ingredient (e.g., weekly peanut butter or baby potatoes) directly in SupperGrid—without requiring a browser extension.

2. **Recipe Discovery & Scraping Should Remain Backend-First:**
   - Users expect SupperGrid's backend to autonomously search/scrape food blogs during weekly planning and parse pasted recipe URLs directly—not to manually clip recipes via a browser extension.
   - While the Phase 2A companion extension remains a clean, optional tool for edge-case paywalled/WAF blogs, the primary reliability investment belongs in the backend discovery pipeline (walking past initial `403` search results and caching short-lived domain cooldowns).

## Decision
1. **Selective Retailer Cart Integrations (Low-Barrier Interfaces Only):**
   - SupperGrid will **selectively enable** programmatic *"Add List to Cart"* export adapters **only** for retailers/aggregators exposing official, low-friction, low-cost developer APIs—starting with an optional **Instacart Developer Platform (IDP)** adapter behind `CartExportAdapter` (promoted from Phase 4 into Phase 3, enabled selectively for Instacart-supported stores such as Aldi, Costco, Target, Walmart, and Shaw's when `INSTACART_API_KEY` is configured).
   - **Explicitly Off the Development List:** Custom per-grocer catalog scraping, DOM auto-add-to-cart bots, and enterprise-gated CPG cart middleware for closed retailers (Hannaford To Go, Trader Joe's, Market Basket).
2. **Household Product Memory (`household_product_links`) for Gated Retailers:**
   - Introduce a tenant-scoped `household_product_links` table mapping `(household_id, canonical_name, store_id?) -> (product_url, product_label, notes)`.
   - Applies uniformly to **both** recurring `pantry_staples` *and* recipe ingredients (e.g., `"baby potatoes"`, `"peanut butter"`), editable directly in the SupperGrid web app (`/shopping` inline link editor and `/settings` Saved Store Products manager) and automatically applied on every weekly shopping list generation.
   - Phase 4 receipt/order-history import will later populate and enrich this same table passively.
3. **Backend-First Recipe Discovery Resilience:**
   - Upgrade Stage 2 autonomous recipe discovery (`backend/app/planner/engine.py`) to inspect more SearXNG candidates (up to 6 fetch attempts across up to ~12 candidates until 2–3 clean Schema.org scrapes succeed) and maintain a global operational `recipe_domain_cooldowns` cache (storing only bare lowercase hostnames and HTTP status codes—zero household/user data) so WAF-blocked (`403`/`429`) domains are skipped during autonomous discovery for 7 days.
   - Explicitly pasted user URLs remain unaffected by the autonomous discovery cooldown table so users can always attempt a direct import.
4. **Companion Extension Posture:**
   - Keep `extension/` in **maintenance-only / optional** status: no further investment in retailer-specific DOM automation; all core workflows (recipe intake, product memory, shopping lists) work first-class in the web app alone.

## Alternatives Considered
- **Building a custom Hannaford fuzzy SKU resolver + Chrome DOM cart-injector:** Rejected due to high maintenance cost, fragility against retailer UI/WAF updates, and non-portability across grocers.
- **Requiring the Chrome extension for recipe intake or product links:** Rejected because it inverts the user's natural backend-first mental model and adds cross-device friction (especially on mobile).
- **Deferring all retailer cart APIs until Phase 6 SaaS:** Rejected because a clean, official Instacart IDP integration is low-effort, low-cost, and immediately useful for shoppers willing to route orders through supported retailers (e.g., Aldi curbside, Costco, Target, Walmart).

## Consequences
- **Positive:** Concentrates engineering effort where ROI is highest; eliminates brittle per-store scraper debt; lowers weekly Hannaford To Go friction via first-class web-app Household Product Memory; makes autonomous recipe discovery significantly more reliable against `403` food blogs; opens a clean official path for 1-click multi-store carting via Instacart IDP.
- **Negative:** Hannaford To Go curbside pickup remains a guided manual/saved-link checkout rather than 1-click auto-carting (explicitly accepted as the right trade-off); Instacart IDP requires requesting a free developer API key before enabling the button in production.
