# Spec: Phase 2D — Resilient Backend Recipe Discovery & Household Product Memory

> **Spec ID:** `PHASE-2D`  
> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-2d-discovery-resilience-and-product-memory`  
> **Recommended Devin Model:** Lite *(well-scoped Alembic migration, discovery fallback/cooldown logic, household product memory CRUD + shopping integration, and thin UI touchpoints)*  
> **Prerequisites:** Phase 2 (`2A`–`2C`) merged (`main` at Alembic `0010`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/03-phased-roadmap.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0012-selective-retailer-integrations-and-product-memory.md`

---

## 1. Objective

Implement the post-Phase-2 backend polish and Household Product Memory defined in **ADR-0012**:
1. **Resilient Backend-First Autonomous Recipe Discovery (`backend/app/planner/engine.py` + `backend/app/adapters/recipes/`):**
   - Stop aborting autonomous scraping after only the first 2 SearXNG candidates (`results[:2]`): request up to 6 results per query and walk up to 6 fetch attempts until **2–3 clean Schema.org scrapes succeed**.
   - Persist a lightweight global `recipe_domain_cooldowns` table (bare lowercase hostnames only—zero tenant/PII data) so domains returning `401`/`403`/`406`/`429`/`451` enter a **7-day cooldown** and are automatically skipped during autonomous Stage 2 discovery (while never blocking explicit user-pasted recipe URLs!).
2. **Household Product Memory (`household_product_links` + `/api/v1/product-links`):**
   - Store recurring `(household_id, canonical_name, store_id?) -> (product_url, product_label, notes)` mappings so **both** recipe ingredients (e.g., `"baby potatoes"` → *The Little Potato Co. Little Duos 3 lb Bag*) and recurring staples (e.g., `"peanut butter"`) automatically resolve to a household's exact preferred product URL across all future shopping lists.
   - Expose clean CRUD endpoints (`/api/v1/product-links`), integrate automatic resolution into shopping list generation/add/store-change, and provide minimal, Warm Kitchen web UI controls directly in `/shopping` and `/settings` (no browser extension required).
3. **Phase 2 Audit Hygiene Cleanups:**
   - Guard `_taste_mix()` in `backend/app/insights/service.py` against empty/whitespace-only tags.
   - Add `npm run lint` to the `extension` job in `.github/workflows/ci.yml`.

