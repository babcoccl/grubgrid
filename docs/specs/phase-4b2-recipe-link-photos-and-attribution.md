# Spec: Phase 4B-2 — Linked Recipe Photos with Attribution, Pixabay Removal & Pipeline Polish

> **Spec ID:** `PHASE-4B2`  
> **Status:** Ready for Devin.ai *(run on current `main` after `HARDEN-3`)*  
> **Target Branch:** `feat/phase-4b2-recipe-link-photos`  
> **Recommended Devin Model:** Lite *(clean adapter swap, tiny 2-column migration, well-scoped enrichment/router/UI updates, 100% offline tests)*  
> **Prerequisites:** `HARDEN-3` (`7f17713`) merged (`main` at Alembic `0018`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`, `docs/adr/0016-linked-recipe-thumbnails-and-future-ai-imagery.md`

---

## 1. Objective

Replace inaccurate Pixabay stock-photo matching with **cached preview thumbnails extracted from linked food-blog recipes** (with clickable source attribution) and remove Pixabay completely from the codebase (`ADR-0016`):

1. **Remove Pixabay Completely:**
   - Delete `backend/app/adapters/images/pixabay.py`, `PIXABAY_API_KEY`, `pixabay_configured`, and all Pixabay references from config, `.env.example`, `infra/docker-compose.synology.yml`, logging comments, and tests.
   - Never fall back to stock-photo search; when no recipe photo is available, cards cleanly fall back to SupperGrid's Warm Kitchen editorial icons (`ADR-0010`).
2. **Extract & Cache Linked Recipe Thumbnails (`RecipeLinkImageAdapter` + `ScrapedRecipe.image_url`):**
   - Extract `image_url` from Schema.org JSON-LD (`scraper.image()`) with `<meta property="og:image">` / `twitter:image` fallback inside `HttpRecipeFetcher` (`parse_recipe_html`).
   - Source priority per meal:
     1. **Direct `meal.source_url`** (URL-imported or Stage 2 AI-discovered recipe) → `image_source = "recipe_source"`, attributed as **`Photo · <domain>`**.
     2. **Linked `meal.reference_recipes`** (for casual text meals, blocked primary URLs, or cycling via *"Try another photo"*) → `image_source = "recipe_reference"`, attributed as **`Similar dish · <domain>`**.
     3. **User upload** (`image_source = "upload"`) always wins and is never overwritten by enrichment or bulk refresh.
   - Download via SSRF-safe `RecipeLinkImageAdapter` (`validate_public_http_url` + `ssrf_safe_transport()`, browser `User-Agent`, validated redirect following up to 3 hops, `<= 3 MB` download ceiling, MIME allowlist), decode & strip EXIF with Pillow, downscale to a compact private card thumbnail (**`max 640×420` JPEG, quality 82**), cache in `StorageProvider`, and serve strictly behind authenticated `GET /api/v1/meals/{meal_id}/image`.
   - Gate behind `ALLOW_RECIPE_IMAGE_IMPORT` (default `true` for self-hosted family deployments; clean kill-switch before transitioning to AI-generated imagery in Phase 7 public SaaS).
3. **Fix Phase 4B Enrichment & Frontend Bugs:**
   - Download & process the recipe thumbnail **before** acquiring the final `FOR UPDATE` commit lock in `_enrich_meal_task()` and persist `image_*` atomically in the **same commit** as `enrichment_status = "ready"` (fixes the `WeeklyPlanSection` polling race where cards went `"ready"` before photos were saved, fixes the SQLAlchemy `autoflush` race against concurrent user uploads, and avoids holding DB locks across external HTTP I/O).
   - Log the actual exception type and message on skipped/failed photo fetches (never silently swallow errors).
   - Strip trailing slashes from `VITE_API_BASE_URL` in `MealPhoto.tsx` and `MealDetailPage.tsx`.
4. **Per-Meal Cycling & Bulk Cleanup/Refresh for Existing Meals:**
   - `POST /api/v1/meals/{meal_id}/refresh-image` cycles cleanly across `source_url` and `reference_recipes` (discovering `reference_recipes` first if empty).
   - Add two tenant-scoped bulk endpoints (`POST /api/v1/meals/photos/clear-stock` and `POST /api/v1/meals/photos/refresh`) + clean UI controls on `/meals` (`MealsPage.tsx`) so existing households can clear or replace legacy Pixabay stock photos and backfill missing linked-recipe photos in one click without ever touching `"upload"` photos.

### Explicit Non-Goals (Out of Scope for Phase 4B-2)
- Do **NOT** hotlink external food-blog image URLs directly in `<img src>` (always download, validate, downscale, strip EXIF, and serve via authenticated `GET /api/v1/meals/{meal_id}/image`).
- Do **NOT** implement Phase 7 AI image generation in this PR (only keep `ImageProvider` + `ALLOW_RECIPE_IMAGE_IMPORT` clean for that future swap).
- Do **NOT** make live external HTTP requests in `pytest`, `vitest`, or Playwright E2E.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0019_meal_image_attribution.py`
- `revision = "0019"`, `down_revision = "0018"`.
- `upgrade()`:
  - Add two nullable columns to **`meals`** (`backend/app/meals/models.py`):
    - `image_attribution_url: Mapped[str | None] = mapped_column(String(1000))`
    - `image_attribution_label: Mapped[str | None] = mapped_column(String(160))`
- `downgrade()`:
  - Drop `image_attribution_label` and `image_attribution_url` from `meals`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Configuration & Cleanup (`config.py`, `deps.py`, `logging.py`, `.env.example`, `infra/docker-compose.synology.yml`)
1. **`backend/app/core/config.py`:**
   - Remove `pixabay_api_key`, `pixabay_configured`, and `"pixabay"` from `_empty_to_none` and `image_provider`.
   - Set:
     - `image_provider: Literal["stub", "recipe_link"] = "recipe_link"`
     - `allow_recipe_image_import: bool = True`
     - `image_download_timeout_seconds: float = 8.0`
2. **`backend/app/core/deps.py`:**
   - Remove `PixabayImageAdapter` import.
   - Update `get_image_provider()` to return `StubImageProvider()` when `settings.app_env == "test"` or `settings.image_provider == "stub"`, otherwise `RecipeLinkImageAdapter(timeout=settings.image_download_timeout_seconds)`.
3. **`backend/app/core/logging.py`:**
   - Update comment to remove mention of `PIXABAY_API_KEY` (keep `httpx` logger at `WARNING`).
4. **`.env.example` & `infra/docker-compose.synology.yml`:**
   - Remove `PIXABAY_API_KEY` from both files.
   - Add `ALLOW_RECIPE_IMAGE_IMPORT: ${ALLOW_RECIPE_IMAGE_IMPORT:-true}` to `suppergrid-api.environment` in `infra/docker-compose.synology.yml`.
   - Document `# ALLOW_RECIPE_IMAGE_IMPORT=true` under `# --- Meal photography` in `.env.example` (noting it caches downscaled private thumbnails with attribution from linked recipe blogs, and can be set `false` for public SaaS / future AI imagery).

### 3.2 Extract `image_url` in `RecipeFetcher` (`backend/app/adapters/recipes/`)
1. **`backend/app/adapters/recipes/base.py`:**
   - Add `image_url: str | None = None` to `ScrapedRecipe`.
2. **`backend/app/adapters/recipes/http_fetcher.py`:**
   - In `parse_recipe_html(html: str, final_url: str)`:
     - Extract candidate image via `_safe_call(scraper, "image")` (handle `str`, `list`, or `dict` with `"url"` defensively, taking the first non-empty string).
     - If missing, parse `<meta property="og:image" content="...">`, `<meta name="og:image" content="...">`, or `<meta name="twitter:image" content="...">` via `BeautifulSoup`.
     - Resolve relative URLs using `urljoin(final_url, raw_image)`, validate `http://` or `https://` scheme and length `<= 2000`, and set `ScrapedRecipe.image_url`.
3. **`backend/app/adapters/recipes/stub.py`:**
   - Set `image_url="https://cdn.example.com/stub-recipe.jpg"` on the default `ScrapedRecipe` returned by `StubRecipeFetcher.fetch()`.

### 3.3 `RecipeLinkImageAdapter` & `StubImageProvider` (`backend/app/adapters/images/`)
1. **Delete `backend/app/adapters/images/pixabay.py`.**
2. **`backend/app/adapters/images/base.py`:**
   - Define the clean protocol:
     ```python
     class ImageProvider(Protocol):
         async def download_image(self, url: str) -> tuple[bytes, str]:
             """Download image bytes with SSRF, redirect, MIME, and byte-size validation."""
             ...
     ```
3. **`backend/app/adapters/images/recipe_link.py` (`RecipeLinkImageAdapter`):**
   - `MAX_DOWNLOAD_BYTES = 3_000_000` (3 MB raw cap before Pillow downscaling).
   - `MAX_REDIRECTS = 3`.
   - `ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}`.
   - `download_image(url: str) -> tuple[bytes, str]`:
     - Validates `current_url = await validate_public_http_url(url)`.
     - Uses `httpx.AsyncClient(timeout=httpx.Timeout(self._timeout), follow_redirects=False, http2=True, headers={"User-Agent": USER_AGENT, "Accept": "image/webp,image/jpeg,image/png,image/*;q=0.8"}, transport=ssrf_safe_transport(), trust_env=False)`.
     - Loops up to `MAX_REDIRECTS + 1`: on `301`/`302`/`303`/`307`/`308`, resolves `urljoin(current_url, location)` and re-validates via `validate_public_http_url(...)` before following (SSRF-safe redirects!).
     - Calls `response.raise_for_status()`, validates `content-type` (lowercased, stripped of `;charset=...`) in `ALLOWED_CONTENT_TYPES`, streams chunks enforcing `size <= MAX_DOWNLOAD_BYTES`, and returns `(data, content_type)`.
4. **`backend/app/adapters/images/stub.py` (`StubImageProvider`):**
   - Keep `STUB_JPEG` (valid 1×1 JPEG bytes).
   - Track `self.downloaded_urls: list[str] = []`, optional `self.failing_urls: set[str]` and `self.error: Exception | None = None`.
   - `download_image(url: str)` appends `url`, raises `self.error` / `ValueError` if configured to fail for `url`, otherwise returns `(STUB_JPEG, "image/jpeg")`.
5. **`backend/app/adapters/images/__init__.py`:**
   - Export `ImageProvider`, `RecipeLinkImageAdapter`, `StubImageProvider`.

### 3.4 Recipe Photo Resolution, Downscaling & Storage Helpers (`backend/app/meals/images.py`)
1. **Image Downscaling Helpers:**
   - Refactor `process_uploaded_image(data: bytes)` around a shared `process_image_bytes(data: bytes, *, max_dimensions: tuple[int, int], quality: int) -> bytes` helper (validating Pillow format in `{"JPEG", "PNG", "WEBP"}`, `MAX_DECODE_PIXELS`, `ImageOps.exif_transpose`, RGB conversion, `thumbnail(max_dimensions)`, stripping EXIF, encoding clean JPEG).
   - `MAX_UPLOAD_DIMENSIONS = (1200, 800)` (`quality=85`) for user uploads.
   - `MAX_RECIPE_THUMBNAIL_DIMENSIONS = (640, 420)` (`quality=82`) for linked recipe previews.
2. **Deterministic Source ID & Attribution Domain Helper:**
   - `recipe_photo_source_id(page_url: str) -> str`: `f"r-{hashlib.sha256(normalized_url.encode()).hexdigest()[:12]}"` (using normalized URL without fragment/trailing slash).
   - `attribution_domain(url: str) -> str`: lowercase hostname stripped of leading `www.`.
3. **`ResolvedRecipePhoto` Dataclass + `fetch_recipe_link_photo(...)` (Zero DB Lock!):**
   - Pure async helper (performs all external network & Pillow CPU work *outside* any Postgres transaction/lock) returning `ResolvedRecipePhoto(jpeg_bytes, source, source_id, attribution_url, attribution_label) | None`:
     - Inputs: `title`, `source_url`, `reference_recipes`, `scraped_image_url` *(optional pre-scraped URL from Stage 2 or current enrichment scrape)*, `recipe_fetcher`, `image_provider`, `exclude_source_ids: set[str] | None = None`, `per_page_timeout: float = 4.0`.
     - **Candidate 1 (`recipe_source`):** If `source_url` is set and `recipe_photo_source_id(source_url)` is not in `exclude_source_ids`:
       - Use `scraped_image_url` if provided (0 extra page fetches!); otherwise call `await asyncio.wait_for(recipe_fetcher.fetch(source_url), timeout=per_page_timeout)` to read `scraped.image_url`.
       - If an `image_url` is obtained: download via `image_provider.download_image(image_url)`, downscale via `await asyncio.to_thread(process_image_bytes, raw_bytes, max_dimensions=MAX_RECIPE_THUMBNAIL_DIMENSIONS, quality=82)`, and return `ResolvedRecipePhoto(..., source="recipe_source", attribution_url=source_url, attribution_label=attribution_domain(source_url))`.
       - On any fetch/download/decode error, log at `INFO` (`type(exc).__name__`, `exc`) and continue to Candidate 2!
     - **Candidates 2..N (`recipe_reference`):** Iterate up to 3 items in `reference_recipes` (each having a valid `url`):
       - Compute `source_id = recipe_photo_source_id(ref_url)`; skip if in `exclude_source_ids`.
       - Fetch `ref_url` via `recipe_fetcher.fetch(ref_url)` (bounded by `per_page_timeout`), extract `ref_scraped.image_url`, download via `image_provider.download_image(...)`, downscale via Pillow, and return `ResolvedRecipePhoto(..., source="recipe_reference", attribution_url=ref_url, attribution_label=ref.get("domain") or attribution_domain(ref_url))`.
       - On any fetch/download/decode error, log at `INFO` and try the next reference!
     - If no candidate yields a valid image, return `None`.
4. **`apply_resolved_recipe_photo(storage, meal, photo)`:**
   - Stores `photo.jpeg_bytes` at `meal_image_key(meal.household_id, meal.id, "jpg")` (`image/jpeg`), deletes any superseded key if different, and sets all 6 fields on `meal`:
     - `image_storage_key`, `image_content_type = "image/jpeg"`, `image_source = photo.source`, `image_source_id = photo.source_id`, `image_attribution_url = photo.attribution_url`, `image_attribution_label = photo.attribution_label`.
5. **Clear Attribution on Delete & Upload:**
   - Update `delete_meal_image(storage, meal)` and `cache_uploaded_image(storage, meal, data)` to always set `meal.image_attribution_url = None` and `meal.image_attribution_label = None`.

### 3.5 Atomic Enrichment Photo Fetch & Stage 2 Pass-Through (`enrichment.py`, `planner/engine.py`, `planner/router.py`, `meals/router.py`)
1. **Pass Stage 2 `scraped.image_url` to Enrichment (Zero Duplicate Fetch):**
   - In `backend/app/planner/engine.py` (`generate_plan` & `reroll_slot`), return `pending_enrichment` items carrying `(meal.id, meal.enrichment_skip_url_fetch, scraped.image_url if scraped else None)`.
   - Update `schedule_enrichment(...)` in `backend/app/meals/router.py` and `enrich_meal_task(...)` / `_enrich_meal_task(...)` in `backend/app/meals/enrichment.py` to accept optional `image_provider: ImageProvider | None = None`, `storage: StorageProvider | None = None`, and `scraped_image_url: str | None = None` (falling back to `get_image_provider()` / `get_storage_provider()` when omitted).
   - Inject `ImageProviderDep` and `StorageProviderDep` into the meal/planner route handlers calling `schedule_enrichment(...)` so FastAPI dependency overrides work cleanly in tests.
2. **Fetch Photo BEFORE Final `FOR UPDATE` Commit (`backend/app/meals/enrichment.py`):**
   - Right after `find_reference_recipes(...)` (and **before** opening the final `async with session_factory() as session:` `FOR UPDATE` block!):
     - Only if `settings.allow_recipe_image_import` is `True` and `initial_image_storage_key is None` (read in the initial session alongside `title` / `source_url` / `initial_reference_recipes`):
       - Run `resolved_photo = await asyncio.wait_for(fetch_recipe_link_photo(..., scraped_image_url=(scraped.image_url if scraped else None) or scraped_image_url, reference_recipes=(reference_recipes or initial_reference_recipes), ...), timeout=settings.image_download_timeout_seconds)` inside `try/except Exception as exc:` logging `logger.info("Meal image fetch skipped/failed for meal %s: %s: %s", meal_id, type(exc).__name__, exc)`.
   - Inside the final `FOR UPDATE` commit block (right before `meal.enrichment_status = "ready"` and `await session.commit()`):
     - If `resolved_photo is not None and meal.image_storage_key is None`:
       - Call `await apply_resolved_recipe_photo(storage, meal, resolved_photo)` (wrapped in `try/except` logging storage errors so photo caching can NEVER fail enrichment!).
     - Commit `meal.enrichment_status = "ready"` and the cached photo **atomically in one transaction**!
   - Remove the old post-commit `_maybe_cache_meal_image()` helper completely.

### 3.6 API Schemas & Endpoints (`meals/schemas.py`, `meals/service.py`, `meals/router.py`, `planner/schemas.py`, `planner/service.py`)
1. **Schemas:**
   - Add `image_attribution_url: str | None = None` and `image_attribution_label: str | None = None` to `MealSummaryOut`, `MealDetailOut`, and `PlanSlotMealOut`.
   - Project both fields in `backend/app/meals/service.py` and `backend/app/planner/service.py` (returning `None` when `meal.image_storage_key` is `None`).
   - Add response/request schemas in `backend/app/meals/schemas.py`:
     - `ClearStockPhotosResponse(BaseModel)`: `cleared_count: int`
     - `BulkPhotoRefreshRequest(BaseModel)`: `scope: Literal["missing_or_legacy", "all_non_upload"] = "missing_or_legacy"`
     - `BulkPhotoRefreshResponse(BaseModel)`: `queued_count: int`, `cleared_legacy_count: int`
2. **Updated `POST /api/v1/meals/{meal_id}/refresh-image` (`backend/app/meals/router.py`):**
   - If `not get_settings().allow_recipe_image_import`: return `503` (`"Linked recipe photo import is disabled"`).
   - Tenant-scoped `meal = await service.get_meal(db, ctx, meal_id)`.
   - If `not meal.reference_recipes` and `search_provider` is available, load `household.preferred_recipe_sites` and call `find_reference_recipes(...)` (storing results on `meal.reference_recipes` so subsequent clicks can cycle through them!).
   - Build `exclude = {meal.image_source_id} if meal.image_source_id else set()`.
   - Run `fetch_recipe_link_photo(...)` (using `exclude_source_ids=exclude`).
   - If `None`: return `404` (`"No other linked recipe photos were found for this meal."` if `meal.image_storage_key` else `"No linked recipe photo could be loaded for this meal."`) — leaving any existing photo untouched!
   - Otherwise `await apply_resolved_recipe_photo(storage, meal, photo)`, `await db.commit()`, `await db.refresh(meal)`, return `MealDetailOut`.
3. **New `POST /api/v1/meals/photos/clear-stock` (`backend/app/meals/router.py`):**
   - Strictly scoped to `Meal.household_id == ctx.household_id` and `Meal.image_source == "pixabay"`.
   - Calls `delete_meal_image(storage, meal)` for each matching meal, commits, and returns `ClearStockPhotosResponse(cleared_count=...)`.
   - Never touches `"upload"`, `"recipe_source"`, or `"recipe_reference"` photos. Works regardless of `ALLOW_RECIPE_IMAGE_IMPORT`.
4. **New `POST /api/v1/meals/photos/refresh` (`backend/app/meals/router.py`):**
   - If `not get_settings().allow_recipe_image_import`: return `503` (`"Linked recipe photo import is disabled"`).
   - Strictly scoped to `Meal.household_id == ctx.household_id` and `Meal.status.in_(["active", "candidate"])` and `(Meal.image_source.is_(None) | (Meal.image_source != "upload"))`.
   - For `scope == "missing_or_legacy"` (default): filter to `(Meal.image_storage_key.is_(None) | (Meal.image_source == "pixabay"))`.
   - Cap batch size to **50 meals** per invocation (`order_by(Meal.updated_at.desc()).limit(50)`).
   - Synchronously clear any targeted `image_source == "pixabay"` photos first (deleting old storage files + committing so bad stock photos disappear immediately in the UI!), counting `cleared_legacy_count`.
   - Enqueue a single background task `background_tasks.add_task(_bulk_refresh_photos_task, ...)` that processes the queued `meal_id`s with `asyncio.Semaphore(3)` concurrency:
     - Each meal uses a fresh `AsyncSession` via `session_factory`, re-checks `household_id` and skips if `meal.image_source == "upload"` or (for `missing_or_legacy`) if `meal.image_storage_key is not None`.
     - If `meal.reference_recipes` is empty, calls `find_reference_recipes(...)` first, then calls `fetch_recipe_link_photo(...)`, acquires `FOR UPDATE` on the meal row, re-verifies `meal.image_source != "upload"`, calls `apply_resolved_recipe_photo(...)`, and commits!
   - Returns immediately with `BulkPhotoRefreshResponse(queued_count=len(target_ids), cleared_legacy_count=cleared_legacy_count)` (well within Cloudflare's timeout).

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:**
   - Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types` so `image_attribution_url`, `image_attribution_label`, `/api/v1/meals/photos/clear-stock`, and `/api/v1/meals/photos/refresh` are strongly typed.
2. **Normalized `baseUrl` + Attribution Overlay (`frontend/src/components/MealPhoto.tsx`):**
   - Normalize trailing slashes:
     `const baseUrl = (import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')).replace(/\/+$/, '')`
   - Also normalize `baseUrl` in `MealDetailPage.tsx`'s `uploadImage` fetch!
   - Extend `MealPhoto` props:
     - `imageUrl: string | null | undefined`
     - `alt: string`
     - `className: string` *(wrapper container class, or keep `className` on `<img>` and add optional `wrapperClassName` so all 3 call sites stay clean and zero-overflow at `390px`!)*
     - `imageSource?: string | null`
     - `attributionUrl?: string | null`
     - `attributionLabel?: string | null`
   - When `attributionLabel` and a safe `http://` / `https://` `attributionUrl` are present, render a subtle, accessible clickable attribution pill anchored at the **bottom-right** corner inside the photo container (`absolute bottom-1.5 right-1.5 z-10 max-w-[calc(100%-0.75rem)] truncate rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium leading-tight text-white backdrop-blur-sm hover:bg-black/75`):
     - Text: `imageSource === 'recipe_reference' ? \`Similar dish · ${attributionLabel}\` : \`Photo · ${attributionLabel}\``
     - Link attributes: `href={attributionUrl} target="_blank" rel="noopener noreferrer"` (use `onClick={(e) => e.stopPropagation()}` just in case).
   - When `imageSource === 'upload'` or attribution fields are null, render no attribution badge.
3. **Wire Attribution Across All 3 Surfaces (`WeeklyPlanSection.tsx`, `MealsPage.tsx`, `MealDetailPage.tsx`):**
   - Pass `imageSource={meal.image_source}`, `attributionUrl={meal.image_attribution_url}`, `attributionLabel={meal.image_attribution_label}` into `<MealPhoto />` on:
     - `WeeklyPlanSection.tsx` (This Week dinner card banner)
     - `MealsPage.tsx` (Meal library card banner — ensure wrapper uses `relative -mx-4 -mt-4 mb-3 h-28 w-[calc(100%+2rem)] overflow-hidden rounded-t-2xl` so the bottom-right pill never causes `390px` horizontal overflow!)
     - `MealDetailPage.tsx` (Hero banner — top-right action buttons remain uncluttered while attribution sits cleanly at bottom-right!).
4. **Bulk Cleanup & Refresh Controls on `/meals` (`frontend/src/pages/MealsPage.tsx`):**
   - Detect legacy stock photos: `const legacyStockCount = meals.filter((meal) => meal.image_source === 'pixabay').length` and `const missingPhotoCount = meals.filter((meal) => !meal.image_url).length`.
   - **Legacy Stock-Photo Notice Banner** (renders ONLY when `legacyStockCount > 0`, disappearing automatically once cleaned up!):
     - Warm subtle banner above the meal grid: *"Legacy stock photos are still cached on {legacyStockCount} meal(s)."* with two crisp buttons:
       1. **`Replace with recipe photos`** → calls `POST /api/v1/meals/photos/refresh` (`{ scope: 'missing_or_legacy' }`).
       2. **`Clear stock photos`** → calls `POST /api/v1/meals/photos/clear-stock`.
   - **Quiet Toolbar Action (`Refresh photos`):**
     - When `missingPhotoCount > 0` and `legacyStockCount === 0`, show a compact secondary button in the existing `flex-wrap` filter bar (`Refresh photos`) calling `POST /api/v1/meals/photos/refresh` (`{ scope: 'missing_or_legacy' }`).
   - On `refresh` success: invalidate `['meals']` and `['meal-plan']` immediately, display a dismissible status message (*"Refreshing linked recipe photos for N meals in the background…"*), and gently refetch `['meals']` & `['meal-plan']` a few times (e.g., every 3s for up to 15s) so newly cached photos appear smoothly without manual reload!

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** (zero live web/blog requests in `pytest`, `vitest`, or Playwright E2E).

### Backend (`pytest -q`)
1. **Zero Pixabay Remnants:** Confirm `backend/app/adapters/images/pixabay.py` is deleted and `PIXABAY_API_KEY` is removed from config/compose/`.env.example`.
2. **`parse_recipe_html` Image Extraction:** Extracts `image_url` from Schema.org JSON-LD (`scraper.image()`), falls back to `<meta property="og:image">`, resolves relative URLs against `final_url`, and ignores non-HTTP schemes (`javascript:`, `data:`).
3. **`RecipeLinkImageAdapter` Unit Tests (`httpx.MockTransport`):**
   - Downloads valid JPEG/PNG/WebP with browser `User-Agent`.
   - Follows valid public `302` redirect and **rejects** a redirect pointing to a private/loopback IP (SSRF protection!).
   - Rejects non-image MIME types and responses exceeding `MAX_DOWNLOAD_BYTES`.
4. **Thumbnail Downscaling & Attribution:**
   - Imported recipe photos are downscaled via Pillow to `<= 640×420` JPEG with EXIF stripped.
   - Direct `source_url` sets `image_source == "recipe_source"`, `image_attribution_url == source_url`, and `image_attribution_label == domain`.
   - Casual meal (no `source_url`) or blocked primary URL falls back to `reference_recipes` and sets `image_source == "recipe_reference"` with that reference's `url` and `domain`.
   - `DELETE /api/v1/meals/{id}/image` and `POST /api/v1/meals/{id}/upload-image` clear `image_attribution_url` and `image_attribution_label`.
5. **Atomic Enrichment Commit & Race Safety:**
   - Enrichment commits `enrichment_status == "ready"` and `image_storage_key` atomically together (and succeeds cleanly when `image_provider` fails or `ALLOW_RECIPE_IMAGE_IMPORT=False`).
   - If a user uploads a custom photo before enrichment finishes, the `"upload"` photo wins and is not clobbered.
   - Stage 2 AI-discovered meal passes `scraped.image_url` into enrichment without re-fetching the recipe HTML page.
6. **Per-Meal Cycling & Bulk Endpoints + Multi-Tenancy:**
   - `POST /api/v1/meals/{id}/refresh-image` cycles from `source_url` → `reference_recipes[0]` → `reference_recipes[1]`, returns `404` cleanly when no alternate photo exists (preserving current photo), returns `503` when `ALLOW_RECIPE_IMAGE_IMPORT=False`, and returns `404` for Household B.
   - `POST /api/v1/meals/photos/clear-stock` clears only Household A's `image_source == "pixabay"` rows (leaving Household A's `"upload"` / `"recipe_source"` rows AND Household B's `"pixabay"` rows untouched!).
   - `POST /api/v1/meals/photos/refresh` clears legacy `"pixabay"` photos, fetches linked-recipe photos for missing/legacy meals, never overwrites `"upload"` photos, and stays strictly scoped to Household A.
7. **Alembic Migration `0019`:** Upgrades and downgrades cleanly (`0018` <-> `0019`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- `frontend/src/tests/phase4b.test.tsx`:
  - Renders `Photo · budgetbytes.com` link for `image_source === 'recipe_source'` and `Similar dish · skinnytaste.com` link for `image_source === 'recipe_reference'` with `target="_blank"` and `rel="noopener noreferrer"`.
  - Renders no attribution link for `image_source === 'upload'` or non-HTTP attribution URLs.
  - Verifies `MealsPage` renders the legacy stock-photo cleanup banner when `image_source === 'pixabay'` is present and wires `Clear stock photos` / `Replace with recipe photos` cleanly.
- Offline Playwright E2E (`scripts/run_e2e.sh`): confirm all **31/31** tests pass cleanly (including zero `390px` mobile horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic `upgrade head` / `downgrade -1` / `upgrade head`, OpenAPI export sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (31/31 green).
