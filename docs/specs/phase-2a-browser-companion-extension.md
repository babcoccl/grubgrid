# Spec: Phase 2A — SupperGrid Chrome/Edge Companion Extension (Hannaford To Go Helper & 1-Click Recipe Clipper)

> **Spec ID:** `PHASE-2A`  
> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-2a-browser-companion-extension`  
> **Recommended Devin Model:** Higher *(MV3 Chromium extension architecture, secure companion token auth, JSON-LD recipe clipper, Hannaford product-URL loop, CI integration)*  
> **Prerequisites:** Phase 1F + UX-1..UX-3 merged (`main` at Alembic `0008`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0004-grocery-flyers-and-curbside-handoff.md`, `docs/adr/0011-companion-extension-and-safety-engine.md`

---

## 1. Objective

Deliver a lightweight, security-first **Chromium Manifest V3 Browser Companion Extension** (`extension/`, works identically in **Chrome** and **Microsoft Edge**) paired with minimal backend endpoints and Settings UI:
1. **Revocable Companion API Tokens (`companion_tokens`):** Generate/list/revoke `sgc_...` household Bearer tokens in SupperGrid **Settings** so the extension authenticates cleanly to `https://api.suppergrid.com` without cross-site cookie friction or storing retailer credentials.
2. **Hannaford To Go Guided Cart Helper (Side Panel):** Load this week's needed Hannaford items, jump straight to each item's saved `preferred_product_url` (or `hannaford.com/search?keyword=...`), capture the user's chosen Hannaford product URL back into SupperGrid (`shopping_list_items` AND matching `pantry_staples` for faster repeat weeks!), and mark items `in_cart` automatically.
3. **1-Click "Save Recipe to SupperGrid" Clipper:** Extract Schema.org `Recipe` JSON-LD (or fallback visible page text) from whatever food blog tab the user is reading and post to `POST /api/v1/meals/clip`—completely eliminating server-side `403` recipe-import failures without bypassing any anti-bot gates.