### Explicit Non-Goals (Out of Scope for Phase 2D)
- Do **NOT** implement Instacart Developer Platform (IDP) cart integration yet (slated for Phase 3D).
- Do **NOT** add custom retailer catalog scrapers or Chrome extension DOM cart-injection automation (explicitly rejected by `ADR-0012`).
- Do **NOT** redesign `/shopping` or `/settings` beyond the minimal inline product-link control and Saved Store Products card specified below (a dedicated UX review follows Phase 3).
- Do **NOT** implement Phase 3 features (household member profiles, kitchen appliances, day-of-week schedules, or breakfast/lunch rotation).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0011_product_memory_and_domain_cooldowns.py`
- `revision = "0011"`, `down_revision = "0010"`.
- Ensure all new SQLAlchemy models are registered on `Base.metadata` and imported in `backend/alembic/env.py`.
- `upgrade()`:
  1. Create table **`household_product_links`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/shopping/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `canonical_name`: `String(160)`, not null
     - `store_id`: `UUID`, FK → `household_stores.id` (`ON DELETE SET NULL`), nullable, indexed *(null = household default across any store; non-null = store-specific product link)*
     - `product_url`: `String(512)`, not null
     - `product_label`: `String(200)`, nullable *(human-friendly label, e.g. `"Little Potato Co. Little Duos 3 lb Bag"`)*
     - `notes`: `String(300)`, nullable
     - `created_at`, `updated_at`: timezone-aware timestamps
     - **Partial unique indexes:**
       - `uq_product_links_household_canonical_store` (`unique=True`) on `(household_id, canonical_name, store_id)` `WHERE store_id IS NOT NULL`
       - `uq_product_links_household_canonical_default` (`unique=True`) on `(household_id, canonical_name)` `WHERE store_id IS NULL`
     - Composite lookup index `ix_product_links_household_canonical` on `(household_id, canonical_name)`.
  2. Add nullable column **`preferred_product_label: String(200)`** to **`shopping_list_items`** (`backend/app/shopping/models.py`).
  3. **Safe data backfill:** Copy existing non-empty `pantry_staples.preferred_product_url` rows into `household_product_links` (`store_id = default_store_id`, `product_url = btrim(preferred_product_url)`) using `gen_random_uuid()` and `ON CONFLICT DO NOTHING` so existing saved staple links immediately participate in Household Product Memory.
  4. Create table **`recipe_domain_cooldowns`** (global operational scrape-health cache in `backend/app/planner/models.py` — **intentionally non-tenant**; stores ONLY bare normalized public hostnames and HTTP status codes, never full URLs, query parameters, or household/user IDs):
     - `domain`: `String(255)`, primary key *(lowercase hostname without leading `www.`)*
     - `last_status_code`: `Integer`, nullable
     - `failure_count`: `Integer`, not null, server default `'1'`
     - `blocked_until`: `DateTime(timezone=True)`, not null, indexed
     - `updated_at`: `DateTime(timezone=True)`, not null, server default `now()`
- `downgrade()`:
  - Drop `recipe_domain_cooldowns`, drop `preferred_product_label` from `shopping_list_items`, and drop `household_product_links` (indexes included).
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Typed Fetch Error (`backend/app/adapters/recipes/`)
- In `backend/app/adapters/recipes/base.py`, add:
  ```python
  class RecipeFetchError(ValueError):
      def __init__(
          self,
          message: str,
          *,
          status_code: int | None = None,
          is_transient: bool = False,
      ) -> None:
          super().__init__(message)
          self.status_code = status_code
          self.is_transient = is_transient
  ```
  *(Subclassing `ValueError` keeps 100% backward compatibility with all existing callers and tests.)*
- In `backend/app/adapters/recipes/http_fetcher.py`:
  - Raise `RecipeFetchError(f"Recipe fetch failed with status {response.status_code}", status_code=response.status_code, is_transient=(response.status_code >= 500))` whenever `response.status_code >= 400`.
  - Wrap `httpx.TimeoutException`, `TimeoutError`, and `httpx.ConnectError` inside `fetch()` into `RecipeFetchError("Recipe host timed out or could not be reached", status_code=None, is_transient=True)` so callers classify transient network failures cleanly.

### 3.2 Resilient Autonomous Recipe Discovery & Domain Cooldowns (`backend/app/planner/engine.py`)
1. Add helper `normalize_domain(url: str) -> str | None`:
   - Parse with `urlparse(url).hostname`, lowercase, strip trailing `.`, strip leading `www.`. Return `None` if invalid.
2. Cooldown constants:
   - `WAF_BLOCK_STATUS_CODES = {401, 403, 406, 429, 451}`
   - `DOMAIN_BLOCK_COOLDOWN = timedelta(days=7)`
   - `DOMAIN_TRANSIENT_COOLDOWN = timedelta(hours=6)`
   - `MAX_DISCOVERY_FETCH_ATTEMPTS = 6`
3. Clean scrape helper `_is_clean_scrape(scraped: ScrapedRecipe) -> bool`:
   - Returns `True` when `bool(scraped.title and scraped.title.strip())` AND (`len(scraped.raw_ingredients) >= 2` OR `bool(scraped.fallback_text and len(scraped.fallback_text.strip()) >= 200)`).
4. Update `discover_recipes(...)` in `backend/app/planner/engine.py`:
   - Accept optional keyword parameter `db: AsyncSession | None = None` (default `None` so existing unit tests calling `discover_recipes` without a DB session continue passing). Pass `db=db` from both `generate_plan()` and `reroll_slot()`.
   - Request `max_results=6` per query (up to 2 queries → up to ~12 deduplicated candidate URLs).
   - When `db is not None`, load currently active blocked domains (`RecipeDomainCooldown.blocked_until > now`) for the candidate domains in a single `IN (...)` query.
   - Split candidate `results` into `open_candidates` (not in active cooldown) and `cooled_candidates` (in active cooldown).
   - Walk `open_candidates` sequentially up to `MAX_DISCOVERY_FETCH_ATTEMPTS = 6` attempts, stopping early once `clean_count >= target_scrapes` where `target_scrapes = min(3, max(2, desired_new))`:
     - On success: store `scraped[result.url] = recipe`. If `_is_clean_scrape(recipe)`: increment `clean_count`, and when `db is not None` delete any existing `RecipeDomainCooldown` row for that domain.
     - On failure:
       - If `isinstance(exc, RecipeFetchError)` and `exc.status_code in WAF_BLOCK_STATUS_CODES`: upsert `RecipeDomainCooldown` (`blocked_until = now + DOMAIN_BLOCK_COOLDOWN`, `last_status_code = exc.status_code`, increment `failure_count`, `updated_at = now`).
       - Else if `isinstance(exc, RecipeFetchError)` and `exc.is_transient`, or `isinstance(exc, (TimeoutError, httpx.HTTPError))`: upsert `RecipeDomainCooldown` (`blocked_until = now + DOMAIN_TRANSIENT_COOLDOWN`, `last_status_code = getattr(exc, "status_code", None)`, increment `failure_count`, `updated_at = now`).
       - Never fail the whole meal plan generation if a cooldown write fails; log warning and continue.
   - Ordering for Stage 3 LLM prompt:
     - Prefer `open_candidates` (omit `cooled_candidates` from `DiscoveryContext.results` when at least 1 open candidate exists; fall back to all `results` only if *every* search result was in cooldown so planning never starves).
     - Sort `DiscoveryContext.results` so entries present in `scraped` (clean scrapes first, then partial scrapes, then unscraped snippets) appear at the **top** of `_discovery_prompt_lines()`.
   - **Important Invariant:** Direct user recipe intake (`POST /api/v1/meals` / `backend/app/meals/enrichment.py`) MUST NOT consult `recipe_domain_cooldowns`—explicit user-pasted URLs always attempt a live fetch.

### 3.3 Household Product Memory API & Shopping List Integration (`backend/app/shopping/`)
1. **Schemas (`backend/app/shopping/schemas.py`):**
   - Add `preferred_product_label: str | None = None` to `ShoppingListItemOut`.
   - Extend `SaveProductLinkRequest`:
     - `preferred_product_url: str = Field(max_length=512)` *(existing `https://` validator preserved)*
     - `product_label: str | None = Field(default=None, max_length=200)`
     - `notes: str | None = Field(default=None, max_length=300)`
     - `mark_in_cart: bool = True` *(existing default preserved for Chrome extension compatibility)*
     - `save_to_staple: bool = True` *(existing default preserved)*
     - `save_to_household: bool = True` *(new default `True`)*
   - Add Household Product Memory schemas:
     - `ProductLinkUpsertRequest`:
       - `item_name: str = Field(min_length=1, max_length=160)` *(canonicalized via `canonicalize(item_name)` on save)*
       - `store_id: uuid.UUID | None = None`
       - `product_url: str = Field(max_length=512)` *(same strict `https://` validator as `SaveProductLinkRequest`)*
       - `product_label: str | None = Field(default=None, max_length=200)`
       - `notes: str | None = Field(default=None, max_length=300)`
       - `sync_staples: bool = True`
     - `ProductLinkOut`:
       - `id: uuid.UUID`
       - `canonical_name: str`
       - `store_id: uuid.UUID | None`
       - `store_name: str | None`
       - `store_slug: str | None`
       - `product_url: str`
       - `product_label: str | None`
       - `notes: str | None`
       - `created_at: datetime`
       - `updated_at: datetime`
