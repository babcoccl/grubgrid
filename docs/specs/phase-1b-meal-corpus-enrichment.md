# Spec: Phase 1B — Meal Corpus, Casual/URL Intake, Kid Forks & Background LLM Enrichment

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-1b-meal-corpus-enrichment`  
> **Recommended Devin Model:** Lite  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0003-flexible-meal-and-kid-fork-model.md`, `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md`

---

## 1. Objective

Deliver Grubgrid's core **Meal Corpus** so a busy family can effortlessly capture both formal online recipes and casual everyday dinners (including shared-ingredient parallel kid meals), with automatic background enrichment via the `LLMProvider` adapter:
1. **Flexible Meal Data Model:** Add `meals`, `meal_components`, and `meal_ingredients` supporting casual assemblies, recipe URLs, meal-helper shortcuts, pre-prep notes, and first-class **kid variation notes**.
2. **Low-Friction Intake (Single & Bulk Seed):** Let users paste a recipe URL or type a casual dinner description in one input—or paste up to 30 favorite dinners at once (one per line) to rapidly seed their family's meal corpus.
3. **Safe Recipe Extraction + Hardened LLM Enrichment:**
   - Add a `RecipeFetcher` adapter (`recipe-scrapers` + `beautifulsoup4` fallback) with **SSRF protection** (block private/loopback/link-local IPs so a home-LAN Synology deployment can never be coerced into probing internal services).
   - Harden `OpenAILLMAdapter.complete_json()` for 27B-class models (configurable timeout, JSON schema guidance, markdown code-fence stripping, and 1 automatic Pydantic repair retry).
   - Run enrichment asynchronously via FastAPI `BackgroundTasks` (never blocking intake) with graceful fallback (`enrichment_status="failed"` + manual retry) if no LLM is reachable.
4. **Meals Library & Detail/Edit UI (`/meals` and `/meals/:mealId`):** Replace the Phase 0 `/meals` placeholder with a clean, crisp Light/Dark meal corpus browser, quick-add bar, bulk seed modal, and full detail/editor page.

### Explicit Non-Goals (Out of Scope for Phase 1B)
Do **NOT** implement any of the following in this PR:
- No weekly flyer ingestion (`store_deals` / Flipp) — Phase 1C.
- No AI weekly meal planner (`meal_plans` / `meal_plan_slots` / SearXNG discovery) — Phase 1D.
- No shopping list generation (`shopping_lists`) or post-meal ratings (`meal_feedback`) — Phase 1E.
- No deterministic allergen safety engine — Phase 2 (Phase 1B stores informational `allergen_flags` from enrichment only).
- Do not make live internet or live LLM calls inside `pytest`.

---

## 2. Database Schema & Migration (`backend/`)

### 2.1 Alembic Migration `0003_meals_corpus.py`
- `revision = "0003"`, `down_revision = "0002"`.
- **Important:** Import `app.meals.models` in `backend/alembic/env.py` AND register the meals router in `backend/app/main.py` so both Alembic and `backend/tests/conftest.py` (`Base.metadata`) automatically track all three tables.

### 2.2 New Tables (`backend/app/meals/models.py`)
All three tables inherit `TenantMixin` (`household_id` FK → `households.id`, `ON DELETE CASCADE`, indexed) so tenant isolation is enforced structurally everywhere.

