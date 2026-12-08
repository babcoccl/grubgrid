# Spec: Phase 3D — Selective Digital Cart Integration (Instacart IDP) & Store Capability Transparency

> **Spec ID:** `PHASE-3D`  
> **Status:** Ready for Devin.ai *(run after `PHASE-3C` merges)*  
> **Target Branch:** `feat/phase-3d-selective-instacart-idp-and-cart-badges`  
> **Recommended Devin Model:** Lite *(clean adapter behind existing `exports/` boundary, small migration, cached endpoint, and explicit store capability badges)*  
> **Prerequisites:** `PHASE-3C` merged (`main` at Alembic `0014`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/03-phased-roadmap.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0012-selective-retailer-integrations-and-product-memory.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

---

## 1. Objective

Implement **selective low-friction digital cart integration** via the official **Instacart Developer Platform (IDP)** and make grocery vendor capabilities unmistakably transparent across the UI (`ADR-0012`, `ADR-0013`):
1. **Explicit Store Digital-Cart Capability Metadata (`household_stores` + `STORE_PRESETS`):**
   - Clearly distinguish retailers that support official low-friction digital cart integration (**Aldi**, **Costco**, **Target**, **Walmart**, **Shaw's** → `cart_integration_type = "instacart_idp"`) from closed/gated retailers intentionally kept off automated cart integration (**Hannaford To Go**, **Trader Joe's**, **Market Basket** → `cart_integration_type = "none"`, served cleanly by Household Product Memory + check-off).
   - Let households toggle `cart_integration_enabled` per supported store.
2. **Official `InstacartIDPAdapter` (`backend/app/adapters/exports/instacart_idp.py`):**
   - Integrates with Instacart's current **`POST /idp/v1/products/products_link`** endpoint using modern **`line_item_measurements`** (never deprecated top-level `quantity`/`unit` fields!), optional `partner_linkback_url`, optional ZIP-based `retailer_key` lookup via `GET /idp/v1/retailers`, and deterministic payload-hash URL caching on `shopping_lists.cart_export_cache`.
   - Strictly feature-flagged via `INSTACART_API_KEY` env var (zero impact when unset; 100% deterministic offline tests via injected stub/mocked transport).
3. **Clear Vendor Capability Indicators in UI:**
   - Across **Settings → Stores**, **Onboarding**, and **Shopping List store headers**, explicitly show which vendors support **`Digital Cart Supported`** (with 1-click **"Add Store List to Instacart"** when configured, or clear setup hint if `INSTACART_API_KEY` is not yet set on the server) versus **`Manual List + Saved Links`** (for Hannaford To Go, Trader Joe's, Market Basket).

### Explicit Non-Goals (Out of Scope for Phase 3D)
- Do **NOT** build custom Hannaford To Go, Trader Joe's, or Market Basket cart scrapers or DOM bots (explicitly prohibited by `ADR-0012`).
- Do **NOT** store user Instacart credentials or OAuth tokens (IDP uses a server-side partner API key and redirects the user cleanly to Instacart's hosted shoppable list page).
- Do **NOT** make live network calls to Instacart inside `pytest` (all tests MUST use injected stub/mocked `httpx.MockTransport`).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0015_store_cart_integration_capabilities.py`
- `revision = "0015"`, `down_revision = "0014"`.
- `upgrade()`:
  1. Add columns to **`household_stores`** (`backend/app/households/models.py`):
     - `cart_integration_type`: `String(32)`, not null, server default `'none'` *(`"none"` | `"instacart_idp"`)*
     - `cart_integration_enabled`: `Boolean`, not null, server default `false`
     - `external_retailer_key`: `String(120)`, nullable *(optional cached Instacart `retailer_key`)*
  2. Safe data backfill on `household_stores`:
     - Update existing rows where `chain_slug IN ('aldi', 'costco', 'target', 'walmart', 'shaws')` to `cart_integration_type = 'instacart_idp'`, `cart_integration_enabled = true`.
     - Ensure `hannaford`, `trader_joes`, `market_basket`, and custom stores remain `cart_integration_type = 'none'`, `cart_integration_enabled = false`.
  3. Add column **`cart_export_cache`** to **`shopping_lists`** (`backend/app/shopping/models.py`):
     - `cart_export_cache`: `JSONB`, not null, server default `'{}'::jsonb` *(stores cached `{ "<store_id>:<sha256>": { "provider": "instacart_idp", "url": "https://...", "created_at": "..." } }`)*
- `downgrade()`:
  - Drop `cart_export_cache` from `shopping_lists`, and drop `external_retailer_key`, `cart_integration_enabled`, `cart_integration_type` from `household_stores`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Configuration & Store Presets (`backend/app/core/config.py`, `backend/app/households/`)
1. **Settings (`backend/app/core/config.py` + `.env.example`):**
   - Add optional settings:
     - `digital_cart_provider: Literal["stub", "instacart"] = "stub"` *(when `"instacart"` and `instacart_api_key` is set, uses `InstacartIDPAdapter`; if `instacart_api_key` is set in production even with default setting, or explicit `DIGITAL_CART_PROVIDER=instacart`, make configuration clean and obvious! Specifically: add `instacart_api_key: str | None = None`, `instacart_base_url: str = "https://connect.instacart.com"`, `instacart_partner_linkback_url: str | None = "https://suppergrid.com/shopping"`, `instacart_timeout_seconds: float = 15.0`, and empty-string-to-None validator on `instacart_api_key` and `instacart_partner_linkback_url`. Add helper property `settings.instacart_configured -> bool` returning `bool(self.instacart_api_key)`.)*
   - Update `.env.example` with commented optional `INSTACART_API_KEY`, `INSTACART_BASE_URL`, and `INSTACART_PARTNER_LINKBACK_URL` entries.
2. **Store Presets (`backend/app/households/presets.py`):**
   - Extend `StorePresetOut` and `StoreOut` (`backend/app/households/schemas.py`) with:
     - `cart_integration_type: Literal["none", "instacart_idp"] = "none"`
     - `cart_integration_enabled: bool = False`
     - `cart_integration_label: str` *(human-friendly explanation, e.g., `"Digital Cart via Instacart (Curbside & Delivery)"` for Aldi, `"Digital Cart via Instacart"` for Costco/Target/Walmart/Shaw's, `"Manual List + Saved Product Links (Hannaford To Go API not open)"` for Hannaford, `"In-Store Check-Off (No Digital Cart API)"` for Trader Joe's/Market Basket)*
     - `digital_cart_server_configured: bool` *(computed from `get_settings().instacart_configured` on `StoreOut` / `StorePresetOut` so UI immediately knows whether the server API key is active!)*
     - `external_retailer_key: str | None = None` *(on `StoreOut`)*
   - Preset mapping:
     - `aldi`, `costco`, `target`, `walmart`, `shaws` → `cart_integration_type="instacart_idp"`, `cart_integration_enabled=True` on create.
     - `hannaford`, `trader_joes`, `market_basket` → `cart_integration_type="none"`, `cart_integration_enabled=False`.
   - Allow `PATCH /api/v1/households/stores/{store_id}` (`StoreUpdateRequest`) to toggle `cart_integration_enabled: bool | None = None` and optionally set/clear `external_retailer_key: str | None = None`. Reject setting `cart_integration_enabled=True` when `store.cart_integration_type == "none"` with `400 Bad Request`.

### 3.2 `DigitalCartProvider` Protocol & `InstacartIDPAdapter` (`backend/app/adapters/exports/`)
1. **Protocol (`backend/app/adapters/exports/base.py`):**
   - Keep existing synchronous `CartExportAdapter` untouched.
   - Add async protocol `DigitalCartProvider` and models:
     ```python
     class DigitalCartLinkResult(BaseModel):
         provider: Literal["instacart_idp"]
         cart_url: str
         retailer_key: str | None = None
         item_count: int

     class DigitalCartProvider(Protocol):
         @property
         def is_configured(self) -> bool: ...

         async def create_shopping_list_link(
             self,
             *,
             title: str,
             items: list[ExportItem],
             store_name: str,
             store_slug: str,
             postal_code: str | None = None,
             retailer_key: str | None = None,
         ) -> DigitalCartLinkResult: ...
     ```
2. **Instacart IDP Adapter (`backend/app/adapters/exports/instacart_idp.py`):**
   - Accepts `api_key: str | None`, `base_url: str`, `partner_linkback_url: str | None`, `timeout: float = 15.0`, and optional `transport: httpx.AsyncBaseTransport | None = None` (for deterministic offline tests!).
   - `is_configured` returns `bool(self._api_key)`.
   - **Line Item Mapping:**
     - For each `ExportItem`: build `{"name": item.display_name, "display_text": ...}`.
     - When `item.quantity is not None and item.quantity > 0`: include `"line_item_measurements": [{"quantity": item.quantity, "unit": mapped_unit}]` (mapping SupperGrid units via a clean safe dict, e.g., `lb -> "pound"`, `oz -> "ounce"`, `cup -> "cup"`, `tbsp -> "tablespoon"`, `tsp -> "teaspoon"`, `gallon -> "gallon"`, `count -> "each"`, `pack/bag/box/can/jar/loaf/dozen/bunch/head/bottle` passed cleanly; fallback `"each"` when `unit` is `None`). NEVER send deprecated top-level `quantity` or `unit` keys!
   - **API Call:**
     - `POST {base_url}/idp/v1/products/products_link` with `Authorization: Bearer {api_key}`, `Content-Type: application/json`, `Accept: application/json`:
       ```json
       {
         "title": "SupperGrid — Aldi (Week of 2026-12-06)",
         "link_type": "shopping_list",
         "line_items": [...],
         "landing_page_configuration": {
           "partner_linkback_url": "https://suppergrid.com/shopping",
           "enable_pantry_items": true
         }
       }
       ```
     - Parse `products_link_url` from response JSON; validate it is an `https://` URL before returning.
   - **Optional Retailer Pre-Selection (`retailer_key`):**
     - If `retailer_key` is already provided, append `?retailer_key=<key>` (preserving any existing query params via `urllib.parse`).
     - If `retailer_key` is `None` and `postal_code` is provided: optionally call `GET {base_url}/idp/v1/retailers?postal_code={postal_code}&country_code=US`, look for a case-insensitive banner match on `store_name` / `store_slug` (e.g., `"aldi"`, `"costco"`, `"target"`, `"walmart"`, `"shaw's"`), and if matched, append `retailer_key` and return it so the caller can persist it on `household_stores.external_retailer_key`! If lookup fails or doesn't match, silently proceed with the generic `products_link_url` (never fail link generation due to retailer lookup!).
   - **Security:** Never log `api_key` or raw `Authorization` headers; sanitize upstream error messages before raising.
3. **Stub & Dependency Injection (`backend/app/adapters/exports/stub.py` + `backend/app/core/deps.py`):**
   - Add `StubDigitalCartProvider` returning a deterministic `https://www.instacart.com/store/shopping_list/stub-...` link for offline tests.
   - Wire `get_digital_cart_provider()` + `DigitalCartProviderDep` in `backend/app/core/deps.py`: returns `InstacartIDPAdapter(...)` whenever `settings.app_env != "test"` (with `is_configured = bool(settings.instacart_api_key)`), and `StubDigitalCartProvider(configured=False)` or test-overridable stub in `app_env == "test"`.

### 3.3 Digital Cart Link Endpoint (`backend/app/shopping/router.py` + `schemas.py`)
- Add **`POST /api/v1/shopping-lists/{list_id}/digital-cart-link`**:
  - Request (`DigitalCartLinkRequest`): `store_id: uuid.UUID`, `include_in_cart: bool = False`, `force_refresh: bool = False`.
  - Response (`DigitalCartLinkResponse`): `provider: Literal["instacart_idp"]`, `store_id: uuid.UUID`, `store_name: str`, `cart_url: str`, `item_count: int`, `cached: bool`.
  - Validation & Execution:
    1. Load `ShoppingList` scoped to `ctx.household_id` (`404` if missing).
    2. Load `HouseholdStore` scoped to `ctx.household_id` (`404` if missing).
    3. If `store.cart_integration_type != "instacart_idp"` or not `store.cart_integration_enabled` → raise `400 Bad Request` (`"Digital cart integration is not enabled for this store."`).
    4. If not `digital_cart.is_configured` → raise `503 Service Unavailable` (`"Instacart digital cart integration is not configured on this server yet (set INSTACART_API_KEY)."`).
    5. Gather matching `ShoppingListItem` rows for `store_id` with `status == "needed"` (plus `"in_cart"` if `include_in_cart`). If empty → raise `400 Bad Request` (`"No needed items assigned to this store."`).
    6. Compute deterministic payload hash (`sha256` of `store.id`, `store.external_retailer_key`, and sorted `(canonical_name, display_name, quantity, unit)` tuples).
    7. If `not force_refresh` and cache entry exists in `shopping.cart_export_cache[cache_key]`, return immediately with `cached=True`.
    8. Otherwise invoke `digital_cart.create_shopping_list_link(...)`, persist `store.external_retailer_key` if newly discovered, store `{provider, url, created_at}` in `shopping.cart_export_cache[cache_key]` (reassigning a fresh dict copy so SQLAlchemy detects JSONB mutation!), commit, and return `cached=False`.

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Clear Vendor Capability Badges in Settings & Onboarding (`frontend/src/pages/SettingsPage.tsx`, `frontend/src/pages/OnboardingPage.tsx`):**
   - On every store preset chip / store card, display a clear, scannable capability pill:
     - When `cart_integration_type === 'instacart_idp'`: emerald pill **`Digital Cart Supported`** *(Instacart)* + on saved stores in Settings, an explicit `Digital Cart` enable/disable toggle (`PATCH /api/v1/households/stores/{store_id}`). If `!digital_cart_server_configured`, display a subtle helper note: *"Requires INSTACART_API_KEY on server to send lists."*
     - When `cart_integration_type === 'none'`: neutral stone pill **`Manual List + Saved Links`** (making it immediately clear that closed retailers like Hannaford To Go, Trader Joe's, and Market Basket use SupperGrid's Saved Product Links + check-off rather than automated cart injection).
3. **Per-Store Digital Cart Action on Shopping List (`frontend/src/pages/ShoppingPage.tsx`):**
   - In each store section header:
     - Show the store's capability pill (`Digital Cart` vs. `Manual & Saved Links`).
     - When `store.cart_integration_type === 'instacart_idp'` and `store.cart_integration_enabled`:
       - If `store.digital_cart_server_configured`: render an emerald **`Add to Instacart Cart`** button (disabled when 0 needed items in that store). Clicking calls `POST /api/v1/shopping-lists/{list_id}/digital-cart-link`, displays a clean inline `"Cart link ready — Open Instacart"` anchor (and opens in a new tab with `noopener,noreferrer`).
       - If `!store.digital_cart_server_configured`: render a subtle informational badge/button tooltip **`Digital Cart Ready (Configure INSTACART_API_KEY)`** so the user knows the store is supported once they drop in their free Instacart Developer Platform key!
     - Keep Hannaford, Trader Joe's, and Market Basket completely clean of Instacart buttons—focusing on Copy List + `★ Open Saved Product` from `PHASE-2D`.

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** (zero live Instacart API calls!).

### Backend (`pytest -q`)
1. **Store Capability Metadata & Toggle:**
   - Preset catalog marks `aldi`, `costco`, `target`, `walmart`, `shaws` as `cart_integration_type="instacart_idp"` and `hannaford`, `trader_joes`, `market_basket` as `"none"`.
   - `PATCH /api/v1/households/stores/{id}` toggles `cart_integration_enabled` for Instacart-supported stores and rejects enabling it on `hannaford` with `400`.
2. **`InstacartIDPAdapter` Unit Tests (via `httpx.MockTransport`):**
   - Sends `Authorization: Bearer <key>` to `POST /idp/v1/products/products_link` with `line_item_measurements` (and NEVER sends deprecated top-level `quantity`/`unit` keys!).
   - Parses `products_link_url`, resolves matching `retailer_key` from mocked `GET /idp/v1/retailers`, appends `?retailer_key=...` safely, and degrades gracefully if retailer lookup fails.
   - Rejects non-`https://` response URLs and never leaks API key in exception strings.
3. **Digital Cart Endpoint, Caching & Isolation:**
   - `POST /api/v1/shopping-lists/{list_id}/digital-cart-link` succeeds for enabled `aldi` store (`cached=False` on first call, `cached=True` on second identical call without calling provider again, invalidates cache when an item is added/updated).
   - Rejects `hannaford` (`400`), disabled `aldi` (`400`), empty store list (`400`), unconfigured server (`503`), and cross-tenant `list_id` / `store_id` (`404`).
4. **Alembic Migration:** `0015` upgrades, backfills existing supported stores, and downgrades cleanly (`0014` <-> `0015`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `SettingsPage` test: clearly renders **`Digital Cart Supported`** on Aldi and **`Manual List + Saved Links`** on Hannaford, and toggles `cart_integration_enabled` on Aldi.
- `ShoppingPage` test: displays **`Add to Instacart Cart`** for configured Aldi, displays no Instacart button for Hannaford, and opens/renders the returned cart link upon clicking.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