2. **Product Links Router (`backend/app/shopping/product_links.py`, mounted in `backend/app/main.py` at `/api/v1/product-links`):**
   - `GET /api/v1/product-links` (query params: `store_id: uuid.UUID | None = None`, `search: str | None = None`) → returns `list[ProductLinkOut]` strictly scoped to `ctx.household_id`, ordered by `canonical_name ASC, store_id NULLS LAST`.
   - `PUT /api/v1/product-links` (`ProductLinkUpsertRequest`) → returns `ProductLinkOut`:
     - Validates `store_id` belongs to `ctx.household_id` when provided (`verify_store_in_household`).
     - Normalizes `canonical = canonicalize(data.item_name)`; rejects empty canonical name with `422`.
     - Upserts existing `(ctx.household_id, canonical, data.store_id)` row (handling `store_id is None` via `.is_(None)`) or inserts a new `HouseholdProductLink`.
     - When `data.sync_staples` is `True`, updates `PantryStaple.preferred_product_url` for matching household staples (`canonical_name == canonical`, and if `store_id` is set, matching `default_store_id == store_id` or `default_store_id IS NULL`).
   - `DELETE /api/v1/product-links/{link_id}` → tenant-scoped delete (`204 No Content`, `404` if not found in household).
3. **Shopping List Automatic Resolution (`backend/app/shopping/router.py`):**
   - Helper `resolve_household_product_link(links_by_key, canonical_name, store_id) -> tuple[str | None, str | None]`:
     - First check `(canonical_name, store_id)` when `store_id is not None`.
     - Fallback to `(canonical_name, None)` (household default).
     - Return `(product_url, product_label)` or `(None, None)`.
   - In **`POST /api/v1/shopping-lists/generate`**:
     - Load all `HouseholdProductLink` rows for `ctx.household_id` in one query.
     - For every aggregated item (meal ingredients AND staples!), resolve `(link_url, link_label)` using the item's resolved `store_id`.
     - Set `preferred_product_url = link_url or item.preferred_product_url or old_preferred_product_url`.
     - Set `preferred_product_label = link_label if link_url else old_preferred_product_label`.
   - In **`POST /api/v1/shopping-lists/{list_id}/items`** (manual item add):
     - Auto-resolve `(link_url, link_label)` from `household_product_links` for `(canonical_name, data.store_id)` and populate `preferred_product_url` / `preferred_product_label` immediately.
   - In **`PATCH /api/v1/shopping-lists/{list_id}/items/{item_id}`**:
     - Whenever `store_id` or `display_name` changes, re-resolve `(link_url, link_label)` from `household_product_links` for the updated `(row.canonical_name, row.store_id)` so store-specific links stay accurate (and switching away from Hannaford to Aldi does not leave a Hannaford URL attached unless Aldi or default has one).
   - In **`POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link`**:
     - Persist `row.preferred_product_url = data.preferred_product_url` and `row.preferred_product_label = data.product_label` (stripped or `None`).
     - When `data.save_to_household` is `True`, upsert `(ctx.household_id, row.canonical_name, row.store_id)` in `household_product_links` (preserving existing `product_label`/`notes` if omitted in request, or updating when provided).
     - Keep `data.mark_in_cart` and `data.save_to_staple` working identically to Phase 2A.
   - Add **`DELETE /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link`** (optional query `remove_from_household: bool = False`):
     - Clears `preferred_product_url` and `preferred_product_label` on the item (`200 OK` returning updated `ShoppingListItemOut`).
     - When `remove_from_household=True`, also deletes the matching `(ctx.household_id, row.canonical_name, row.store_id)` row in `household_product_links`.