1. **`meals`** *(inherits `TenantMixin, TimestampMixin, Base`)*
   - `id: UUID` PK (default `uuid.uuid4`)
   - `title: String(200)` not null
   - `source_type: String(32)` not null, default `"text_casual"`, server default `"text_casual"`
     - Valid values: `"text_casual" | "recipe_url" | "ai_discovered" | "meal_helper"`
   - `source_url: String(1000)` nullable
   - `raw_input: Text` nullable *(preserves exact user text or scraped source notes)*
   - `prep_minutes: Integer` nullable
   - `cook_minutes: Integer` nullable
   - `pre_prep_notes: Text` nullable *(e.g., "Pre-chop veggies in the morning or load slow cooker")*
   - `kid_variation_notes: Text` nullable *(e.g., "Set aside plain browned beef before adding taco seasoning")*
   - `tags: JSONB` not null, default `dict`, server default `'{}'::jsonb`
     - Shape: `{"proteins": list[str], "cuisines": list[str], "cooking_methods": list[str], "effort_level": "quick" | "medium" | "project" | None}`
   - `allergen_flags: JSONB` not null, default `list`, server default `'[]'::jsonb`
   - `status: String(24)` not null, default `"active"`, server default `"active"`
     - Valid values: `"active" | "candidate" | "archived" | "blocked"`
   - `enrichment_status: String(24)` not null, default `"ready"`, server default `"ready"`
     - Valid values: `"pending" | "ready" | "failed"`
   - `enrichment_error: Text` nullable
   - `last_planned_at: DateTime(timezone=True)` nullable
   - `times_planned: Integer` not null, default `0`, server default `"0"`
   - `avg_rating: Float` nullable
   - `created_at`, `updated_at` (from `TimestampMixin`)
   - Indexes: `ix_meals_household_id` (from `TenantMixin`), `ix_meals_household_status (household_id, status)`.

2. **`meal_components`** *(inherits `TenantMixin, Base`)*
   - `id: UUID` PK
   - `meal_id: UUID` FK → `meals.id` (`ON DELETE CASCADE`), indexed, not null
   - `role: String(32)` not null (`"main" | "side" | "kid_fork" | "sauce_topping"`)
   - `name: String(200)` not null
   - `prep_style: String(32)` not null, default `"from_scratch"`, server default `"from_scratch"` (`"from_scratch" | "semi_prepared" | "store_bought"`)
   - `instructions: Text` nullable
   - `recipe_url: String(1000)` nullable
   - `sort_order: Integer` not null, default `0`, server default `"0"`

3. **`meal_ingredients`** *(inherits `TenantMixin, Base`)*
   - `id: UUID` PK
   - `meal_id: UUID` FK → `meals.id` (`ON DELETE CASCADE`), indexed, not null
   - `canonical_name: String(160)` not null *(reuses `canonicalize()` normalization)*
   - `display_name: String(200)` not null
   - `quantity: Numeric(10, 2)` nullable
   - `unit: String(32)` nullable
   - `category: String(32)` not null, default `"other"`, server default `"other"`
     - Same 8 categories as `pantry_staples`: `"produce" | "meat" | "dairy" | "pantry" | "frozen" | "bakery" | "household" | "other"`
   - `is_optional: Boolean` not null, default `False`, server default `false`
   - `for_kid_variation: Boolean` not null, default `False`, server default `false`
   - `default_store_id: UUID | None` FK → `household_stores.id` (`ON DELETE SET NULL`), indexed, nullable
   - `sort_order: Integer` not null, default `0`, server default `"0"`

---

## 3. Adapter Updates, SSRF-Safe Recipe Fetching & LLM Hardening

### 3.1 Dependencies (`backend/pyproject.toml`)
Add runtime dependencies:
- `recipe-scrapers` (deterministic parsing for 400+ recipe websites + Schema.org JSON-LD `wild_mode`)
- `beautifulsoup4` (clean HTML fallback text extraction when a page lacks structured recipe markup)

### 3.2 Config & Dependency Wiring (`backend/app/core/config.py`, `deps.py`, `.env.example`, `infra/docker-compose.synology.yml`)
- Add settings to `Settings`:
  - `llm_provider: Literal["stub", "openai"] = "stub"` *(keeps local dev/CI offline by default; set `LLM_PROVIDER=openai` in `infra/docker-compose.synology.yml` and document in `.env.example`)*
  - `llm_timeout_seconds: float = 60.0`
  - `recipe_fetcher: Literal["stub", "http"] = "http"` *(tests override `get_recipe_fetcher` with `StubRecipeFetcher` or set `RECIPE_FETCHER=stub` in `conftest.py`)*
