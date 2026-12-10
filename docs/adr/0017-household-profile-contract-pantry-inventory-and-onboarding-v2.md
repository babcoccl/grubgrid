# ADR-0017: Hybrid Household Profile JSON Contract, Pantry Inventory Mode, Local Store Logos & Onboarding v2

- **Status:** Accepted
- **Date:** 2026-12-10
- **Refines / Extends:** [ADR-0009](./0009-plan-first-onboarding-and-read-first-recipes.md), [ADR-0010](./0010-warm-kitchen-design-system-and-store-emblems.md), [ADR-0013](./0013-phase-3-personalization-and-digital-cart-transparency.md), [ADR-0014](./0014-fast-two-phase-meal-planning.md)

## Context
Live walkthroughs of a brand-new household setup revealed four friction points and architectural opportunities:
1. **Onboarding Flow Sequence:** The original Phase 1 wizard opened with Stores & ZIP and collected only household-wide allergies/dislikes before asking who lives in the household, what appliances they own, which nights they cook, or what cuisines/food blogs they love—leaving Phase 3 personalization buried in Settings.
2. **Pantry Staples Ambiguity:** SupperGrid's `pantry_staples` table previously modeled only *recurring items to auto-add to weekly shopping lists* (milk, eggs, bread). Families also expect to declare *always-on-hand pantry inventory* (olive oil, salt, spices, flour, sauces) that should automatically be marked *"Already Have It"* so basic seasonings don't clutter weekly grocery lists.
3. **Store Selection & Emblems:** The original curated preset list covered only 8 Northeast-biased chains using hand-authored geometric SVGs (`StoreEmblem.tsx`). Meanwhile, Flipp's public flyer catalog already returns real local grocery chains and logos for any US ZIP code, and real store logos are immediately recognizable during store selection.
4. **Standardized LLM Planning Contract & First-Run Magic:** Currently, the planner engine reconstructs ad-hoc English prompt prose from scattered tables on every request, and new households finish onboarding staring at an empty week. Generating a canonical, versioned **`HouseholdProfile` JSON contract** at the end of onboarding—followed immediately by an animated, transparent first-run pipeline that generates a sample week, enriches its recipes, and populates the first shopping list—creates both a stronger LLM contract and an immediately useful first-run experience.

## Decision
1. **Two Explicit Staple Modes on `pantry_staples` (`ONBOARD-1`, Alembic `0020`):**
   - Add `stock_mode: Literal["buy_regularly", "always_on_hand"]` (default `"buy_regularly"`) to `pantry_staples`.
   - `"buy_regularly"` items continue auto-populating weekly shopping lists by cadence.
   - `"always_on_hand"` items are excluded from auto-added buy rows; instead, during `POST /api/v1/shopping-lists/generate`, matching recipe ingredients (with cooking-modifier normalization such as `extra virgin olive oil` → `olive oil`, `kosher salt` → `salt`, `unsalted butter` → `butter`) default to `status = "already_have"` (preserving explicit user overrides) and show a quiet `"In pantry"` badge on `/shopping`.
   - Expand `STARTER_PACK` to ~64 pre-seeded selectable items (~42 `always_on_hand` across Oils/Vinegars, Spices/Seasonings, Sauces/Condiments, Baking/Dry Goods + ~22 `buy_regularly` across Breakfast/Dairy, School Lunch/Produce, Frozen/Household).
2. **ZIP-Based Local Store Discovery & Real Store Logos (`ONBOARD-2`, Alembic `0021`):**
   - Extend `FlyerProvider` with `discover_stores(zip_code: str) -> list[StorePresetOut]` backed by Flipp's ZIP-based flyer directory (1-hour per-ZIP TTL cache, filtered to grocery/supermarket/warehouse categories, merged with curated Instacart IDP / search-URL metadata, and offline `StubFlyerProvider` fixtures for tests), plus generalized Flipp deal lookup for any discovered grocery chain name.
   - Add nullable `logo_url` (`String(512)`) on `household_stores`.
   - Retire hand-authored brand-imitation SVGs in `StoreEmblem.tsx` in favor of real store `logo_url` images with clean neutral initial-badge fallback—gated behind `ALLOW_THIRD_PARTY_STORE_LOGOS` (default `true` for self-hosted deployments; single env-var toggle to neutral text/monogram badges for Phase 7 public commercial SaaS trademark hygiene).
3. **Hybrid `HouseholdProfile` JSON Contract & Preferred Cuisines (`ONBOARD-3`, Alembic `0022`):**
   - Add `profile_json: JSONB` and `profile_updated_at: DateTime` to `households`, plus curated `preferred_cuisines` in `households.settings_json`.
   - Define a strict versioned Pydantic schema `HouseholdProfile` (`schema_version = 1`) with two strictly separated sections:
     - **`deterministic` (code-compiled from canonical DB tables):** family members (`name`, `role`, `allergies`, `block_household_plan`, `likes`, `dislikes`), `hard_allergies`, `appliances`, `dinner_nights`, `preferred_cuisines`, `preferred_recipe_sites`, `pantry_on_hand`, `stores`, `favorite_meal_titles`. **Safety invariants (`AGENTS.md`, `ADR-0011`, `ADR-0013`) never depend on LLM output.**
     - **`llm_brief` (LLM-synthesized via `complete_json`, with deterministic fallback on failure):** `cooking_persona`, `weeknight_strategy`, `flavor_directions`, `kid_friendly_strategy`, `protein_rotation_hints`, `search_query_themes`.
   - Persist and serve via `GET /api/v1/households/profile` and `POST /api/v1/households/profile/generate`, automatically refresh deterministic fields when household data changes, allow manual rebuild/inspection in Settings, and consume `HouseholdProfile` cleanly in Stage 2 discovery and Stage 3 weekly planning.
4. **Reconfigured 5-Step Onboarding Wizard & Animated First-Week Launch (`ONBOARD-4`):**
   - Reorder onboarding into 5 focused steps after account creation:
     1. **Define Household** (family members + Adults/Kids, optional cooking appliances, default dinner nights defaulting to Mon–Fri)
     2. **Allergies & Preferences** (required allergy confirmation + per-member allergies with optional kitchen-wide block + per-member likes/dislikes)
     3. **Favorite Meals *(Optional)*** (predefined cuisine chips, preferred food-blog root domains, recipe URLs to scrape, manual meal descriptions)
     4. **Staples *(Optional)*** (`Always in my pantry` pre-seeded essentials + `Buy regularly` weekly items)
     5. **Stores** (ZIP code → local Flipp grocery chains with logos + custom stores)
   - At completion of Step 5, display an animated, real-time launch progress screen showing each live backend stage: **Building Household Profile → Scanning Local Deals → Generating Sample Week → Enriching Recipes & Matching Photos *(live `X of N` counter)* → Populating Shopping List** (with a graceful escape button if any background step stalls), then land on This Week ready to cook and shop.

## Consequences
- **Positive:** Dramatically smoother first-run experience that populates household members, appliances, schedule, cuisines, pantry inventory, local stores, a real sample week, and a pantry-aware shopping list on Day 1; decouples LLM prompt context into one inspectable, versioned JSON contract while preserving deterministic allergy safety; unlocks nationwide US ZIP-code store discovery.
- **Negative:** Adds three small, single-concern reversible migrations (`0020`–`0022`), shifting deferred Phase 5 specs (`4C`/`4D`/`4E`) to `0023`–`0025`; end-of-onboarding launch waits ~15–35s while recipes enrich (mitigated with real-time step/meal progress animations and an explicit *"Go to This Week now"* bypass).
