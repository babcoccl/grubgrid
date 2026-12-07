# Spec: Phase 1C — Weekly Store Flyers (`FlyerProvider`, Flipp ZIP Adapter & Manual/LLM Importer)

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-1c-weekly-flyers`  
> **Recommended Devin Model:** Lite  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0004-grocery-flyers-and-curbside-handoff.md`

---

## 1. Objective

Enable Grubgrid to ingest, cache, and manage local grocery store weekly sale flyers so Phase 1D's AI meal planner and Phase 1E's shopping list can leverage what is actually on sale each week (Southern Maine stores: Hannaford, Aldi, Market Basket, Shaw's, Costco, Target, Walmart, plus any custom store):
1. **Cached Weekly Deals Table (`store_deals`):** Store weekly flyer items per household and store, with normalized grocery ingredient names, sale price text, category, valid-through dates, source tracking, and a user **"Star / Feature"** toggle to tell the planner *"prioritize building a meal around this deal"*.
2. **Real `FlippFlyerAdapter` Behind `FlyerProvider`:** Fetch localized weekly circular deals by household `zip_code` and configured flyer-enabled stores (cached in PostgreSQL—never queried on every page view), with resilient per-store error handling.
3. **Built-In Manual & LLM Fallback Importers:** Allow families to quickly add a single sale item OR paste weekly ad text/highlights for a store and have `LLMProvider` extract structured deals—ensuring Grubgrid never breaks if an upstream circular endpoint shifts or for stores without Flipp circulars.
4. **Weekly Deals UI (`/deals`):** Clean, crisp Light/Dark page to refresh weekly flyers, import flyer text via LLM, add/delete/star deals, and filter by store, category, or search term.

### Explicit Non-Goals (Out of Scope for Phase 1C)
Do **NOT** implement any of the following in this PR:
- No AI weekly meal planner (`meal_plans`, `meal_plan_slots`, SearXNG search execution) — Phase 1D.
- No shopping list generation (`shopping_lists`) or meal feedback (`meal_feedback`) — Phase 1E.
- No vision/image/PDF OCR upload yet (Phase 4; Phase 1C LLM importer handles pasted text/circular snippets cleanly).
- No live HTTP calls to Flipp or live LLM calls inside `pytest` (all tests MUST remain 100% offline with stub/mocked transports).

---

## 2. Database Schema & Migration (`backend/`)

### 2.1 Alembic Migration `0004_store_deals.py`
- `revision = "0004"`, `down_revision = "0003"`.
- **Important:** Import `app.deals.models` in `backend/alembic/env.py` AND register the deals router in `backend/app/main.py` so both Alembic and `backend/tests/conftest.py` (`Base.metadata`) automatically track `store_deals`.

### 2.2 New Table: `store_deals` (`backend/app/deals/models.py`)
Inherits `TenantMixin, TimestampMixin, Base`:
- `id: UUID` PK (default `uuid.uuid4`)
- `household_id: UUID` FK → `households.id` (`ON DELETE CASCADE`, indexed, from `TenantMixin`)
- `store_id: UUID` FK → `household_stores.id` (`ON DELETE CASCADE`), indexed, not null
- `week_start_date: Date` not null *(Sunday starting the weekly ad cycle in the household's timezone, e.g., Hannaford's Sunday–Saturday flyer cycle)*
- `valid_through: Date` nullable
- `item_name: String(240)` not null
- `normalized_ingredient: String(160)` not null *(cleaned grocery-matchable name via `canonicalize()`, e.g., `"ground beef"`, `"boneless chicken breast"`)*
- `sale_price_text: String(64)` not null *(e.g., `"$3.99/lb"`, `"2/$5.00"`, `"On Sale"`)*
- `category: String(32)` not null, default `"other"`, server default `"other"`
  - Same 8 canonical categories as `pantry_staples` / `meal_ingredients`: `"produce" | "meat" | "dairy" | "pantry" | "frozen" | "bakery" | "household" | "other"`
- `source_adapter: String(32)` not null (`"flipp" | "manual_llm" | "manual"`)
- `is_featured: Boolean` not null, default `False`, server default `false`
- `raw_payload: JSONB` not null, default `dict`, server default `'{}'::jsonb`
- `created_at`, `updated_at` (from `TimestampMixin`)
- Indexes:
  - `ix_store_deals_household_week (household_id, week_start_date)`
  - `ix_store_deals_household_store_week (household_id, store_id, week_start_date)`

---

## 3. `FlyerProvider` Adapter & Config (`backend/app/adapters/flyers/`)

### 3.1 Keep Existing Protocol Backward-Compatible (`base.py`)
Extend `RawStoreDeal` cleanly with optional defaults (do NOT break existing Phase 0 `test_adapters.py`!):
- Existing fields: `store_slug: str`, `item_name: str`, `sale_price_text: str`, `category: str | None = None`, `valid_through: date | None = None`, `raw_payload: dict[str, Any] = Field(default_factory=dict)`
- Optional additive field: `normalized_ingredient: str | None = None`

Add a lightweight result/helper or keep `fetch_weekly_deals(self, *, zip_code: str, store_slugs: list[str]) -> list[RawStoreDeal]` matching the existing `FlyerProvider` protocol.

### 3.2 `FlippFlyerAdapter` (`backend/app/adapters/flyers/flipp_adapter.py`)
Implement `FlippFlyerAdapter` conforming to `FlyerProvider`:
- Endpoint: `https://backflipp.wishabi.com/flipp/items/search` with query params `locale=en-us`, `postal_code=<zip_code>`, `q=<merchant_query>`.
- **Merchant Alias Mapping:**
  - `hannaford` → query `"Hannaford"`, match merchant names containing `"hannaford"`
  - `aldi` → query `"ALDI"`, match `"aldi"`
  - `market_basket` → query `"Market Basket"`, match `"market basket"`
  - `shaws` → query `"Shaw's"`, match `"shaw's"` or `"shaws"`
  - `costco` → query `"Costco"`, match `"costco"`
  - `target` → query `"Target"`, match `"target"`
  - `walmart` → query `"Walmart"`, match `"walmart"`
  - Fallback for any custom `store_slug`: replace `_` with space for query and match case-insensitively.
- **Deterministic Parsing Helper (`parse_flipp_items(payload: dict[str, Any], *, store_slug: str, aliases: tuple[str, ...]) -> list[RawStoreDeal]`):**
  - Keep pure/unit-testable against recorded JSON payloads (no network needed in tests!).
  - Filter `payload.get("items", [])` strictly to items whose `merchant_name` matches one of `aliases` (case-insensitive) and that have a non-empty `name`.
  - Format `sale_price_text` cleanly from Flipp fields (`pre_price_text`, `current_price`, `post_price_text`, `price_text`): e.g. `"2/$5.00"`, `"$3.99/lb"`, `"$2.99"`, falling back to `"On Sale"` if price fields are absent.
  - Parse `valid_to` ISO date/datetime string safely into `date | None` (ignore malformed dates gracefully).
  - Map item name / category text to one of the 8 canonical categories (`produce | meat | dairy | pantry | frozen | bakery | household | other`) via clean keyword heuristics (e.g., beef/chicken/pork/salmon/shrimp → `meat`, milk/cheese/yogurt/eggs/butter → `dairy`, apple/broccoli/lettuce/berry/potato → `produce`, frozen/ice cream → `frozen`, bread/bagel/tortilla → `bakery`, paper towel/detergent/trash bag → `household`, pasta/rice/sauce/cereal/soup → `pantry`, else `other`).
  - Normalize `normalized_ingredient` by stripping common promotional/size noise (e.g., `"16 oz"`, `"lb"`, `"selected varieties"`, `"family pack"`) and calling `canonicalize()`.
  - Deduplicate within the same store by `(store_slug, canonicalize(item_name))` and cap at `60` deals per store so circulars stay focused and fast.
  - Store compact `raw_payload` (`flyer_item_id`, `merchant_name`, `valid_from`, `valid_to`, `original_price`).
- **Resilient HTTP Execution:**
  - Use `httpx.AsyncClient(timeout=15.0)` (accept optional injectable `client` or `transport` in `__init__` for offline `MockTransport` tests!).
  - If an individual store request fails (network timeout, non-200 status, malformed JSON), log a warning and continue fetching remaining stores instead of failing the entire batch. Optionally expose `last_warnings: list[str]` (or a structured method) so the service can report per-store warnings cleanly to the user.

### 3.3 Config & Dependency Wiring (`config.py`, `deps.py`, `conftest.py`, `.env.example`, `infra/docker-compose.synology.yml`)
- Add `flyer_provider: Literal["stub", "flipp"] = "stub"` to `Settings` (default `"stub"` in dev/test; set `FLYER_PROVIDER=flipp` in `infra/docker-compose.synology.yml` and document in `.env.example`).
- Add `get_flyer_provider() -> FlyerProvider` and `FlyerProviderDep` in `backend/app/core/deps.py`.
- Override `get_flyer_provider` in `backend/tests/conftest.py` with a `StubFlyerProvider` fixture (and register `ExtractedDealsResult` default fixture in `StubLLMProvider` so LLM deal import tests work offline cleanly!).

---

## 4. Backend API Specification (`/api/v1/deals`)

Register router in `backend/app/main.py` at `/api/v1/deals` (`tags=["deals"]`). Every endpoint requires `CurrentContext` and enforces `household_id == ctx.household_id`.

### Week Calculation Helper
- `current_week_start(timezone_name: str, reference_date: date | None = None) -> date`:
  - Returns the **Sunday** starting the week containing `reference_date` (or today in `household.timezone`, falling back safely to `"America/New_York"` if timezone is invalid).
  - Example: Sunday `2026-12-06` → `2026-12-06`; Wednesday `2026-12-09` → `2026-12-06`.

### Endpoints

1. **`GET /api/v1/deals`** → `WeeklyDealsResponse`
   - Query params:
     - `week_start: date | None = None` *(defaults to household's current Sunday `week_start`)*
     - `store_id: UUID | None = None`
     - `category: Category | None = None`
     - `featured_only: bool = False`
     - `q: str | None = None` (case-insensitive substring search across `item_name` and `normalized_ingredient`)
   - Returns:
     - `week_start_date: date`
     - `deals: list[StoreDealOut]` (ordered by `is_featured DESC, store_id ASC, category ASC, item_name ASC`; each `StoreDealOut` includes `id`, `store_id`, `store_name`, `store_slug`, `week_start_date`, `valid_through`, `item_name`, `normalized_ingredient`, `sale_price_text`, `category`, `source_adapter`, `is_featured`, `created_at`, `updated_at`)
     - `last_refreshed_at: datetime | None` (max `updated_at` among `source_adapter="flipp"` deals for that week, if any)

2. **`POST /api/v1/deals/refresh`** → `DealRefreshResponse`
   - Accepts optional body `DealRefreshRequest`: `{week_start?: date, store_ids?: list[UUID], force?: bool = False}`.
   - Validates:
     - Household must have a non-empty `zip_code` (`400 Bad Request`: `"Set your household ZIP code in Settings before refreshing flyers."`).
     - Select target stores: if `store_ids` provided, verify every `store_id` belongs to `ctx.household_id` (`400` if cross-tenant); otherwise select all household stores where `supports_flyers == True`. If none exist, return `400 Bad Request` (`"Add at least one flyer-enabled store in Settings."`).
   - Caching rule: for each target store, if `force` is `False` and `store_deals` already has `"flipp"` rows for `(ctx.household_id, store_id, week_start_date)` created/updated within the last **6 days**, reuse cached deals for that store without calling `FlyerProvider` (`cached_stores` count).
   - For stores needing refresh: call `flyer_provider.fetch_weekly_deals(zip_code=household.zip_code, store_slugs=...)`, atomically replace ONLY prior `source_adapter="flipp"` rows for `(ctx.household_id, store_id, week_start_date)` (preserving `"manual"` and `"manual_llm"` rows AND preserving `is_featured=True` if a matching `normalized_ingredient` was previously starred by the user for that same store & week!).
   - Returns `{week_start_date, refreshed_count, cached_count, deals_stored, warnings: list[str]}`.

3. **`POST /api/v1/deals`** (`201`) → `StoreDealOut`
   - Manual single-deal quick-add (`DealCreateRequest`):
     - `store_id: UUID` *(MUST verify belongs to `ctx.household_id` via `verify_store_in_household` → `400` otherwise!)*
     - `item_name: str` (`min_length=1, max_length=240`)
     - `normalized_ingredient: str | None` *(auto-derived via `canonicalize(item_name)` if omitted)*
     - `sale_price_text: str` (`min_length=1, max_length=64`, default `"On Sale"`)
     - `category: Category = "other"`
     - `week_start_date: date | None` *(defaults to current Sunday)*
     - `valid_through: date | None`
     - `is_featured: bool = False`
   - Saves with `source_adapter = "manual"`.

4. **`POST /api/v1/deals/import-text`** (`201`) → `DealImportResponse` (`{week_start_date, created: list[StoreDealOut], skipped_count: int}`)
   - LLM-powered fallback circular importer (`DealTextImportRequest`):
     - `store_id: UUID` *(MUST verify belongs to `ctx.household_id` → `400` otherwise!)*
     - `raw_text: str` (`min_length=5, max_length=12000`)
     - `week_start_date: date | None` *(defaults to current Sunday)*
   - Calls `llm.complete_json(..., response_model=ExtractedDealsResult)` where `ExtractedDealsResult` contains `deals: list[ExtractedDeal]` (`item_name`, `normalized_ingredient`, `sale_price_text`, `category`, `valid_through?`; max 60 items).
   - Deduplicates against existing deals for `(ctx.household_id, store_id, week_start_date)` by `canonicalize(item_name)` so re-importing doesn't create duplicates.
   - Inserts new rows with `source_adapter = "manual_llm"`. If LLM fails with `LLMOutputError` or exception, returns clean `502 Bad Gateway` with a helpful message (*"Could not extract deals from flyer text; try pasting shorter deal lines or adding items manually."*).

5. **`PATCH /api/v1/deals/{deal_id}`** → `StoreDealOut` (`404` across tenants)
   - Partial update (`DealUpdateRequest`): supports toggling `is_featured`, editing `item_name`, `normalized_ingredient`, `sale_price_text`, `category`, `valid_through`.

6. **`DELETE /api/v1/deals/{deal_id}`** (`204`) → deletes single deal strictly scoped to `ctx.household_id` (`404` across tenants).

---

## 5. Frontend Requirements (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types` so every call uses generated `openapi-fetch` types!

### 5.1 Navigation & Routing (`App.tsx`, `AppShell.tsx`, `DashboardPage.tsx`)
- Add protected route `/deals` rendering `DealsPage`.
- Keep all 5 existing mobile bottom-nav items intact (preserves all existing Phase 0/1A/1B tests and keeps mobile bottom nav uncluttered); add **Deals** (`Tag` icon) to the desktop sidebar AND add a compact **Deals** shortcut button in the mobile top header + a **"Weekly Deals"** summary/link card on `DashboardPage`.

### 5.2 Weekly Deals Page (`/deals` — `frontend/src/pages/DealsPage.tsx`)
Clean, crisp Light/Dark layout matching `MealsPage` and `StaplesPage`:
- **Header & Primary Actions:**
  - Title: **"Weekly Store Deals"** + week badge (e.g., *"Week of Dec 6"* + subtle *"Last refreshed …"* timestamp if present).
  - Primary **"Refresh Flyers"** button (triggers `POST /api/v1/deals/refresh` with `force: true`; if household lacks ZIP code or flyer-enabled stores, shows a clear helpful inline notice linking to `/settings`).
  - Secondary **"Import Flyer Text"** button opening a clean modal: select Store dropdown, paste weekly ad text/email highlights, click **"Extract Deals"** (`POST /api/v1/deals/import-text`).
- **Quick Manual Add Bar:**
  - Inline compact form: Store dropdown, Item name (`placeholder="e.g. Chicken thighs"`), Price (`placeholder="$1.99/lb"`), Category dropdown, **Add Deal** button.
- **Filter Controls:**
  - Store filter chips (`All Stores` + each configured household store).
  - Category filter dropdown (`All categories` + 8 categories).
  - Search input (`q`) + **"Starred Only"** toggle button.
- **Deals Display:**
  - Non-blocking warning banner if the last refresh returned any `warnings`.
  - Clean responsive deal cards/rows grouped or tagged by store, showing:
    - Item name + subtle normalized ingredient hint if different
    - Prominent emerald sale price pill (`$3.99/lb`)
    - Store pill, category badge, optional valid-through date, source tag (`Flipp` / `AI Import` / `Manual`)
    - **Star / Feature** icon button (`PATCH /api/v1/deals/{id}` toggling `is_featured` with clear active amber/gold highlight and accessible `aria-pressed` / `aria-label`)
    - **Delete** icon button (`DELETE /api/v1/deals/{id}`)
  - Friendly empty state prompting the user to click **Refresh Flyers** or **Import Flyer Text**.

---

## 6. Required Tests

### Backend (`backend/tests/test_deals.py` + additions to `test_adapters.py`)
Must run 100% offline with `StubFlyerProvider`, `StubLLMProvider`, and `httpx.MockTransport` (zero live Flipp or LLM calls!):
1. **`FlippFlyerAdapter` unit tests (`test_adapters.py`):**
   - `parse_flipp_items` parses realistic recorded Flipp JSON fixtures for Hannaford, Aldi, Market Basket, and Shaw's: filters out unrelated merchants, formats prices (`current_price`, `pre_price_text`/`post_price_text`, missing price fallback), parses `valid_to`, assigns categories, normalizes ingredients, and dedupes duplicates.
   - `FlippFlyerAdapter.fetch_weekly_deals` with `httpx.MockTransport`: handles one store returning HTTP 500 gracefully while still returning deals from the other store and recording a warning.
2. **Deals API & Caching (`test_deals.py`):**
   - `POST /api/v1/deals/refresh` rejects household missing `zip_code` (`400`) and household with no flyer-enabled stores (`400`).
   - `POST /api/v1/deals/refresh` fetches deals via `StubFlyerProvider`, stores rows in `store_deals`, and returns cached results on a second non-forced call without re-calling the provider.
   - Forced refresh (`force=True`) replaces prior `source_adapter="flipp"` rows, **preserves** `"manual"` and `"manual_llm"` rows, and **preserves** `is_featured=True` on starred items that still appear in the refreshed flyer!
   - `POST /api/v1/deals` manual quick-add creates deal with `source_adapter="manual"`.
   - `POST /api/v1/deals/import-text` calls `StubLLMProvider` (`ExtractedDealsResult`), stores `"manual_llm"` rows, dedupes re-imports (`skipped_count`), and returns `502` gracefully if LLM fails.
   - `GET /api/v1/deals` filtering by `store_id`, `category`, `featured_only`, `q`, and `week_start`.
   - `PATCH /api/v1/deals/{id}` toggles `is_featured` and edits price/item; `DELETE /api/v1/deals/{id}` deletes row.
3. **Multi-tenant isolation (MANDATORY):**
   - Household B cannot list, patch (`404`), or delete (`404`) Household A's deals.
   - Household B cannot refresh, manually add, or import-text deals referencing Household A's `store_id` (`400`).
4. Alembic `upgrade head` → `downgrade -1` (`0003`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/deals.test.tsx`)
1. Renders `/deals`, clicks **Refresh Flyers**, displays returned deals and store badges.
2. Uses **Import Flyer Text** modal to submit circular text and render extracted deals.
3. Adds a manual deal, toggles **Star / Feature**, filters by store / starred-only, and deletes a deal.
4. Shows helpful settings prompt when household has no `zip_code` configured.
5. All existing Phase 0, 1A, and 1B tests remain green.

---

## 7. Acceptance Criteria

1. Alembic `0004_store_deals.py` upgrades and downgrades cleanly against PostgreSQL 16; `app.deals.models` is imported in `backend/alembic/env.py` and `Base.metadata`.
2. `FlippFlyerAdapter` cleanly implements `FlyerProvider` with Southern Maine store alias matching (Hannaford, Aldi, Market Basket, Shaw's, Costco, Target, Walmart), price/date/category parsing, and resilient per-store error handling.
3. Weekly caching prevents unnecessary Flipp calls while preserving manual/LLM-imported deals and starred items across refreshes.
4. Manual quick-add and LLM circular text import (`POST /api/v1/deals/import-text`) work end-to-end as resilient fallbacks.
5. Strict multi-tenant isolation is verified across all deal endpoints and cross-tenant `store_id` references.
6. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated and pass CI drift checks.
7. Every backend and frontend quality gate in `AGENTS.md` passes with zero errors.