- Add injectable FastAPI dependencies in `backend/app/core/deps.py`:
  - `get_llm_provider()` → returns `OpenAILLMAdapter` when `settings.llm_provider == "openai"`, else `StubLLMProvider` (loaded with a sensible fallback fixture or safe default).
  - `get_recipe_fetcher()` → returns `HttpRecipeFetcher` when `settings.recipe_fetcher == "http"`, else `StubRecipeFetcher`.
  - `get_session_factory()` → returns `SessionLocal` (so `conftest.py` overrides it with `TestSession` and background enrichment tasks ALWAYS hit the isolated test DB in `pytest`, never the dev DB!).

### 3.3 Hardening `OpenAILLMAdapter` (`backend/app/adapters/llm/openai_adapter.py`)
Update `OpenAILLMAdapter` so 27B–35B models (like Qwen 27B) return reliable structured JSON:
1. Accept `timeout: float = 60.0` in `__init__` and pass to `AsyncOpenAI(..., timeout=timeout)`.
2. Add a clean `_strip_json_fences(content: str) -> str` helper that strips leading/trailing markdown code fences (` ```json ... ``` ` or ` ``` ... ``` `) and outer whitespace.
3. In `complete_json(...)`:
   - Append the target Pydantic model's compact JSON schema (`json.dumps(response_model.model_json_schema())`) to the system prompt with a clear instruction to output ONLY valid JSON matching that schema.
   - Parse with `response_model.model_validate_json(_strip_json_fences(content))`.
   - On `pydantic.ValidationError`, perform **1 automatic repair retry** (passing the prior invalid output and the validation error message, requesting valid JSON only). If the retry also fails, raise `LLMOutputError` (subclass of `ValueError`).
4. Cover fence stripping and 1-retry repair behavior with offline unit tests in `backend/tests/test_adapters.py` using a mocked OpenAI client!

### 3.4 SSRF-Safe `RecipeFetcher` Adapter (`backend/app/adapters/recipes/`)
Create `backend/app/adapters/recipes/` (`base.py`, `http_fetcher.py`, `stub.py`, `__init__.py`):
- `ScrapedRecipe` Pydantic model:
  - `url: str`, `title: str | None`, `raw_ingredients: list[str]`, `instructions: str | None`, `prep_minutes: int | None`, `cook_minutes: int | None`, `total_minutes: int | None`, `yields: str | None`, `fallback_text: str | None`
- `RecipeFetcher(Protocol)`:
  - `async def fetch(self, url: str) -> ScrapedRecipe`
- `HttpRecipeFetcher`:
  - **Mandatory SSRF guard (`validate_public_http_url`):**
    - Allow only `http` and `https` schemes with a non-empty hostname.
    - Reject raw or DNS-resolved IP addresses that are private, loopback, link-local, multicast, reserved, or unspecified (`ipaddress.ip_address(...).is_global` check; reject `localhost` and `.local`/`.internal` hostnames).
    - Re-validate redirect target URLs (do NOT blindly follow redirects to private IPs; disable automatic redirects and validate up to 3 hops manually!).
  - Timeout `15.0s`, max response size `2 MB`, clean browser-like `User-Agent`.
  - Try `recipe_scrapers.scrape_html(html, org_url=final_url, wild_mode=True)` first; if it fails or yields empty title/ingredients, extract stripped visible text via `BeautifulSoup` (removing `script`, `style`, `nav`, `footer`, `header`, truncated to 4,000 chars) into `fallback_text`.
- `StubRecipeFetcher`:
  - Offline test stub keyed by URL (or returning a default `ScrapedRecipe` fixture) and recording fetched URLs.
- Add unit tests in `backend/tests/test_adapters.py` verifying SSRF rejection (`http://127.0.0.1/x`, `http://192.168.1.10/x`, `http://169.254.169.254/latest/meta-data`, `http://localhost:11434`, `file:///etc/passwd`, `ftp://example.com`) and deterministic `scrape_html` + BeautifulSoup fallback parsing on inline HTML strings (zero live HTTP requests!).

