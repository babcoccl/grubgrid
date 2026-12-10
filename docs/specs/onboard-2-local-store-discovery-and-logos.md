# Spec: ONBOARD-2 — ZIP-Based Local Store Discovery & Real Store Logos

> **Spec ID:** `ONBOARD-2`  
> **Status:** Ready for Devin.ai *(run after `ONBOARD-1` merges to `main`)*  
> **Target Branch:** `feat/onboard-2-local-store-discovery-and-logos`  
> **Recommended Devin Model:** Lite *(1-column migration, `FlyerProvider.discover_stores` with offline stub, config toggle, and clean `StoreEmblem` logo upgrade; 100% offline tests)*  
> **Prerequisites:** `ONBOARD-1` merged (`main` at Alembic `0020`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0012-selective-retailer-integrations-and-product-memory.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Replace hand-authored brand-imitation SVGs with **real store logos** and unlock **nationwide US ZIP-code local grocery chain discovery** via `FlyerProvider` (`FlippFlyerAdapter`) with curated preset metadata fallback (`ADR-0017`):

1. **Store `logo_url` Persistence & SaaS Config Gate (`0021`):**
   - Add nullable `logo_url` (`String(512)`) on `household_stores`.
   - Add `ALLOW_THIRD_PARTY_STORE_LOGOS: bool = True` to `Settings`, `.env.example`, `infra/docker-compose.synology.yml`, and `AuthSessionResponse` (single env-var kill-switch for Phase 7 public SaaS trademark hygiene!).
2. **ZIP-Based Local Store Discovery (`FlyerProvider.discover_stores`):**
   - Add `discover_stores(zip_code: str) -> list[DiscoveredStore]` to `FlyerProvider` (`FlippFlyerAdapter` + `StubFlyerProvider`).
   - Query Flipp's public flyers directory (`GET https://backflipp.wishabi.com/flipp/flyers?locale=en-us&postal_code={zip}`), filter strictly to grocery/supermarket/warehouse categories, deduplicate by merchant, cache in-memory for 1 hour per ZIP code, and enrich matches with SupperGrid's known store metadata (`search_url_template`, `cart_integration_type` for Instacart-supported chains, `is_primary_curbside`).
   - Expose `GET /api/v1/households/stores/discover?zip_code=04101` (falling back gracefully to curated `STORE_PRESETS` when `zip_code` is blank, invalid, or Flipp fails!).
   - Ensure `FlippFlyerAdapter.fetch_weekly_deals()` cleanly matches any Flipp-discovered store name (not just the original 7 hardcoded `MERCHANT_ALIASES`!).
3. **Retire Generated Brand-Imitation SVGs (`StoreEmblem.tsx`):**
   - Remove the hand-drawn brand-imitation SVG artwork in `frontend/src/components/StoreEmblem.tsx`.
   - When `logoUrl` is a valid `http(s)://` URL and `allow_third_party_store_logos` is `true`, render a crisp `<img src={logoUrl} alt="" className="... object-contain rounded-md bg-white" loading="lazy" />` with an `onError` fallback to a clean neutral rounded-square initial monogram badge (`bg-stone-100 text-stone-700` / dark-mode equivalent).
   - Thread `logo_url` cleanly through `StoreOut`, `StorePresetOut`, `StoreCreateRequest`, `StoreUpdateRequest`, and existing `StoreEmblem` call sites (`SettingsPage`, `DealsPage`, `ShoppingPage`, `StaplesPage`, `InsightsPage`, `OnboardingPage`).

### Explicit Non-Goals (Out of Scope for ONBOARD-2)
- Do **NOT** redesign the 5-step Onboarding Wizard layout yet (`ONBOARD-4` handles the wizard rebuild; existing `OnboardingPage.tsx` Step 1 simply passes `logo_url` if present and continues passing all E2E tests!).
- Do **NOT** implement `HouseholdProfile` JSON (`ONBOARD-3`).
- Do **NOT** make live Flipp HTTP calls in `pytest`, `vitest`, or Playwright E2E.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0021_store_logo_url.py`
- `revision = "0021"`, `down_revision = "0020"`.
- `upgrade()`:
  - Add nullable column `logo_url: Mapped[str | None] = mapped_column(String(512))` to **`household_stores`** (`backend/app/households/models.py`).
- `downgrade()`:
  - Drop column `logo_url` from `household_stores`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Configuration & Session Flag (`config.py`, `households/schemas.py`, `households/service.py`, `.env.example`, `infra/docker-compose.synology.yml`)
1. **`backend/app/core/config.py`:**
   - Add `allow_third_party_store_logos: bool = True`.
2. **`.env.example` & `infra/docker-compose.synology.yml`:**
   - Document `# ALLOW_THIRD_PARTY_STORE_LOGOS=true` in `.env.example` (noting it renders store logos returned by Flipp discovery and can be set `false` for public SaaS trademark hygiene).
   - Forward `ALLOW_THIRD_PARTY_STORE_LOGOS: ${ALLOW_THIRD_PARTY_STORE_LOGOS:-true}` in `infra/docker-compose.synology.yml`.
3. **Expose in Session & Store Schemas (`backend/app/households/schemas.py`):**
   - Add `allow_third_party_store_logos: bool = True` to `AuthSessionResponse` (populated from `get_settings().allow_third_party_store_logos` in `service.load_session()`).
   - Add `logo_url: str | None = None` (validated to `http://` or `https://` max 512 chars via `validate_url_template` or safe URL validator) to `StorePresetOut`, `StoreCreateRequest`, `StoreUpdateRequest`, and `StoreOut`.
   - When `get_settings().allow_third_party_store_logos` is `False`, strip `logo_url` to `None` in store responses and discovery responses so the kill-switch is enforced at the API boundary as well!

### 3.2 `FlyerProvider.discover_stores()` (`backend/app/adapters/flyers/`)
1. **`backend/app/adapters/flyers/base.py`:**
   - Add `DiscoveredStore(BaseModel)`:
     - `name: str`
     - `chain_slug: str`
     - `logo_url: str | None = None`
     - `supports_flyers: bool = True`
   - Add `async def discover_stores(self, *, zip_code: str) -> list[DiscoveredStore]: ...` to `FlyerProvider` protocol.
2. **`backend/app/adapters/flyers/flipp_adapter.py`:**
   - Add `FLYERS_URL = "https://backflipp.wishabi.com/flipp/flyers"`.
   - Implement `parse_flipp_merchants(payload: dict[str, Any]) -> list[DiscoveredStore]` (pure parser, easily unit-tested!):
     - Reads `payload.get("flyers", [])`.
     - Filters strictly to grocery/food/warehouse merchants by inspecting each flyer's `categories` (list of strings or dicts with `name`) for grocery keywords (`grocer`, `supermarket`, `food`, `wholesale`, `warehouse`, `market`, `organic`) OR matching known grocery chain names (`KNOWN_GROCERY_SLUGS` covering Hannaford, Aldi, Costco, Target, Walmart, Shaw's, Market Basket, Trader Joe's, Kroger, Publix, Wegmans, Safeway, Albertsons, H-E-B, Meijer, Giant, Stop & Shop, Sprouts, Whole Foods, Food Lion, BJ's, Sam's Club, ShopRite, Big Y, Price Chopper, Hy-Vee, Fred Meyer, Ralphs, King Soopers, Harris Teeter, Lidl, WinCo) — excluding pure electronics/hardware/clothing/pharmacy flyers!
     - Deduplicates by normalized `chain_slug` (`re.sub(r"[^a-z0-9]+", "_", merchant.lower()).strip("_")`), taking the first valid `https://` `merchant_logo` URL (`<= 512` chars).
     - Caps output at 24 local stores cleanly sorted (matching curated presets first, then alphabetical).
   - Implement `discover_stores(self, *, zip_code: str) -> list[DiscoveredStore]`:
     - Bounded per-ZIP in-memory TTL cache (1 hour TTL, max 256 ZIPs) so repeated UI lookups don't hammer Flipp.
     - Calls `GET FLYERS_URL` with `params={"locale": "en-us", "postal_code": zip_code}` (`timeout=10.0`).
     - On network/parse error, logs a warning and returns `[]` (never raises 500!).
   - Generalize `fetch_weekly_deals()` fallback alias matching: normalize punctuation/apostrophes (`shaw's` ↔ `shaws`, `bj's` ↔ `bjs`, `h-e-b` ↔ `heb`, `stop_and_shop` ↔ `stop & shop`) so any Flipp-discovered grocery store works cleanly for weekly deals!
3. **`backend/app/adapters/flyers/stub.py`:**
   - Implement `discover_stores(self, *, zip_code: str) -> list[DiscoveredStore]` returning deterministic offline fixtures (e.g., Hannaford, Aldi, Market Basket, Costco, Target, Walmart with fake `https://logos.example.com/{slug}.png` URLs) so pytest and Playwright E2E run 100% offline!

### 3.3 Discovery Endpoint & Metadata Enrichment (`backend/app/households/`)
1. **Expanded Curated Chain Metadata (`backend/app/households/presets.py`):**
   - Keep `STORE_PRESETS` as the offline/fallback baseline.
   - Add a `KNOWN_CHAIN_METADATA: dict[str, dict[str, Any]]` lookup (covering the 8 presets PLUS major national chains like `kroger`, `publix`, `wegmans`, `safeway`, `heb`, `meijer`, `stop_and_shop`, `sprouts`, `bjs`, `sams_club`, `shoprite`, `food_lion`) supplying `cart_integration_type` (`"instacart_idp"` where Instacart supports them, `"none"` for gated retailers like Hannaford, Trader Joe's, Market Basket), `search_url_template`, and short `note`.
2. **Endpoint `GET /api/v1/households/stores/discover` (`backend/app/households/router.py`):**
   - Query param: `zip_code: Annotated[str | None, Query(max_length=16)] = None`.
   - Inject `flyer_provider: FlyerProviderDep`.
   - When a valid 5-digit US `zip_code` is provided:
     - Calls `flyer_provider.discover_stores(zip_code=zip_code)` and merges results with `KNOWN_CHAIN_METADATA`.
     - Appends non-flyer curated favorites (like `Trader Joe's`) if not already present so popular stores without weekly circulars remain 1-click selectable.
     - If discovery returns empty (e.g., Flipp down), cleanly falls back to `STORE_PRESETS`!
   - When `zip_code` is omitted/blank, returns `STORE_PRESETS`.
   - Strips `logo_url` to `None` when `not get_settings().allow_third_party_store_logos`.
3. **Persist `logo_url` in Store CRUD (`backend/app/households/service.py`):**
   - Save `logo_url` in `create_store`, `bulk_create_stores`, and `update_store`.
   - Include `store_logo_url` on shopping/deals/insights store projections where helpful (or resolve via the household's `stores` list on the frontend!).

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:**
   - Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Replace Generated Brand SVGs with Real Store Logos (`frontend/src/components/StoreEmblem.tsx`):**
   - Remove the hand-authored `EMBLEM_ART` brand-imitation SVGs completely.
   - Update `StoreEmblem` props: `{ slug?: string | null; name: string; logoUrl?: string | null; size?: EmblemSize; className?: string }`.
   - Read `allowLogos = session?.household ? session.allow_third_party_store_logos : true` (or optional prop `showLogo?: boolean` defaulting to `true`, respecting `useAuth()` safely even in standalone unit tests without `<AuthProvider>`!).
   - When `showLogo && logoUrl && /^https?:\/\//i.test(logoUrl)` and not errored:
     - Render `<img src={logoUrl} alt="" referrerPolicy="no-referrer" loading="lazy" onError={...} className={`${SIZE_CLASSES[size]} shrink-0 rounded-lg border border-stone-200 bg-white object-contain p-0.5 dark:border-stone-700 ${className}`} />`.
   - Otherwise render a crisp, minimal neutral rounded-square initial badge (`bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-200`, e.g., `H`, `TJ`, `WF`) — zero fake brand-imitation vector art!
3. **Pass `logoUrl` Across Existing Surfaces:**
   - Pass `logoUrl={store.logo_url}` on `SettingsPage.tsx` (both saved stores AND add-store discovery by household ZIP!), `DealsPage.tsx`, `ShoppingPage.tsx`, `StaplesPage.tsx`, and `OnboardingPage.tsx`!
   - In `SettingsPage.tsx`'s **Grocery Stores** card, wire the "Add store" preset selector to `GET /api/v1/households/stores/discover?zip_code={household.zip_code}` when a ZIP code is set so existing households can also add local chains with real logos right away!

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Alembic `0021`:** Upgrades and downgrades cleanly (`0020` <-> `0021`).
2. **Flipp Merchant Discovery Parser (`parse_flipp_merchants`):**
   - Filters grocery/supermarket flyers and excludes non-grocery merchants (e.g., Best Buy / Home Depot).
   - Deduplicates merchants with multiple flyers, preserves `https://` `merchant_logo`, and ignores non-HTTP URLs.
   - Generalized `fetch_weekly_deals()` matches non-hardcoded local chain names (e.g., `wegmans`, `stop_and_shop`).
3. **Discovery Endpoint & Kill-Switch:**
   - `GET /api/v1/households/stores/discover?zip_code=04101` returns discovered stores enriched with curated `cart_integration_type` / `search_url_template` metadata.
   - Falls back cleanly to `STORE_PRESETS` when `zip_code` is blank or Flipp raises an error.
   - When `ALLOW_THIRD_PARTY_STORE_LOGOS=False`, `logo_url` is `None` in both `/stores/discover` and `/stores` responses and `session.allow_third_party_store_logos` is `False`.
   - Store `logo_url` persists cleanly on `POST /households/stores` and `POST /households/stores/bulk` with strict `household_id` scoping.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- Update `frontend/src/tests/design_system.test.tsx`:
  - Verifies `<StoreEmblem name="Hannaford" logoUrl="https://logos.example.com/hannaford.png" />` renders an `<img>` with `src="https://logos.example.com/hannaford.png"` and falls back to an initial monogram badge on `onError` or when `logoUrl` is null/unsafe.
- `scripts/run_e2e.sh` passes all **31/31** Playwright E2E tests cleanly (zero console/image errors, zero `390px` horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (31/31 green).
