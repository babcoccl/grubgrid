# Spec: Phase 4C — Vision-LLM Receipt & Order-Confirmation Scanner → Household Product Memory

> **Spec ID:** `PHASE-4C`  
> **Status:** Deferred to Phase 5 *(run after `PHASE-4B2` merges to `main`)*  
> **Target Branch:** `feat/phase-4c-receipt-and-order-scanner`  
> **Recommended Devin Model:** Higher *(multimodal `complete_vision_json` adapter support, PDF/image ingestion security, receipt normalization into `household_product_links`, and review-before-commit UX)*  
> **Prerequisites:** `PHASE-4B2` merged (`main` at Alembic `0019`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0012-selective-retailer-integrations-and-product-memory.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

---

## 1. Objective

Passively build **Household Product Memory** (`household_product_links`) and lightweight **grocery price history** by scanning paper grocery receipts (photo/PDF via local Vision-LLM, e.g., `Qwen3-VL-8B-Instruct` on `LLM_VISION_MODEL`) OR pasting digital order confirmations (Hannaford To Go / Aldi email text via text `LLM_MODEL`) (`ADR-0015`):
1. **Multimodal `LLMProvider.complete_vision_json()` (`backend/app/adapters/llm/`):**
   - Extend `LLMProvider`, `OpenAILLMAdapter`, and `StubLLMProvider` with `complete_vision_json(...)` sending standard OpenAI-compatible multimodal `image_url` data URIs (`data:image/jpeg;base64,...`) to `LLM_VISION_MODEL` (with the same `max_retries=0`, `json_schema` → `json_object` fallback, and strict JSON validation!).
2. **Safe Document Ingestion (`backend/app/receipts/`):**
   - Support **three input paths** through one clean workflow:
     1. **Photo upload** (JPEG / PNG / WebP, `<= 10 MB`, re-encoded via Pillow to clean RGB JPEG max `1600px` longest edge stripping EXIF).
     2. **PDF upload** (`<= 10 MB`, max 4 pages): renders pages to JPEG via `pypdfium2` when `LLM_VISION_MODEL` is configured, OR extracts embedded text via `pypdf` and routes cleanly to text `LLM_MODEL` when `LLM_VISION_MODEL` is not set!
     3. **Pasted order text** (e.g., Hannaford To Go order confirmation email — always works even without a vision model!).
   - Extract structured `ReceiptExtractionResult`: `store_name`, `purchased_at` (date), `total_amount`, and line items (`raw_line`, `canonical_ingredient`, `product_label` e.g. `"The Little Potato Co. Little Duos 3 lb Bag"`, `quantity`, `unit`, `unit_price`, `total_price`, `category`).
3. **Human-Reviewed Commit into Household Product Memory:**
   - Persist draft `receipt_imports` + `receipt_line_items` so the user can review/tweak extracted items (and select/confirm the `HouseholdStore`) before clicking **`Apply Selected to Product Memory`**, which cleanly updates `household_product_links` (preserving any existing `product_url` while enriching `product_label` & price notes, or storing brand/size notes cleanly!).

### Explicit Non-Goals (Out of Scope for Phase 4C)
- Do **NOT** auto-overwrite existing `household_product_links.product_url` with empty URLs (receipts enrich `product_label`, brand/size notes, and price history while keeping saved URLs intact!).
- Do **NOT** implement School Lunch Calendar import (Phase 4D — though Phase 4D reuses the exact `complete_vision_json()` & PDF rendering helpers built here!).
- Do **NOT** store raw unstripped receipt images indefinitely on public URLs; any stored copy stays private and tenant-scoped (or delete raw upload bytes after extraction if not needed).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0020_receipt_imports_and_price_history.py`
- `revision = "0020"`, `down_revision = "0019"`.
- Register all new SQLAlchemy models in `backend/alembic/env.py`.
- `upgrade()`:
  1. Create table **`receipt_imports`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/receipts/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `store_id`: `UUID`, FK → `household_stores.id` (`ON DELETE SET NULL`), nullable, indexed
     - `detected_store_name`: `String(120)`, nullable
     - `purchased_date`: `Date`, nullable
     - `total_amount`: `Numeric(10, 2)`, nullable
     - `source_kind`: `String(24)`, not null *(`"image"` | `"pdf"` | `"text"`)*
     - `status`: `String(24)`, not null, server default `'extracted'` *(`"extracted"` | `"applied"` | `"failed"`)*
     - `item_count`: `Integer`, not null, server default `'0'`
     - `applied_count`: `Integer`, not null, server default `'0'`
  2. Create table **`receipt_line_items`** (multi-tenant `TenantMixin`, `Base` in `backend/app/receipts/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `receipt_id`: `UUID`, FK → `receipt_imports.id` (`ON DELETE CASCADE`), not null, indexed
     - `raw_line`: `String(240)`, not null
     - `canonical_name`: `String(160)`, not null
     - `product_label`: `String(200)`, not null *(clean human-readable brand/product/size)*
     - `quantity`: `Numeric(10, 2)`, nullable
     - `unit`: `String(32)`, nullable
     - `price`: `Numeric(10, 2)`, nullable
     - `category`: `String(32)`, not null, server default `'other'`
     - `applied_to_memory`: `Boolean`, not null, server default `false`
  3. Update **`household_product_links`** (`backend/app/shopping/models.py`):
     - Allow `product_url` to be **nullable** (`alter_column("household_product_links", "product_url", nullable=True)`) and add optional `last_seen_price: Numeric(10, 2)` nullable + `last_purchased_at: Date` nullable! *(Why: receipt scanning often gives us an exact brand/size label like `"Teddy Smooth Unsalted Peanut Butter 26 oz · $4.99"` BEFORE the user has ever pasted a store URL — allowing `product_url=NULL` lets Product Memory remember your preferred brand/size & last price immediately, and still accepts a pasted `https://` URL anytime!)*
     - **Important Compatibility Check:** Keep existing `PUT /api/v1/product-links` and `POST .../product-link` validating `https://` whenever `product_url` is provided (and only allow `product_url=None` when `product_label` is non-empty!).
- `downgrade()`:
  - Delete any `household_product_links` rows with `product_url IS NULL`, restore `product_url` `nullable=False`, drop `last_purchased_at` and `last_seen_price`, drop `receipt_line_items`, and drop `receipt_imports`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Multimodal `complete_vision_json()` & Document Helpers (`backend/app/adapters/llm/`, `backend/app/core/documents.py`)
1. Add lightweight pure-Python/wheel dependencies to `backend/pyproject.toml`: `Pillow>=11.0`, `pypdf>=5.0`, `pypdfium2>=4.30` (ensure `backend/Dockerfile` builds cleanly with zero system-package bloat—all three ship manylinux x86_64 wheels!).
2. Extend `LLMProvider` (`backend/app/adapters/llm/base.py`), `OpenAILLMAdapter`, and `StubLLMProvider`:
   ```python
   async def complete_vision_json(
       self,
       *,
       system_prompt: str,
       user_prompt: str,
       images_jpeg: list[bytes],
       response_model: type[T],
       model: str | None = None,
       max_tokens: int | None = None,
   ) -> T: ...
   ```
   - `OpenAILLMAdapter` encodes each `images_jpeg` payload as `{"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}}` alongside `{"type": "text", "text": user_prompt}` in the user message `content` array, defaulting `model` to `settings.llm_vision_model or self._model`, with `max_retries=0` and `json_schema` → `json_object` fallback!
3. Create shared document helper `backend/app/core/documents.py` (reused in `PHASE-4D` too!):
   - `normalize_image_to_jpeg(raw_bytes: bytes, *, max_bytes: int = 10_000_000, max_dim: int = 1600) -> bytes`: validates size & decodable image via Pillow, converts to RGB, resizes preserving aspect ratio to `<= max_dim`, strips EXIF, returns JPEG bytes (raises `HTTPException(400/413)` on invalid/oversized files).
   - `extract_pdf_text(raw_bytes: bytes, *, max_pages: int = 4) -> str`: extracts text cleanly via `pypdf`.
   - `render_pdf_pages_to_jpeg(raw_bytes: bytes, *, max_pages: int = 4, max_dim: int = 1600) -> list[bytes]`: renders up to `max_pages` via `pypdfium2` + Pillow into JPEG bytes.

### 3.2 Receipts API (`backend/app/receipts/`, mounted at `/api/v1/receipts`)
- **`GET /api/v1/receipts/capabilities`** → `{ vision_configured: bool(settings.llm_vision_model) }`.
- **`GET /api/v1/receipts`** → lists recent household receipt imports (`limit=20`, strictly scoped to `ctx.household_id`).
- **`POST /api/v1/receipts/scan`** (accepts multipart `file: UploadFile | None`, `raw_text: str | None`, `store_id: uuid.UUID | None`):
  - Enforces `<= 10 MB` limit and requires either `file` or `raw_text` (`>= 10` chars).
  - Routes cleanly:
    - Image upload (`image/jpeg`, `image/png`, `image/webp`): requires `settings.llm_vision_model` configured (returns friendly `503` with hint *"Configure LLM_VISION_MODEL to scan receipt photos, or paste order confirmation text instead"* when unset!) → calls `llm.complete_vision_json(...)`.
    - PDF upload (`application/pdf`): if `settings.llm_vision_model` is configured, renders pages to JPEG and uses `complete_vision_json(...)` (passing extracted `pypdf` text alongside for maximum accuracy!); if `LLM_VISION_MODEL` is unset, falls back cleanly to `extract_pdf_text()` + text `llm.complete_json(...)` (returning `400` if scanned image-only PDF has no text and no vision model!).
    - Pasted text: uses text `llm.complete_json(...)`.
  - Auto-matches `detected_store_name` against household's `HouseholdStore` rows if `store_id` wasn't supplied.
  - Persists `ReceiptImport` + `ReceiptLineItem`s (deduplicating non-food taxes/subtotals/bag fees cleanly) and returns `ReceiptImportDetailOut`.
- **`POST /api/v1/receipts/{receipt_id}/apply`** (`ReceiptApplyRequest`: `store_id: uuid.UUID | None`, `line_item_ids: list[uuid.UUID]`):
  - Tenant-scoped. For each selected `ReceiptLineItem`:
    - Upserts `(ctx.household_id, canonical_name, resolved_store_id)` in `household_product_links`:
      - Sets `product_label = item.product_label`, `last_seen_price = item.price`, `last_purchased_at = receipt.purchased_date or date.today()`, **preserving any existing `product_url`** (never clearing an already-saved URL!).
    - Marks `item.applied_to_memory = True`.
  - Marks `receipt.status = "applied"`, updates `receipt.applied_count`, and returns updated `ReceiptImportDetailOut`.
- **`DELETE /api/v1/receipts/{receipt_id}`** → tenant-scoped delete (`204 No Content`).

### 3.3 Shopping List Brand/Price Display When `product_url` Is Null
- Ensure `ShoppingListItemOut` continues returning `preferred_product_label` even when `preferred_product_url` is `None` (so receipt-learned items like `"The Little Potato Co. Little Duos 3 lb Bag"` show their remembered brand/size right on the shopping list row!).

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Receipt & Order Scanner Card (`frontend/src/components/ReceiptScannerModal.tsx` mounted in `SettingsPage.tsx` → Saved Store Products & accessible from `ShoppingPage.tsx`):**
   - Clean 2-tab intake: **`Upload Photo / PDF`** (drag-drop or file picker; shows subtle note if `vision_configured === false` recommending text paste or configuring `LLM_VISION_MODEL`) | **`Paste Order Text`** (textarea for Hannaford To Go / Aldi confirmation emails) + optional `Store` selector.
   - **Review & Apply Step:** Displays extracted store, date, total, and a clean checklist of extracted grocery items (`Canonical ingredient` → `Brand / Product label`, `Price`). User can uncheck non-grocery items or tweak names, then click **`Save Selected to Product Memory`** (`POST /api/v1/receipts/{id}/apply`).
3. **Saved Store Products & Shopping List Polish:**
   - In `SettingsPage.tsx` **Saved Store Products**, display `last_seen_price` (e.g. `\$4.99`) alongside `product_label`, and gracefully handle items learned from receipts that don't yet have a `product_url` (with a quick inline `Add URL` action!).
   - In `ShoppingPage.tsx`, display `preferred_product_label` subtly under the item name even when `preferred_product_url` is null (e.g., `Preferred: Teddy Smooth Unsalted 26 oz`).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** (zero live Vision-LLM calls in `pytest`).

### Backend (`pytest -q`)
1. **Multimodal Adapter Test:** `OpenAILLMAdapter.complete_vision_json()` sends `image_url` data URI payload, targets `model`, respects `max_retries=0`, and falls back from `json_schema` to `json_object` cleanly.
2. **Document Helpers & Limits:** `normalize_image_to_jpeg()` strips EXIF and resizes valid PNG/JPEG, rejects invalid bytes (`400`) and >10 MB (`413`).
3. **Scan & Apply Workflow + Tenant Isolation:**
   - Scanning pasted order text, a real tiny generated PNG (with `StubLLMProvider` + `LLM_VISION_MODEL` set in test config), and a generated PDF all persist `ReceiptImport` + `ReceiptLineItem`s.
   - `POST /api/v1/receipts/{id}/apply` upserts `household_product_links` with `product_label` & `last_seen_price` WITHOUT wiping an existing `product_url` on that same `(household_id, canonical_name, store_id)`.
   - Subsequent `POST /api/v1/shopping-lists/generate` attaches the receipt-learned `preferred_product_label`.
   - Cross-tenant `GET / POST /apply / DELETE` return `404`.
4. **Alembic Migration `0020`:** Upgrades and downgrades cleanly (`0019` <-> `0020`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `ReceiptScannerModal` / `SettingsPage` test: pastes order text, renders extracted review checklist, submits selected items to `/apply`, and shows saved product memory entry with price.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