---

## 4. Background Meal Enrichment Service (`backend/app/meals/enrichment.py`)

Define strict Pydantic schema `MealEnrichmentResult`:
- `title: str` (max 200)
- `source_type: Literal["text_casual", "recipe_url", "meal_helper"]`
- `prep_minutes: int | None` (`ge=0, le=1440`)
- `cook_minutes: int | None` (`ge=0, le=1440`)
- `pre_prep_notes: str | None`
- `kid_variation_notes: str | None`
- `tags: MealTags` (`proteins: list[str]`, `cuisines: list[str]`, `cooking_methods: list[str]`, `effort_level: Literal["quick", "medium", "project"] | None`)
- `allergen_flags: list[str]`
- `components: list[EnrichedComponent]` (`role`, `name`, `prep_style`, `instructions?`, `recipe_url?`)
- `ingredients: list[EnrichedIngredient]` (`display_name`, `quantity?`, `unit?`, `category`, `is_optional`, `for_kid_variation`)

### Enrichment Execution Flow (`enrich_meal_task`)
Signature accepts `meal_id: UUID`, `household_id: UUID`, `session_factory`, `llm: LLMProvider`, `recipe_fetcher: RecipeFetcher`:
1. Open a **fresh** `AsyncSession` from `session_factory()` (NEVER reuse a request-scoped DB session inside `BackgroundTasks`!).
2. Load `Meal` scoped strictly by `(Meal.id == meal_id, Meal.household_id == household_id)`. Exit quietly if deleted.
3. If `meal.source_url` is set, call `await recipe_fetcher.fetch(meal.source_url)`.
4. Build a concise, focused prompt containing:
   - The user's `raw_input` (if any) and/or scraped recipe fields (`title`, `raw_ingredients`, `instructions`, `prep_minutes`, `cook_minutes`, `fallback_text`).
   - Clear guidance to preserve casual/semi-prepared items (e.g., frozen Spanish rice, store-bought shells) as `meal_components` with appropriate `prep_style`, infer practical **kid variation notes** if mentioned or obvious (e.g., holding back plain protein/sauce), and normalize grocery-list-friendly `ingredients` with categories.
5. Call `await llm.complete_json(..., response_model=MealEnrichmentResult)`.
6. Replace `meal_components` and `meal_ingredients` for `(meal_id, household_id)` (preserving `household_id` on every child row!), update `meal` fields (`title`, `source_type` if not `recipe_url`, `prep_minutes`, `cook_minutes`, `pre_prep_notes`, `kid_variation_notes`, `tags`, `allergen_flags`), set `enrichment_status = "ready"`, `enrichment_error = None`, and commit.
7. On ANY exception (`Exception`): rollback, reload the meal row in a clean transaction, set `enrichment_status = "failed"`, store a short sanitized error message in `enrichment_error` (max 500 chars), and commit—never leave a meal stuck in `"pending"`!

---

## 5. Backend API Specification (`/api/v1/meals`)

Register router in `backend/app/main.py` at `/api/v1/meals` (`tags=["meals"]`). Every endpoint requires `CurrentContext` and enforces `household_id == ctx.household_id`.

### Endpoints
1. **`GET /api/v1/meals`** → `list[MealSummaryOut]`
   - Query params:
     - `q: str | None = None` (case-insensitive substring search across `title`, `raw_input`, `kid_variation_notes`)
     - `status: Literal["active", "candidate", "archived", "blocked", "all"] = "active"`
     - `source_type: Literal["text_casual", "recipe_url", "ai_discovered", "meal_helper"] | None = None`
     - `has_kid_fork: bool | None = None` (true → `kid_variation_notes IS NOT NULL AND kid_variation_notes != ''`)
     - `tag: str | None = None` (matches normalized tag in `proteins`, `cuisines`, `cooking_methods`, or `effort_level`)
   - Returns meals ordered by `updated_at DESC, title ASC`.
   - `MealSummaryOut` includes: `id`, `title`, `source_type`, `source_url`, `prep_minutes`, `cook_minutes`, `pre_prep_notes`, `kid_variation_notes`, `tags`, `allergen_flags`, `status`, `enrichment_status`, `enrichment_error`, `ingredient_count: int`, `component_count: int`, `last_planned_at`, `times_planned`, `avg_rating`, `created_at`, `updated_at`.