### Explicit Non-Goals (Out of Scope for Phase 2A)
- Do **NOT** programmatically click Hannaford's "Add to Cart" button via brittle DOM selectors or store Hannaford login credentials—the helper is strictly **user-in-the-loop** (opens search/product page, user picks brand/size & adds to cart, clicks *Save Product & Mark In Cart*).
- Do **NOT** implement the Deterministic Allergen Safety Engine (Phase 2B) or Insights Dashboard (Phase 2C).
- Do **NOT** publish to Chrome Web Store; provide crisp 10-second `Load unpacked` instructions for Chrome & Edge in `extension/README.md` and Settings.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0009_companion_tokens.py`
- `revision = "0009"`, `down_revision = "0008"`.
- **Important:** Ensure the new `CompanionToken` model (in `backend/app/households/models.py`) is imported via `backend/alembic/env.py` and registered on `Base.metadata`.

### New Table: `companion_tokens` (`backend/app/households/models.py`)
Inherits `TenantMixin, Base`:
- `id: UUID` PK (default `uuid.uuid4`)
- `household_id: UUID` (from `TenantMixin`, FK → `households.id` `ON DELETE CASCADE`, indexed)
- `user_id: UUID` FK → `users.id` (`ON DELETE CASCADE`), indexed, not null
- `label: String(120)` not null *(e.g. `"Windows Chrome"`, `"Laptop Edge"`)*
- `token_prefix: String(16)` not null *(first 12 chars of plaintext token, e.g. `"sgc_9f2a1b4c"`, for safe display)*
- `token_hash: String(64)` unique, indexed, not null *(SHA-256 hex digest of plaintext token—NEVER store plaintext!)*
- `last_used_at: DateTime(timezone=True)` nullable
- `revoked_at: DateTime(timezone=True)` nullable
- `created_at: DateTime(timezone=True)`, server default `func.now()`, not null

---

## 3. Backend API & Auth Changes (`backend/`)

### 3.1 Companion Token Authentication (`backend/app/core/security.py`, `deps.py`)
- Add constant `COMPANION_TOKEN_PREFIX = "sgc_"` and helper `generate_companion_token() -> tuple[str, str, str]` returning `(plaintext, prefix, sha256_hash)` using `secrets.token_urlsafe(32)`.
- Update `get_current_context` in `backend/app/core/deps.py`:
  - After `_extract_token(request)` extracts a token, **if `token.startswith("sgc_")`**:
    - Compute SHA-256 hash and query `CompanionToken` joined with `User` and `HouseholdMember`:
      - `CompanionToken.token_hash == hashed`
      - `CompanionToken.revoked_at.is_(None)`
      - `User.id == CompanionToken.user_id`, `User.is_active.is_(True)`
      - `HouseholdMember.user_id == User.id`, `HouseholdMember.household_id == CompanionToken.household_id`
    - If not found → raise `401 Unauthorized`.
    - Update `CompanionToken.last_used_at = datetime.now(UTC)` (only commit if `last_used_at` is `None` or older than 5 minutes to avoid write amplification on every request!).
    - Return standard `AuthContext(user_id=..., household_id=..., role=..., email=..., display_name=...)`.
  - Otherwise keep existing JWT cookie/Bearer verification completely unchanged!

### 3.2 Companion Token Management Endpoints (`backend/app/households/router.py`)
All require `CurrentContext` and enforce `household_id == ctx.household_id`:
- **`POST /api/v1/households/companion-tokens`** (`201`) → accepts `{label: str}` (`min_length=1, max_length=120`), creates token for `(ctx.household_id, ctx.user_id)`, returns `CompanionTokenCreatedResponse` (`id`, `label`, `token_prefix`, `token` [plaintext shown ONCE!], `created_at`).
- **`GET /api/v1/households/companion-tokens`** → lists non-revoked tokens (`revoked_at IS NULL`) for `ctx.household_id` ordered `created_at DESC` (`CompanionTokenOut`: `id`, `label`, `token_prefix`, `user_display_name`, `last_used_at`, `created_at` — NEVER returns `token_hash`!).
- **`DELETE /api/v1/households/companion-tokens/{token_id}`** (`204`) → marks `revoked_at = datetime.now(UTC)` strictly scoped to `(token_id, ctx.household_id)` (`404` if not found or already revoked).

### 3.3 Client-Side Recipe Clipper Endpoint (`backend/app/meals/router.py`, `clipper.py`)
- **`POST /api/v1/meals/clip`** (`201`, `CurrentContext`) → `MealDetailOut`:
  - Accepts `MealClipRequest`:
    - `source_url: str` (`max_length=1000`, validated `http://` or `https://` scheme via `validate_url_template`!)
    - `page_title: str | None = Field(default=None, max_length=240)`
    - `json_ld_recipe: dict[str, Any] | None = None` *(Schema.org Recipe JSON-LD object extracted by extension from the user's browser tab)*
    - `extracted_text: str | None = Field(default=None, max_length=12000)` *(fallback clean visible text if no JSON-LD exists)*
    - `auto_enrich: bool = True`
  - Validation: at least one of `page_title`, `json_ld_recipe`, or `extracted_text` must be non-empty (`422` otherwise).
  - Deterministic parser helper `format_clipped_recipe(data: MealClipRequest) -> tuple[str, str, int | None, int | None]` in `backend/app/meals/clipper.py`:
    - Extracts clean `title` (preferring `json_ld_recipe["name"]`, else `page_title`, else URL slug).
    - Parses ISO-8601 durations (`PT15M`, `PT1H20M`) for `prepTime` / `cookTime` cleanly into minutes.
    - Flattens `recipeIngredient` (list of strings) and `recipeInstructions` (handles string, list of strings, list of `HowToStep`/`HowToSection` dicts) into a clean, compact `raw_input` summary (capped at 8,000 chars) or uses `extracted_text`.
  - Creates `Meal` with:
    - `household_id = ctx.household_id`, `source_type = "recipe_url"`, `source_url = data.source_url`, `title`, `raw_input`, `prep_minutes`, `cook_minutes`
    - **`enrichment_skip_url_fetch = True`** *(CRITICAL: never re-fetch the URL from the NAS—we already clipped it cleanly from the user's browser!)*
    - `enrichment_status = "pending"` if `auto_enrich` else `"ready"`.
  - Schedules `enrich_meal_task` via `BackgroundTasks` with `skip_url_fetch=True` and returns `MealDetailOut`.

### 3.4 Save Product URL & Mark In Cart Endpoint (`backend/app/shopping/router.py`)
- **`POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link`** (`CurrentContext`) → `ShoppingListItemOut`:
  - Accepts `SaveProductLinkRequest`:
    - `preferred_product_url: str` (`max_length=512`, MUST validate `https://` scheme via validator—reject `http://` or `javascript:` with `422`!)
    - `mark_in_cart: bool = True`
    - `save_to_staple: bool = True`
  - Verifies `ShoppingList` and `ShoppingListItem` belong to `ctx.household_id` (`404` otherwise).
  - Sets `item.preferred_product_url = data.preferred_product_url`; if `data.mark_in_cart`, sets `item.status = "in_cart"`.
  - If `data.save_to_staple`, updates any matching `PantryStaple` in `ctx.household_id` where `PantryStaple.canonical_name == item.canonical_name` to set `preferred_product_url = data.preferred_product_url` (so future weekly shopping lists auto-link directly to that exact Hannaford product!).
  - Commits and returns hydrated `ShoppingListItemOut`.

---

## 4. Frontend Changes (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types`.
- **`frontend/src/pages/SettingsPage.tsx`:** Add a crisp **"Browser Companion (Chrome & Edge)"** card using existing Warm Kitchen styles (`card`, `input`, `btn-primary`, `btn-secondary`):
  - Input for token label (default placeholder `"Windows Chrome"`), **Generate Companion Token** button → displays copy-once token box with Copy button & clear warning *"Copy this token now—you won't be able to view it again."*
  - List of active companion tokens showing `label`, masked `token_prefix…`, creator name, `last_used_at` (or `"Never used"`), and **Revoke** button.
  - Compact collapsible **"How to install in Chrome / Edge"** instructions pointing to `extension/dist` (`chrome://extensions` / `edge://extensions` → Enable Developer Mode → *Load unpacked*).

---

## 5. Chromium MV3 Companion Extension (`extension/`)

Create a clean, self-contained TypeScript + Vite package under `extension/`:

```text
extension/
  README.md               # Step-by-step build & Load unpacked instructions for Chrome & Edge
  package.json            # Scripts: lint, typecheck, test, build
  tsconfig.json
  vite.config.ts          # Builds manifest.json, background.js, sidepanel.html/js into extension/dist/
  public/
    manifest.json         # MV3 manifest compatible with Chrome & Edge
    icon.svg / icons      # Reuses SupperGrid's emerald 2x2 grid emblem
  src/
    types.ts
    storage.ts            # Reads/writes {apiBaseUrl, token} in chrome.storage.local
    api.ts                # Typed fetch client using Authorization: Bearer sgc_...
    background.ts         # MV3 service worker: opens side panel on icon click & proxies API requests
    extractors/
      jsonLd.ts           # Pure Schema.org Recipe JSON-LD extractor + visible-text fallback
      hannaford.ts        # Pure Hannaford URL detector (hannaford.com/product/*) & search link builder
    sidepanel/
      index.html
      main.tsx
      SidePanelApp.tsx    # Clean 3-tab Warm Kitchen UI: Hannaford To Go | Save Recipe | Setup
    tests/
      jsonLd.test.ts
      hannaford.test.ts
      api.test.ts
```

### Key Extension Requirements
1. **Manifest V3 (`public/manifest.json`):**
   - `manifest_version: 3`, `name: "SupperGrid Companion"`, `version: "0.1.0"`.
   - `permissions`: `["sidePanel", "activeTab", "tabs", "storage", "scripting"]`.
   - `host_permissions`: `["https://api.suppergrid.com/*"]`.
   - `optional_host_permissions`: `["http://localhost:*/*", "https://*/*"]` *(so local dev or custom self-hosted domains work cleanly too!)*.
   - `side_panel: { "default_path": "sidepanel.html" }`, `action: { "default_title": "Open SupperGrid Companion" }`.
   - Service worker calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` so clicking the toolbar icon opens the side panel cleanly in both Chrome and Edge!
2. **Security Boundary:**
   - The `sgc_...` token MUST ONLY live in `chrome.storage.local` and be used inside the extension's privileged context (background service worker / side panel)—NEVER injected into page scripts on `hannaford.com` or food blogs!
   - When clipping a recipe or reading the current tab URL, use `chrome.scripting.executeScript` (on-demand on user click—zero persistent content scripts running on every website!).
3. **Side Panel UX (`SidePanelApp.tsx`):**
   - **Tab 1 — Hannaford To Go:**
     - Fetches `GET /api/v1/shopping-lists/current` and filters to Hannaford items (`store_slug === "hannaford"`, with a quick toggle *"Show all stores"* if desired).
     - Displays progress pill (`X of Y in cart`).
     - Each item row shows `display_name`, `quantity_display`, `deal_badge`, saved-product star icon (when `preferred_product_url` is set!), and 3 crisp actions:
       - **Open** → navigates active tab to `preferred_product_url ?? store_search_url ?? hannafordSearchUrl(display_name)`.
       - **In Cart** toggle → `PATCH /api/v1/shopping-lists/{listId}/items/{itemId}` (`in_cart` ↔ `needed`).
       - **Save Current Product** (enabled when active tab URL matches a Hannaford product page `hannaford.com/product/...`, or lets user save the active `hannaford.com` item page) → calls `POST /api/v1/shopping-lists/{listId}/items/{itemId}/product-link` with `{preferred_product_url: activeTabUrl, mark_in_cart: true, save_to_staple: true}`!
   - **Tab 2 — Save Recipe:**
     - Button **"Scan This Page"** (or auto-scans active tab when opening the tab) runs the pure `jsonLd` extractor via `chrome.scripting.executeScript` on the active tab.
     - Displays preview card: detected recipe title, ingredient count badge (or *"Using page text fallback"*), source URL, and **"Save to SupperGrid"** primary button → calls `POST /api/v1/meals/clip` → shows success confirmation with direct link to `https://suppergrid.com/meals/{id}`!
   - **Tab 3 — Setup:**
     - Inputs for **API Base URL** (default `https://api.suppergrid.com`) and **Companion Token** (`sgc_...`, password input), **Save & Test Connection** button calling `GET /api/v1/auth/me` and displaying *"Connected to {household.name} as {user.display_name}"*.

### CI & Guardrails Update (`.github/workflows/ci.yml`, `AGENTS.md`)
- Add an `extension` job in `.github/workflows/ci.yml` (`working-directory: extension`, Node 22, `npm ci`, `npm run typecheck`, `npm run test`, `npm run build`).
- Add the short `extension/` section to `AGENTS.md` (keeping `AGENTS.md` well under 16 KiB!).

---

## 6. Required Tests

### Backend (`backend/tests/test_companion.py`)
1. Companion token CRUD: create (`201`, returns `sgc_...` once, stores only SHA-256 hash), list (never exposes hash), revoke (`204`, revoked token immediately rejected with `401`).
2. Auth via `Authorization: Bearer sgc_...` works across `/api/v1/auth/me`, `/api/v1/shopping-lists/current`, `/api/v1/meals/clip`, and updates `last_used_at`; inactive user or removed household member rejected with `401`.
3. `POST /api/v1/meals/clip`:
   - Extracts Schema.org `Recipe` JSON-LD (including `@graph` and `HowToStep` instructions, `PT20M` / `PT1H15M` durations), persists `enrichment_skip_url_fetch=True`, runs background enrichment via `StubLLMProvider` WITHOUT calling `StubRecipeFetcher`!
   - Works with `extracted_text` fallback when `json_ld_recipe` is `None`.
   - Rejects `javascript:` / non-HTTP `source_url` (`422`).
4. `POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link`:
   - Saves `preferred_product_url`, marks item `in_cart`, and propagates `preferred_product_url` to a matching `PantryStaple` (same `canonical_name` in `ctx.household_id`) — NEVER touching another household's staples!
   - Rejects `http://` or `javascript:` URLs (`422`).
5. **Multi-tenant isolation (MANDATORY):**
   - Household B's companion token cannot read/revoke Household A's tokens (`404`), cannot save product links on Household A's shopping items (`404`), and never reads/writes Household A's staples or meals.
6. Alembic `upgrade head` → `downgrade -1` (`0008`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/`)
- Settings test covering creating a companion token (showing copy-once box), listing active tokens, and revoking a token.

### Extension (`extension/src/tests/`)
- `jsonLd.test.ts`: extracts top-level `Recipe`, `@graph` array `Recipe`, multi-type `["Recipe", "Article"]`, nested `HowToSection` instructions, handles malformed JSON-LD gracefully, and returns `null` on non-recipe pages.
- `hannaford.test.ts`: recognizes Hannaford product URLs vs. non-product pages and builds properly encoded `/search?keyword=` links.
- `api.test.ts`: verifies `Authorization: Bearer sgc_...` header injection and clean error propagation with mocked `fetch`.

---

## 7. Acceptance Criteria

1. Alembic `0009_companion_tokens.py` upgrades and downgrades cleanly against PostgreSQL 16.
2. `sgc_...` companion tokens authenticate cleanly, enforce multi-tenant scoping, and stop working immediately upon revocation.
3. `POST /api/v1/meals/clip` creates and enriches clipped recipes without making outbound server fetches (zero `403`s).
4. `POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link` persists `preferred_product_url` on both the shopping item and matching household staple, and marks `in_cart`.
5. `extension/` builds cleanly into `extension/dist/` (valid MV3 `manifest.json` for Chrome & Edge) with passing `typecheck`, `test`, and `build` in CI, plus clear `extension/README.md` sideloading instructions.
6. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated, and every check in `AGENTS.md` passes with zero errors.
