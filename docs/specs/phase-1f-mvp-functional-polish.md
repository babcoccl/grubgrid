# Spec: Phase 1F — MVP Functional Polish (Flyer Photos, Recipe `403` Resilience, LLM Tuning, Hannaford URL Fix & Preferred Blogs)

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-1f-mvp-functional-polish`  
> **Recommended Devin Model:** Higher *(crosses LLM prompt tuning, HTTP/2 recipe fetching, Flipp image extraction, SearXNG blog prioritization, Alembic data migration, and targeted UI wiring)*  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0004-grocery-flyers-and-curbside-handoff.md`, `docs/adr/0006-staged-llm-pipeline-and-provider-abstraction.md`, `docs/adr/0009-plan-first-ux-and-read-first-cards.md`

---

## 1. Objective

Address all concrete backend and functional findings from the first live family deployment on `suppergrid.com` (preparing clean API contracts ahead of the dedicated UX Refinement Sprint):
1. **Hannaford Search URL Fix:** Update Hannaford's search template from `/search/product?keyword={query}` (which redirects to Hannaford's homepage) to `https://www.hannaford.com/search?keyword={query}` in presets AND via a safe Alembic data migration for existing household store rows.
2. **Flipp Flyer Food Photos (`store_deals.image_url`):** Extract validated `https://` product/circular image URLs from Flipp responses, persist them across refreshes, expose on `StoreDealOut`, and display thumbnails on `/deals` with graceful fallback.
3. **"Less Is More" Meal Enrichment & Thinking-Model Safety:**
   - Strip `<think>...</think>` blocks inside `OpenAILLMAdapter` before JSON validation.
   - Tune `enrichment.py` so minimal 2–3 word casual titles (e.g., `"Beef tacos"`, `"Cheese burgers"`) reliably expand into complete, practical weeknight family ingredient lists, timing, simple components, and kid-fork suggestions—while still honoring every specific shortcut/side/kid variation when provided.
   - Add `POST /api/v1/meals/retry-failed` to re-queue all failed enrichments in one click.
4. **Recipe URL `403` Resilience (Zero Dead Ends):**
   - Upgrade `HttpRecipeFetcher` to enable HTTP/2 (`httpx[http2]`) and send standard polite headers (`Accept`, `Accept-Language`), while strictly respecting genuine `403`/WAF rejections (never attempting to bypass anti-bot/CAPTCHA gates).
   - Extend `POST /api/v1/meals/{meal_id}/enrich` with optional `pasted_text` (enrich from user-pasted recipe text while preserving the clickable `source_url`) and `title_only: bool` (enrich from title/notes while skipping URL fetch).
5. **Shopping List Polish:**
   - Prioritize plan-matched and `is_featured=True` starred deals first when matching weekly deals onto shopping list items.
   - Support `allow_staples_only: bool = False` on `POST /api/v1/shopping-lists/generate` so users without a meal plan yet can still build a clean staples-only shopping list (default `False` preserves existing `404` API behavior & tests).
6. **Preferred Food Blogs (`preferred_recipe_sites`):**
   - Store trusted recipe domains inside `households.settings_json["preferred_recipe_sites"]` (zero new tables), expose on `HouseholdOut` / `PATCH /api/v1/households/current`, and prioritize `site:` SearXNG queries during Stage 2 planner discovery.
7. **Surface Onboarding Fetch Errors:** Stop silently swallowing API errors into `[]` on `OnboardingPage.tsx`.

