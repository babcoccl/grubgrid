# Spec: Phase 4B — Free Copyright-Safe Meal Photography (`ImageProvider` + Pixabay Cache)

> **Spec ID:** `PHASE-4B`  
> **Status:** Ready for Devin.ai *(run after `PHASE-4A` merges to `main`)*  
> **Target Branch:** `feat/phase-4b-pixabay-meal-photography`  
> **Recommended Devin Model:** Lite *(clean adapter boundary, local `StorageProvider` caching, background fetch hook, and subtle card photo headers)*  
> **Prerequisites:** `PHASE-4A` merged (`main` at Alembic `0017`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

---

## 1. Objective

Replace generic meal icons on Dinner cards and Recipe cards with crisp, appetizing, **commercial/SaaS-safe food photography** powered by **Pixabay** and cached locally via `StorageProvider` (`ADR-0015`):
1. **`ImageProvider` Adapter Boundary (`backend/app/adapters/images/`):**
   - Define `ImageProvider` protocol (`search_food_image(query: str) -> ImageCandidate | None`), `PixabayImageAdapter` (using `PIXABAY_API_KEY`, `category=food`, `image_type=photo`, `orientation=horizontal`, `safesearch=true`), and `StubImageProvider` for 100% offline tests.
   - Feature-flagged gracefully: when `PIXABAY_API_KEY` is unset, SupperGrid cleanly falls back to existing Warm Kitchen `mealVisual` icons with zero errors!
2. **Cache Once Per Meal in `StorageProvider`:**
   - Download the matched web-sized thumbnail (`<= 1 MB`, validating `image/jpeg` / `image/png` / `image/webp` content type and SSRF-safe public URL validation!) **once** during meal enrichment (or on-demand `"Refresh photo"` click) and save it under `StorageProvider` (`meals/{household_id}/{meal_id}.{ext}` — DS920+ `suppergrid_storage` volume now, S3 in Phase 6!).
   - Serve cached photos via authenticated endpoint `GET /api/v1/meals/{meal_id}/image` (with `Cache-Control: private, max-age=86400` and strict `household_id` scoping!) so zero third-party hotlinking occurs and Pixabay API quota is barely touched.
3. **Clean Visual Integration (`WeeklyPlanSection.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`):**
   - Show a compact, subtle horizontal food thumbnail banner (`h-28` on Meals / `h-24` on This Week, `object-cover`) when `has_image` is true, falling back cleanly to the existing icon badge when no photo is cached—plus a quiet `"Change / Refresh photo"` or `"Upload photo"` option on `MealDetailPage`!

### Explicit Non-Goals (Out of Scope for Phase 4B)
- Do **NOT** scrape or hotlink food-blog `og:image` photos (copyright risk for public SaaS).
- Do **NOT** require Unsplash mandatory per-card photographer attribution overlays (Pixabay requires zero attribution).
- Do **NOT** make live Pixabay HTTP requests inside `pytest`.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0018_meal_image_cache_fields.py`
- `revision = "0018"`, `down_revision = "0017"`.
- `upgrade()`:
  - Add columns to **`meals`** (`backend/app/meals/models.py`):
    - `image_storage_key: String(255)`, nullable *(e.g., `"meals/{household_id}/{meal_id}.jpg"` inside `StorageProvider`)*
    - `image_content_type: String(64)`, nullable *(e.g., `"image/jpeg"`)*
    - `image_source: String(32)`, nullable *(`"pixabay"` | `"upload"` | `None`)*
    - `image_source_id: String(64)`, nullable *(Pixabay image ID so `"Try another photo"` avoids repeating the exact same stock photo!)*
- `downgrade()`:
  - Drop `image_source_id`, `image_source`, `image_content_type`, and `image_storage_key` from `meals`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Configuration & `ImageProvider` (`backend/app/core/config.py`, `backend/app/adapters/images/`)
1. **Settings (`backend/app/core/config.py`, `.env.example`, `infra/docker-compose.synology.yml`):**
   - Add `image_provider: Literal["stub", "pixabay"] = "pixabay"` and `pixabay_api_key: str | None = None` (with empty-to-None validator, helper property `pixabay_configured -> bool`).
   - Wire `PIXABAY_API_KEY: ${PIXABAY_API_KEY:-}` into `infra/docker-compose.synology.yml` and `.env.example`.
2. **Adapter (`backend/app/adapters/images/{__init__,base,pixabay,stub}.py`):**
   - `ImageCandidate(BaseModel)`: `provider: Literal["pixabay"]`, `source_id: str`, `image_url: str`, `page_url: str | None = None`.
   - `PixabayImageAdapter`:
     - Calls `GET https://pixabay.com/api/` with `key`, `q=<cleaned dish query>`, `category="food"`, `image_type="photo"`, `orientation="horizontal"`, `safesearch="true"`, `per_page=8`.
     - Accepts optional `exclude_source_ids: set[str]` so clicking `"Try another photo"` cycles to a fresh result!
     - Cleans query string intelligently (strips filler words like `"easy"`, `"quick"`, `"weeknight"`, `"family"`, `"high protein"`, `"classic"`, `"sheet pan"` so `"Sheet-Pan Chicken & Broccoli"` searches `"chicken broccoli"` and hits rich food photography!).
     - If specific dish query returns 0 hits, falls back once to main protein + cuisine/dish keyword (e.g., `"roasted chicken dinner"`).
     - Includes `download_image(url: str) -> tuple[bytes, str]` enforcing SSRF-safe public URL validation (`validate_public_http_url`), `<= 1.5 MB` max bytes, and allowed image MIME types (`image/jpeg`, `image/png`, `image/webp`).
     - Never logs `pixabay_api_key`!
   - `StubImageProvider` for offline tests (`app_env == "test"`).
3. **StorageProvider Wiring (`backend/app/core/deps.py`):**
   - Wire `get_image_provider()` (`ImageProviderDep`) and `get_storage_provider()` (`StorageProviderDep` backed by `LocalStorageAdapter(settings.storage_local_path)` in dev/prod and `StubStorageProvider` in tests).

### 3.2 Meal Image Endpoints & Automatic Enrichment Hook (`backend/app/meals/`)
1. **Schemas (`backend/app/meals/schemas.py` & `backend/app/planner/schemas.py`):**
   - Add `image_url: str | None = None` *(computed relative API URL `f"/api/v1/meals/{meal.id}/image?v={meal.image_source_id or '1'}"` when `meal.image_storage_key` is set, else `None`)* and `image_source: str | None = None` to `MealSummaryOut`, `MealDetailOut`, and `PlanSlotMealOut`.
2. **Endpoints (`backend/app/meals/router.py`):**
   - **`GET /api/v1/meals/{meal_id}/image`:** Strictly scoped to `ctx.household_id` (`404` if meal not found or no cached image). Reads bytes from `StorageProvider` and returns `Response(content=data, media_type=meal.image_content_type or "image/jpeg", headers={"Cache-Control": "private, max-age=86400"})`.
   - **`POST /api/v1/meals/{meal_id}/refresh-image`:** Tenant-scoped. Uses `ImageProvider` (excluding current `meal.image_source_id` so clicking cycles to a different photo!), downloads & caches into `StorageProvider` (deleting superseded key if extension changed), updates `meal`, and returns `MealDetailOut`. Returns `503` cleanly if `PIXABAY_API_KEY` is not configured.
   - **`POST /api/v1/meals/{meal_id}/upload-image`:** Multipart upload (`<= 3 MB`, JPEG/PNG/WebP), validates magic bytes / decodes & downscales via Pillow (`max 1200×800`, strips EXIF metadata, encodes clean JPEG!), stores in `StorageProvider` (`image_source="upload"`), and returns `MealDetailOut`.
   - **`DELETE /api/v1/meals/{meal_id}/image`:** Clears cached image from `StorageProvider` and DB (`204 No Content`).
3. **Automatic Fetch During `_enrich_meal_task()` (`backend/app/meals/enrichment.py`):**
   - When `image_provider` is configured and `meal.image_storage_key is None`, fetch and cache a Pixabay photo best-effort at the end of enrichment (wrapped in `try/except` with 6s timeout so image failures NEVER fail meal enrichment!).
   - Clean up stored image key from `StorageProvider` when a meal is deleted (`delete_meal()`).

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Card Photo Banners (`WeeklyPlanSection.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`):**
   - Build a tiny reusable `MealPhoto` component that resolves `apiBaseUrl + meal.image_url` (using authenticated cookies, with clean `onError` fallback back to `mealVisual` icon if unavailable!).
   - **This Week (`WeeklyPlanSection.tsx`):** When `meal.image_url` is set, display a sleek compact horizontal thumbnail (`h-24 w-full rounded-xl object-cover`) right beneath the day/time header (matching height cleanly across cards; keep icon fallback when unset!).
   - **Meals (`MealsPage.tsx`):** Sleek `h-28 w-full rounded-t-2xl object-cover` banner on cards with cached photos.
   - **Meal Detail (`MealDetailPage.tsx`):** Crisp hero photo (`h-48 sm:h-56 w-full rounded-2xl object-cover`) with quiet secondary controls in the photo corner/header: **`Try another photo`** (`POST /refresh-image`), **`Upload photo`** (`POST /upload-image`), and **`Remove`** (`DELETE /image`).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** (zero live Pixabay calls in `pytest`).

### Backend (`pytest -q`)
1. **`PixabayImageAdapter` Unit Tests (`httpx.MockTransport`):** Cleans dish query (`"Sheet-Pan Chicken & Broccoli"` → `"chicken broccoli"`), respects `exclude_source_ids`, rejects oversized/non-image downloads, and never leaks `PIXABAY_API_KEY`.
2. **Caching & Tenant Isolation:**
   - `POST /api/v1/meals/{id}/refresh-image` caches image bytes in `StorageProvider` and returns `image_url`; `GET /api/v1/meals/{id}/image` serves cached bytes to Household A and returns `404` to Household B!
   - `POST /api/v1/meals/{id}/upload-image` accepts valid JPEG/PNG, strips EXIF/resizes via Pillow, rejects non-image payloads (`400`/`422`) and oversized uploads (`413`).
   - `DELETE /api/v1/meals/{id}` cleans up the stored image key.
   - Enrichment succeeds cleanly even when `image_provider` is unconfigured or raises a timeout.
3. **Alembic Migration `0018`:** Upgrades and downgrades cleanly (`0017` <-> `0018`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `WeeklyPlanSection` & `MealDetailPage` tests verify cached `image_url` renders the meal photo cleanly, falls back cleanly when `image_url` is null, and wires `Try another photo` to `/refresh-image`.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