2. **`GET /api/v1/meals/{meal_id}`** → `MealDetailOut` (`404` across tenants)
   - Extends `MealSummaryOut` with `raw_input`, `components: list[MealComponentOut]` (ordered by `sort_order`), and `ingredients: list[MealIngredientOut]` (ordered by `sort_order`).

3. **`POST /api/v1/meals`** (`201`) → `MealDetailOut`
   - Accepts `MealCreateRequest`:
     - `title: str | None` (max 200)
     - `raw_input: str | None` (max 4000)
     - `source_url: str | None` (max 1000; validate `http://` or `https://` scheme if set)
     - `source_type: MealSourceType | None` (auto-inferred: `"recipe_url"` if `source_url` provided, else `"text_casual"`)
     - Optional structured overrides: `prep_minutes`, `cook_minutes`, `pre_prep_notes`, `kid_variation_notes`, `tags`, `allergen_flags`, `components: list[MealComponentIn] | None`, `ingredients: list[MealIngredientIn] | None`
     - `auto_enrich: bool = True`
   - Validation: at least one of `title`, `raw_input`, or `source_url` must be non-blank (`422` otherwise). Validate all `ingredients[*].default_store_id` belong to `ctx.household_id` (`400` otherwise, reusing `verify_store_in_household`).
   - Derive provisional `title` if omitted: first ~60 chars of `raw_input` (trimmed cleanly at sentence/newline/colon) or host/path slug from `source_url`.
   - If `auto_enrich` is `True` and (`raw_input` or `source_url` is set) and caller did NOT explicitly provide `ingredients`: save with `enrichment_status = "pending"` and schedule `enrich_meal_task` via FastAPI `BackgroundTasks`. Otherwise save with `enrichment_status = "ready"`.

4. **`POST /api/v1/meals/bulk`** (`201`) → `MealBulkCreateResponse` (`{created: list[MealSummaryOut]}`)
   - Accepts `{entries: list[str], auto_enrich: bool = True}` (1 to 30 non-blank entries, each max 1000 chars).
   - For each entry: if trimmed string starts with `http://` or `https://` (single token URL), create as `source_type="recipe_url"`, `source_url=entry`; otherwise create as `source_type="text_casual"`, `raw_input=entry`.
   - Schedules background enrichment for each created meal when `auto_enrich=True`.

5. **`PATCH /api/v1/meals/{meal_id}`** → `MealDetailOut` (`404` across tenants)
   - Partial update using `model_fields_set` (explicit `null` clears nullable fields such as `source_url`, `prep_minutes`, `cook_minutes`, `pre_prep_notes`, `kid_variation_notes`, `raw_input`).
   - Validates `source_url` scheme (`http://`/`https://`) and any `ingredients[*].default_store_id` belonging to `ctx.household_id` (`400` if cross-tenant).
   - If `"components"` in `model_fields_set` (and not `None`): atomically replaces `meal_components` for that meal (preserving `sort_order` from list index and setting `household_id = ctx.household_id`).
   - If `"ingredients"` in `model_fields_set` (and not `None`): atomically replaces `meal_ingredients` for that meal (setting `canonical_name = canonicalize(display_name)`, `sort_order`, `household_id = ctx.household_id`).

6. **`POST /api/v1/meals/{meal_id}/enrich`** (`202`) → `MealDetailOut` (`404` across tenants)
   - Verifies meal belongs to `ctx.household_id` and has either `raw_input` or `source_url` (`400` if neither is present).
   - Sets `enrichment_status = "pending"`, `enrichment_error = None`, commits, schedules `enrich_meal_task` via `BackgroundTasks`, and returns the updated `MealDetailOut`.