### Explicit Non-Goals (Out of Scope for Phase 1F)
Do **NOT** redesign overall page layouts, navigation chrome, meal-card read-first views, onboarding stepper structure, or store brand logos here—those belong to the dedicated **UX Refinement Sprint** (`docs/05-ux-refinement-design-brief.md`) immediately following this PR.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0007_mvp_functional_polish.py`
- `revision = "0007"`, `down_revision = "0006"`.
- `upgrade()`:
  1. Add column `image_url: sa.String(1000), nullable=True` to `store_deals` (also update `backend/app/deals/models.py`).
  2. Data update (safe & idempotent):
     ```sql
     UPDATE household_stores
     SET search_url_template = 'https://www.hannaford.com/search?keyword={query}'
     WHERE chain_slug = 'hannaford'
       AND search_url_template = 'https://www.hannaford.com/search/product?keyword={query}';
     ```
- `downgrade()`:
  1. Drop column `image_url` from `store_deals`.
  2. Revert the `hannaford` search template data update cleanly (or leave harmlessly reversible).

Also update `backend/app/households/presets.py` so Hannaford's preset `search_url_template` is `"https://www.hannaford.com/search?keyword={query}"`.

---

## 3. Backend Changes

### 3.1 Flipp Flyer Food Photos (`adapters/flyers/`, `deals/`)
- `backend/app/adapters/flyers/base.py`: add optional `image_url: str | None = None` on `RawStoreDeal`.
- `backend/app/adapters/flyers/flipp_adapter.py`:
  - Helper `_extract_image_url(item: dict[str, Any]) -> str | None`: check keys in priority order `("clean_image_url", "clipping_image_url", "large_image_url", "image_url")`; return the first non-empty string whose parsed scheme is `"https"` with a valid hostname (reject `http://`, `javascript:`, or data URIs; truncate/reject if `> 1000` chars).
  - Populate `RawStoreDeal.image_url`.
- `backend/app/deals/models.py`, `schemas.py`, `service.py`:
  - Persist `image_url` on `StoreDeal` during Flipp refresh (including updating `image_url` on stable-ID updated rows!).
  - Expose `image_url: str | None = None` on `StoreDealOut` (optional on `DealCreateRequest` too, validated `https://` if set).

### 3.2 `OpenAILLMAdapter` `<think>` Tag Stripping (`adapters/llm/openai_adapter.py`)
- Update `_strip_json_fences(content: str) -> str` (or add `_clean_json_output(content: str) -> str`):
  - First strip any `<think>...</think>` blocks (`re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL | re.IGNORECASE)`), then strip optional markdown code fences (` ```json ... ``` `).
  - Add unit test in `backend/tests/test_adapters.py` confirming `<think>reasoning here</think>\n```json\n{"ok": true}\n```` parses cleanly on the first attempt without needing a retry!

### 3.3 `HttpRecipeFetcher` & Recipe `403` Fallbacks (`adapters/recipes/`, `meals/`)
- `backend/pyproject.toml`: add `h2>=4.1` (or `httpx[http2]>=0.27`) so `httpx.AsyncClient(http2=True, ...)` works cleanly.
- `backend/app/adapters/recipes/http_fetcher.py`:
  - Enable `http2=True` on `httpx.AsyncClient`.
  - Send standard polite headers:
    - `Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8`
    - `Accept-Language: en-US,en;q=0.9`
    - Standard browser-compatible `User-Agent` (avoiding unfamiliar bare custom bot UA strings that trigger generic WordPress 403s, while **strictly respecting** any `403` / CAPTCHA / WAF refusal without attempting to bypass it).
  - Keep existing `PublicIPNetworkBackend` SSRF protection, 3-redirect cap, 2 MB size cap, and 15s timeout 100% intact!
- `backend/app/meals/enrichment.py`:
  - Upgrade the enrichment system/user prompt for **"Less Is More"** casual meals:
    - Explicitly instruct: *"If the user provides only a short dish name (e.g. 'Beef tacos', 'Cheese burgers', 'Spaghetti'), expand it into a practical, realistic family-of-5 weeknight dinner with typical grocery ingredients, sensible prep/cook minutes, simple components, and a helpful kid_variation_notes suggestion (such as holding back seasoning/sauce). If the user provides specific sides, shortcuts (e.g. frozen Spanish rice), or kid tweaks, preserve every detail they gave."*
  - Support `skip_url_fetch: bool = False` in `enrich_meal_task(...)`: when `True`, skip calling `recipe_fetcher.fetch(source_url)` and enrich directly from `meal.title` + `meal.raw_input` (keeping `meal.source_url` untouched as a clickable reference!).
