# ADR-0004: Grocery Weekly Flyers & Curbside "To Go" Handoff Strategy

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
The founding household shops in Southern Maine primarily at **Hannaford** (using **Hannaford To Go** as their only curbside pickup service), **Aldi**, **Trader Joe's**, and **Costco**, plus occasional Target, Walmart, **Market Basket**, and **Shaw's** runs (especially for strong weekly sales). None of these regional grocers offer free public developer APIs for weekly flyers or curbside cart insertion. Headless server-side browser automation against Hannaford To Go is brittle, triggers anti-bot measures, and requires storing user retailer passwords.

## Decision
1. **Store-Tagged Canonical Items in MVP:** Tag staples and shopping list items to a household store (`Hannaford`, `Aldi`, `Trader Joe's`, `Costco`, etc.) at the canonical item level. Defer exact SKU/brand/price catalogs to Phase 4 (receipt scanning & barcode import).
2. **Weekly Flyers via `FlyerProvider` Adapter:**
   - Primary MVP adapter: cached weekly ZIP-code circular ingestion (e.g., Flipp) covering Hannaford, Aldi, Target, Walmart, and Costco—fetched once per week and stored in `store_deals`.
   - Built-in fallback adapter: **Manual/LLM Flyer Importer** (paste weekly ad URL/text or upload flyer PDF/image) so planning never breaks if an upstream endpoint changes, and to provide a compliant baseline before commercial licensing in SaaS.
3. **Phased Curbside Handoff:**
   - **Phase 1 (MVP):** Clean store-grouped shopping lists with fast mobile check-off, "Already Have It" toggles, and **1-click Hannaford search deep-links** (`hannaford.com/search/product?keyword={query}`) for quick manual entry into Hannaford To Go.
   - **Phase 2:** Lightweight **user-in-the-loop Chrome/Edge browser companion extension** operating inside the user's already-logged-in Hannaford To Go tab to step through items, let the user confirm brand/size, and save `preferred_product_url` back to Grubgrid for faster repeat weeks.
   - **Phase 4 (Optional):** Official Instacart Developer Platform (IDP) adapter if needed for Aldi/Costco/Target/Walmart or public SaaS users.

## Alternatives Considered
- **Server-side Playwright/Puppeteer cart bot:** High maintenance fragility, anti-bot/CAPTCHA friction, poor security posture (requires retailer credentials), non-viable for multi-tenant SaaS.
- **Instacart IDP in MVP:** Free and official, but Hannaford on Instacart in Maine is primarily delivery rather than Hannaford To Go curbside pickup, so it does not match the founding household's primary workflow.

## Consequences
- **Positive:** Delivers immediate MVP value without blocking on fragile cart automation; preserves user control over brand/size choices; keeps a clean legal and security posture for future SaaS.
- **Negative:** MVP still requires manual keying/clicking into Hannaford To Go until the Phase 2 browser helper lands.