7. **`DELETE /api/v1/meals/{meal_id}`** (`204`) → hard delete scoped strictly to `ctx.household_id` (`404` across tenants; cascades to components & ingredients).

---

## 6. Frontend Requirements (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types` so every call uses generated `openapi-fetch` types!

### 6.1 Meals Library Page (`/meals` — replaces `PlaceholderPage`)
- **Top Low-Friction Quick-Add Card:**
  - Single-line (or auto-growing) input: `placeholder="Describe a dinner (e.g. Tacos: plain beef for kids, seasoned for adults, frozen Spanish rice) or paste a recipe URL"`
  - Primary **"Add Meal"** button (detects URL vs. casual text automatically and posts to `POST /api/v1/meals`!).
  - Secondary **"Quick Seed Multiple"** button opening a clean modal with a multi-line textarea (*"Paste up to 30 favorite dinners or recipe URLs, one per line"*) calling `POST /api/v1/meals/bulk`.
- **Search & Filter Bar:**
  - Search input (`q`), Status tabs (`Active`, `Blocked`, `Archived`, `All`), Source dropdown (`All types`, `Casual`, `Recipe URL`, `Meal Helper`), and **"Kid Fork Only"** toggle button.
- **Meal Cards List / Grid:**
  - Clean, modern cards (responsive 1-col mobile, 2-col desktop) displaying:
    - Title (links to `/meals/:mealId`), source badge, total time pill (`prep + cook` min), ingredient count badge, and protein/cuisine/effort tags.
    - Highlighted subtle **Kid Fork** line whenever `kid_variation_notes` is populated.
    - Status indicator when `enrichment_status === "pending"` (*"Enriching with AI…"* subtle badge; TanStack Query polls `['meals', ...]` every `2000ms` **only** while at least one meal is `"pending"`!) or `"failed"` (*"AI enrich failed"* badge + inline **Retry** button calling `POST /api/v1/meals/{id}/enrich`).
  - Friendly empty state encouraging users to enter their first ~10 family dinners via Quick Add or Quick Seed Multiple.

### 6.2 Meal Detail & Editor Page (`/meals/:mealId` — add route in `App.tsx`)
- Back link to `/meals`.
- Top header: Meal title, status badge (`Active` / `Blocked` / `Archived`), enrichment status pill + **"Re-run AI Enrich"** button (when `raw_input` or `source_url` exists), and **Delete** button (with inline confirmation).
- Editable **Overview & Family Notes** card:
  - Title, Source Type, optional Source URL (rendered as clickable external link when set), Raw Input notes, Prep Minutes, Cook Minutes, **Pre-Prep Notes**, **Kid Variation Notes**, Status selector, and simple tag chips (proteins, cuisines, cooking methods, effort level).
- Editable **Meal Components** card (Main / Side / Kid Fork / Sauce-Topping, From Scratch / Semi-Prepared / Store-Bought, instructions):
  - Clean add/edit/remove rows so casual meals like *"Browned ground beef (from scratch) + Frozen Spanish rice (store-bought) + Plain beef fork (kid fork)"* are effortless to see and adjust.
- Editable **Ingredients** card:
  - List of ingredients with `display_name`, optional `quantity` + `unit`, `category`, optional preferred `Store` dropdown (populated from `/api/v1/households/stores`), `Optional` and `Kid fork` checkboxes, add-row and remove-row controls.
- Explicit **Save Changes** action calling `PATCH /api/v1/meals/{mealId}` with clear saved/error feedback.

---

## 7. Required Tests