- `backend/app/meals/router.py` & `schemas.py`:
  - Add optional body `MealEnrichRequest | None = None` on `POST /api/v1/meals/{meal_id}/enrich`:
    - `pasted_text: str | None = Field(default=None, max_length=12000)` *(when supplied: saves into `meal.raw_input`, marks `pending`, and runs enrichment with `skip_url_fetch=True`!)*
    - `title_only: bool = False` *(when `True`: marks `pending` and runs enrichment from `meal.title` + existing `raw_input` with `skip_url_fetch=True`, even when `raw_input` is empty and only `title` exists!)*
    - Keep zero-body `POST /api/v1/meals/{meal_id}/enrich` 100% backward-compatible!
  - Add `POST /api/v1/meals/retry-failed` (`202`, `CurrentContext`) → finds all meals in `ctx.household_id` with `enrichment_status == "failed"` (that have `raw_input`, `source_url`, or `title`), marks them `"pending"`, clears `enrichment_error`, schedules enrichment tasks, and returns `RetryFailedMealsResponse(queued_count=..., meal_ids=...)`.

### 3.4 Shopping List Deal Priority & Staples-Only Mode (`shopping/`)
- `backend/app/shopping/schemas.py`: add `allow_staples_only: bool = False` on `ShoppingListGenerateRequest`.
- `backend/app/shopping/router.py`:
  - When `plan is None`:
    - If `not data.allow_staples_only`: preserve existing `404` (`"Generate a meal plan for this week before building a shopping list."`).
    - If `data.allow_staples_only`: generate/update a `ShoppingList` with `meal_plan_id = None` for `(ctx.household_id, week)` containing active staples (matching `data.staple_cadences`, preserving manual items & prior statuses on rebuild!).
  - Deal matching priority: order weekly `StoreDeal` rows by `(deal.id in plan_matched_deal_ids) DESC, StoreDeal.is_featured.desc(), StoreDeal.updated_at.desc()` so plan-matched and starred deals always win when multiple stores run sales on the same ingredient!

### 3.5 Preferred Food Blogs (`households/`, `planner/`)
- Helper `normalize_recipe_domains(domains: list[str]) -> list[str]`:
  - Accepts entries like `"https://www.budgetbytes.com/recipes/"` or `"SkinnyTaste.com"` → strips scheme/path/leading `www.`, lowercases, validates hostname characters (`^[a-z0-9.-]+\.[a-z]{2,}$`), deduplicates preserving order, caps at `20` domains.
- `backend/app/households/schemas.py` & `service.py`:
  - Expose `preferred_recipe_sites: list[str]` on `HouseholdOut` (read from `(household.settings_json or {}).get("preferred_recipe_sites", [])`).
  - Accept optional `preferred_recipe_sites: list[str] | None = None` on `HouseholdUpdateRequest` (persisting normalized list into `settings_json` without clobbering other keys!).
- `backend/app/planner/engine.py`:
  - Read `preferred_sites = (context.household.settings_json or {}).get("preferred_recipe_sites", [])`.
  - When `preferred_sites` is non-empty and `desired_new > 0`, build Query 1 scoped to up to the first 5 trusted domains (`(site:budgetbytes.com OR site:skinnytaste.com) easy family weeknight dinner {ingredient}`) and Query 2 as an open fallback query (so discovery prioritizes favorite blogs without returning empty if a blog has no match for a specific sale item!).

---

## 4. Minimal Frontend Wiring (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types`. Keep UI edits clean and targeted (full visual redesign happens in the next UX Refinement Sprint):
1. **`OnboardingPage.tsx`:** If `presets.isError` or `stores.isError` or `starterPack.isError`, display a clear error banner with a **Retry** button instead of silently rendering an empty store list.
2. **`DealsPage.tsx`:** When `deal.image_url` is set, render a crisp lazy-loaded thumbnail (`size-12 rounded-lg object-cover`) with an `onError` handler that hides broken images cleanly.
3. **`MealsPage.tsx` & `MealDetailPage.tsx`:**
   - Show a concise `enrichment_error` snippet on failed meal cards.
   - Add a **"Retry All Failed"** button on `/meals` whenever 1+ meals have `enrichment_status === "failed"`.
   - On failed meals (especially `403` URL fetches), offer two clean fallback controls: **"Paste Recipe Text"** (inline textarea submitting `{pasted_text}` to `POST /api/v1/meals/{id}/enrich`) and **"Enrich from Title"** (`{title_only: true}`).