4. **Staples Consistency (`backend/app/staples/service.py`):**
   - When a staple is created or updated with a non-empty `https://` `preferred_product_url`, upsert the corresponding `(ctx.household_id, staple.canonical_name, staple.default_store_id)` row in `household_product_links` so staples and Household Product Memory never drift out of sync.

### 3.4 Phase 2 Audit Cleanups
- **`backend/app/insights/service.py` (`_taste_mix`):** Strip and skip empty strings before incrementing `proteins` and `cuisines` counters (`cleaned = str(value).strip().lower(); if cleaned: ...`).
- **`.github/workflows/ci.yml`:** Add `- run: npm run lint` before `npm run typecheck` inside the `extension` job.

---

## 4. Minimal Frontend Specification (`frontend/`)

Keep UI changes lightweight, responsive, and faithful to the Warm Kitchen Editorial tokens (`ADR-0010`).

1. **OpenAPI & Type Sync:**
   - Export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
2. **Shopping List Inline Product Memory (`frontend/src/pages/ShoppingPage.tsx`):**
   - When `item.preferred_product_url` is present:
     - Render the primary external link with a star indicator (`★ Open Saved Product`, or `★ Saved` on small screens) instead of `Search <item> on <store>`.
     - Display `item.preferred_product_label` subtly underneath/inline when present (e.g., `★ Little Potato Co. Little Duos 3 lb Bag`).
   - Add a subtle secondary action button on each item row (`Link product` when none is saved, `Edit link` when one is saved) that toggles a compact inline form right inside the row:
     - Input: `Product URL (https://...)` (prefilled with `item.preferred_product_url ?? ''`)
     - Input: `Product name / size (optional)` (prefilled with `item.preferred_product_label ?? ''`)
     - Primary button: `Save for future weeks` → calls `POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link` with `{ preferred_product_url, product_label, mark_in_cart: false, save_to_household: true, save_to_staple: true }`.
     - If already linked, secondary destructive button: `Remove link` → calls `DELETE /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link?remove_from_household=true`.