### Backend (`backend/tests/test_meals.py` + additions to `test_adapters.py`)
Must run 100% offline with `StubLLMProvider` and `StubRecipeFetcher` (zero live HTTP or LLM calls!):
1. **Adapter tests (`test_adapters.py`):**
   - `OpenAILLMAdapter.complete_json`: strips ` ```json ` code fences; retries once on Pydantic `ValidationError` and succeeds on repaired JSON; raises `LLMOutputError` when retry also fails.
   - `HttpRecipeFetcher` SSRF guard: rejects `localhost`, `127.0.0.1`, `192.168.x.x`, `10.x.x.x`, `169.254.169.254`, `file://`, and `ftp://` URLs.
   - Recipe HTML extraction helper: parses valid Schema.org JSON-LD recipe HTML deterministically, and falls back to stripped `BeautifulSoup` text on plain non-recipe HTML.
2. **Meal CRUD & Auto-Enrichment (`test_meals.py`):**
   - Create casual text meal with `auto_enrich=True` → background task runs via `TestSession` + `StubLLMProvider` → `GET /api/v1/meals/{id}` shows `enrichment_status="ready"`, extracted components, ingredients, tags, and `kid_variation_notes`.
   - Create recipe URL meal with `auto_enrich=True` → calls `StubRecipeFetcher` + `StubLLMProvider` → enriches meal cleanly.
   - Create meal with explicit ingredients (`auto_enrich=False`) → saved immediately as `"ready"` with child rows.
   - Bulk seed (`POST /api/v1/meals/bulk`) with mixed casual descriptions and URLs → creates all meals and enriches them.
   - Graceful failure: when `StubLLMProvider` or `StubRecipeFetcher` raises an error, meal persists with `enrichment_status="failed"` and non-empty `enrichment_error`; `POST /api/v1/meals/{id}/enrich` recovers to `"ready"` once provider succeeds.
   - `PATCH /api/v1/meals/{id}` updates scalar fields (including explicit `null` clears) and atomically replaces components & ingredients.
   - Filtering on `GET /api/v1/meals` (`q`, `status`, `source_type`, `has_kid_fork`, `tag`) and `DELETE` cascades components & ingredients.
   - Validation: rejects missing title/raw_input/url (`422`), rejects `javascript:` `source_url` (`422`).
3. **Multi-tenant isolation (MANDATORY):**
   - Household B cannot list, view (`404`), patch (`404`), enrich (`404`), or delete (`404`) Household A's meals.
   - Household B cannot attach Household A's `default_store_id` to a meal ingredient on create or patch (`400`).
4. Alembic `upgrade head` → `downgrade -1` (`0002`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/meals.test.tsx`)
1. Quick-adding a casual meal and a recipe URL from `/meals`.
2. Opening **Quick Seed Multiple** and submitting multiple lines.
3. Filtering meals by search query, status, and **Kid Fork Only** toggle; verifying pending enrichment badge and failed-enrichment **Retry** action.
4. Viewing and editing a meal on `/meals/:mealId` (updating `kid_variation_notes`, adding/removing an ingredient, saving).
5. All existing Phase 0 and Phase 1A tests remain green.

---

## 8. Acceptance Criteria

1. Alembic `0003_meals_corpus.py` upgrades and downgrades cleanly against PostgreSQL 16; `app.meals.models` is imported in `backend/alembic/env.py` and `Base.metadata`.
2. Casual text meals, recipe URL meals, bulk seeding (up to 30 lines), composite components, ingredients, pre-prep notes, and first-class kid-fork notes work end-to-end.
3. `OpenAILLMAdapter.complete_json()` handles JSON schema prompting, markdown fence stripping, and 1 automated Pydantic repair retry; `HttpRecipeFetcher` enforces SSRF protection and uses `recipe-scrapers` + `BeautifulSoup` fallback.
4. Background enrichment never reuses a request-scoped DB session, degrades gracefully to `enrichment_status="failed"` on errors, and supports manual retry.
5. Strict multi-tenant isolation is verified across all meal endpoints, child rows, and cross-tenant `default_store_id` references.
6. `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are regenerated and pass CI drift checks.
7. All backend and frontend quality gates in `AGENTS.md` pass with zero errors.