4. **`SettingsPage.tsx`:** Add a clean **"Favorite Food Blogs"** card/section inside Settings where users can add/remove trusted recipe domains (e.g., `budgetbytes.com`, `recipetineats.com`, `skinnytaste.com`).
5. **`ShoppingPage.tsx`:** When no list exists and `POST /generate` returns `404` (or check current meal plan query), show a clear friendly notice (*"No meal plan for this week yet"*) with a link to **"Plan My Week"** (`/`) AND a **"Build Staples-Only List"** button (`allow_staples_only: true`).

---

## 5. Required Tests

### Backend (`pytest`, 100% offline)
1. `test_adapters.py`:
   - `OpenAILLMAdapter.complete_json` strips `<think>...</think>` blocks (with and without markdown fences) cleanly.
   - `FlippFlyerAdapter.parse_flipp_items` extracts `https://` `image_url` in priority order and rejects `http://` / `javascript:` URLs.
2. `test_stores_and_staples.py`:
   - Hannaford preset uses `https://www.hannaford.com/search?keyword={query}`.
   - `PATCH /api/v1/households/current` normalizes and persists `preferred_recipe_sites` inside `settings_json` without clobbering other `settings_json` keys; rejects malformed domains (`422`).
3. `test_meals.py`:
   - `POST /api/v1/meals/{id}/enrich` with `pasted_text` and with `title_only=True` skips `recipe_fetcher.fetch`, preserves `source_url`, and enriches cleanly.
   - `POST /api/v1/meals/retry-failed` re-queues ONLY failed meals belonging to `ctx.household_id` (multi-tenant verified!).
4. `test_planner.py`:
   - Stage 2 `_search_queries` builds a `site:`-scoped query when `preferred_recipe_sites` is configured alongside an open fallback query.
5. `test_shopping_and_feedback.py`:
   - Starred (`is_featured=True`) deal wins over an unstarred deal for the same canonical ingredient.
   - `POST /api/v1/shopping-lists/generate` with `allow_staples_only=True` builds a valid staples-only list when no meal plan exists (while default `False` still returns `404`).
6. Alembic `upgrade head` → `downgrade -1` (`0006`) → `upgrade head` succeeds cleanly, including verifying the Hannaford data migration updates old `/search/product?keyword=` rows.

### Frontend (`vitest`)
- `deals.test.tsx`: renders deal thumbnail when `image_url` is present.
- `meals.test.tsx`: displays failed `enrichment_error`, triggers **Retry All Failed**, and triggers **Paste Recipe Text** / **Enrich from Title** fallback.
- `onboarding_and_staples.test.tsx`: displays error banner on `store-presets` error; manages **Favorite Food Blogs** in Settings.
- `shopping_and_feedback.test.tsx`: triggers **Build Staples-Only List** when no meal plan exists.
- All existing tests remain green!

---

## 6. Acceptance Criteria

1. Alembic `0007_mvp_functional_polish.py` adds `store_deals.image_url`, migrates legacy Hannaford search templates to `/search?keyword={query}`, and downgrades cleanly.
2. `FlippFlyerAdapter` captures validated `https://` flyer images and displays them on `/deals`.
3. `OpenAILLMAdapter` strips `<think>...</think>` blocks cleanly; `enrichment.py` expands minimal 2–3 word casual titles cleanly while preserving detailed user inputs.
4. `403`-blocked recipe URLs have zero-dead-end fallbacks (**Paste Recipe Text** & **Enrich from Title**), plus **Retry All Failed** on `/meals`.
5. Preferred food blogs persist in `settings_json` and prioritize Stage 2 SearXNG discovery.
6. Shopping list prioritizes starred/plan-matched deals and supports **Staples-Only** generation cleanly.
7. OpenAPI JSON/TS types are regenerated and every check in `AGENTS.md` passes with zero errors.