3. **Saved Store Products Manager (`frontend/src/pages/SettingsPage.tsx`):**
   - Add a compact **"Saved Store Products"** card powered by `GET / PUT / DELETE /api/v1/product-links`:
     - Brief helper text: *"Save exact product pages for items you buy regularly (like peanut butter or baby potatoes) so future shopping lists link straight to them—especially helpful for Hannaford To Go."*
     - Quick-add form: `Item name` (e.g., `Peanut butter`), `Store` dropdown (`Any store` or household stores), `Product URL (https://...)`, `Product label (optional)`, and `Save Product`.
     - Compact list of saved links showing `StoreEmblem` (or `"Any store"`), `canonical_name`, optional `product_label`, clickable `Open` link, and `Delete` button.

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** with zero live network calls.

### Backend (`pytest -q`)
1. **Resilient Discovery & Domain Cooldowns:**
   - When the first 2 SearXNG results return `RecipeFetchError(..., status_code=403)` and results #3 and #4 succeed with clean Schema.org recipes, `discover_recipes()` walks past the failures and returns both clean scrapes, prioritized at the top of `_discovery_prompt_lines()`.
   - A `403` failure persists a `recipe_domain_cooldowns` row with `blocked_until` ~7 days in the future (and bare normalized domain without `www.`).
   - A subsequent `discover_recipes()` run automatically skips URLs from that cooled-down domain without invoking `recipe_fetcher.fetch()` on them.
   - A transient `503`/timeout records a ~6-hour cooldown; an expired cooldown row is retried and cleared upon a clean scrape.
   - Direct user URL intake (`POST /api/v1/meals` / `enrich_meal_by_id`) is **never** skipped even if that domain is present in `recipe_domain_cooldowns`.
2. **Household Product Memory:**
   - Saving a product link via `POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link` (with `save_to_household=True`) persists a `household_product_links` row and automatically populates `preferred_product_url` + `preferred_product_label` when a brand-new shopping list is generated for a **future week** containing that **recipe ingredient** (not only staples!).
   - Store-specific match `(canonical_name, store_id)` takes precedence over household default `(canonical_name, None)`.
   - Switching an item's store via `PATCH /api/v1/shopping-lists/{list_id}/items/{item_id}` re-resolves the product link for the newly selected store (and clears a mismatched store's URL when no link exists for the new store).
   - Manual item add (`POST /api/v1/shopping-lists/{list_id}/items`) auto-attaches a matching household product link.
   - `GET / PUT / DELETE /api/v1/product-links` enforce strict `household_id` multi-tenant isolation (Household B cannot read, overwrite, or delete Household A's links) and reject non-`https://` URLs with `422`.
   - `DELETE /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link?remove_from_household=true` clears both the item and the household link.
3. **Insights Cleanup:**
   - `_taste_mix()` ignores empty/whitespace strings in `tags["proteins"]` and `tags["cuisines"]`.
4. **Alembic Migration:**
   - `alembic upgrade head`, `alembic downgrade -1`, `alembic upgrade head` pass cleanly against PostgreSQL, including backfill from `pantry_staples.preferred_product_url`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- Unit test verifying `ShoppingPage` shows `★ Open Saved Product` + label when `preferred_product_url` is set, and submits the inline `Link product` form to `/product-link` with `mark_in_cart: false, save_to_household: true`.
- Unit test verifying `SettingsPage` renders and adds/deletes entries in the **Saved Store Products** card via `/api/v1/product-links`.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI export matches `frontend/src/api/openapi.json`.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` (and `npm run lint` added to `.github/workflows/ci.yml`).
