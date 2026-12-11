# Spec: PLANNER-2 — Complete Entrees with Automatic Sides, Appetizer/Snack Filtering & Health Style Controls

> **Spec ID:** `PLANNER-2`  
> **Status:** Ready for Devin.ai *(run after `UX5-A` merges to `main`)*  
> **Target Branch:** `feat/planner-2-complete-entrees-and-health-controls`  
> **Recommended Devin Model:** Higher *(cross-cutting recipe scraper category extraction, deterministic non-dinner/snack filtering, Stage 2/3/enrichment prompting for complete meals & health focus, plus Settings & This Week UI controls)*  
> **Prerequisites:** `UX5-A` merged (`main` at Alembic `0022`; **zero DB migrations required!**)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0014-fast-two-phase-meal-planning.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`, `docs/specs/planner-1-variety-engine-and-ratio-slider.md`

---

## 1. Objective

Eliminate lightweight appetizer/snack/novelty recipes (e.g., *"Air fryer corndog bites"*) from weekly dinner generation and give households clean, low-friction controls to steer generation toward **complete entrees with balanced vegetable/starch sides** and **healthier whole-food dinners**—with **zero database migrations** (all settings stored cleanly in existing `households.settings_json` JSONB and projected into `HouseholdProfile` JSON):

1. **Always-On Deterministic Appetizer, Snack & Novelty-Bite Rejection (`http_fetcher.py`, `planner/engine.py`):**
   - Extract Schema.org `recipeCategory` (`scraper.category()`) onto `ScrapedRecipe.category` inside `HttpRecipeFetcher` and deterministically filter out `Appetizer`, `Snack`, `Side Dish`, `Dessert`, `Drink`, `Dip`, and `Condiment` candidates before Stage 3 ever sees them.
   - Expand `_NON_DINNER_RE` to block snack/appetizer/novelty traps (`corndog` / `corn dog`, `appetizer`, `snack`, `finger food`, `party dip`, `cheese ball`, `mozzarella sticks`, `jalapeño poppers`, `pizza rolls`, `pretzel bites`, `crostini`, `bruschetta`, `deviled eggs`, etc., plus novelty `bites` unless paired with an explicit dinner entree cue like `bowl` or `with potatoes`/`with rice`), require `>= 4` ingredients for scraped dinner candidates, and run `_is_non_dinner_candidate()` inside `_sanitize_new_meal()` so LLM-invented snack titles are also rejected deterministically!
2. **Complete Dinners with Automatic Side Pairing (`complete_meals_with_sides`, Default: `True`):**
   - When enabled, recipe enrichment automatically checks whether a planned dinner is already a complete all-in-one meal (soup/stew, bowl, stir-fry over rice, loaded pasta, tacos) or a standalone main protein/entree (e.g., *Air Fryer Salmon*, *Garlic Herb Pork Chops*). For standalone mains, enrichment adds **1–2 practical, complementary `side` components** (a vegetable and/or starch fitting the dish's cuisine, health focus, and weeknight pace) **and includes their ingredients in `ingredients`** so they automatically flow to the Shopping List!
3. **Health & Nutrition Style Controls (`health_focus` + `nutrition_goals`):**
   - **3-level `health_focus` setting** (stored in `settings_json`, default `"balanced"`, overridable per-week inside `Customize this week`!):
     - `"flexible"` — *Flexible / Comfort* (hearty comfort classics & everyday favorites)
     - `"balanced"` *(default)* — *Balanced Everyday* (real whole-food entrees with vegetables & proteins; skips novelty snacks)
     - `"healthy"` — *Healthy & Whole-Food* (lean proteins, veggie-forward plates, whole grains, minimal heavy cream/breading/processed shortcuts)
   - **Optional `nutrition_goals` tags** (multi-select chips in Settings, stored in `settings_json`): `high_protein` (*High-Protein*), `veggie_forward` (*Veggie-Forward*), `whole_foods` (*Whole / Minimally Processed*), `lower_carb` (*Lighter / Lower-Carb*), `budget_friendly` (*Budget-Friendly*).
   - Compiled into `HouseholdProfile` JSON (`deterministic` + `llm_brief`) and wired cleanly through Stage 2 web search queries, Stage 3 weekly planning, and Phase 2 recipe enrichment!

### Explicit Non-Goals (Out of Scope for PLANNER-2)
- **Zero Alembic migrations** (stay at Alembic `0022`).
- Do **NOT** add calorie/macro tracking tables or numerical macro targets.
- Do **NOT** touch Onboarding steps (`Balanced Everyday` + `Complete dinners ON` work out of the box as sensible defaults for all new households!).
- Keep `pytest`, `vitest`, and Playwright E2E 100% offline.

---

## 2. Backend Specification (`backend/`)

### 2.1 Household Settings & `HouseholdProfile` Wiring (`households/`)
1. **`backend/app/households/models.py`:**
   - Add helper properties on `Household` reading from `self.settings_json`:
     - `health_focus -> Literal["flexible", "balanced", "healthy"]` (default `"balanced"`)
     - `nutrition_goals -> list[str]` (default `[]`)
     - `complete_meals_with_sides -> bool` (default `True`)
2. **`backend/app/households/schemas.py` & `presets.py`:**
   - Define `HealthFocus = Literal["flexible", "balanced", "healthy"]`.
   - Define `NUTRITION_GOAL_LABELS: dict[str, str]` (`"high_protein": "High-Protein"`, `"veggie_forward": "Veggie-Forward"`, `"whole_foods": "Whole / Minimally Processed"`, `"lower_carb": "Lighter / Lower-Carb"`, `"budget_friendly": "Budget-Friendly"`).
   - Expose `health_focus: HealthFocus = "balanced"`, `nutrition_goals: list[str] = Field(default_factory=list, max_length=10)`, and `complete_meals_with_sides: bool = True` on `HouseholdOut`, and optional updatable fields on `HouseholdUpdateRequest` (validating `nutrition_goals` slugs against known keys or normalized lowercase strings, deduplicated, max 10).
3. **`backend/app/households/service.py`:**
   - Persist `health_focus`, `nutrition_goals`, and `complete_meals_with_sides` into `household.settings_json` inside `update_household()` (copying `dict(household.settings_json or {})` before assignment!).
4. **`backend/app/households/profile.py`:**
   - Add `health_focus: HealthFocus = "balanced"`, `nutrition_goals: list[str] = Field(default_factory=list)`, and `complete_meals_with_sides: bool = True` to `HouseholdProfileFacts` (`deterministic`) and populate them inside `compile_deterministic_facts()`.
   - Reflect `health_focus` & `nutrition_goals` in `fallback_profile_brief()` and `_profile_prompt()` so synthesized `cooking_persona`, `weeknight_strategy`, and `search_query_themes` align naturally!

### 2.2 Recipe Category Extraction (`backend/app/adapters/recipes/`)
1. **`backend/app/adapters/recipes/base.py`:**
   - Add `category: str | None = None` to `ScrapedRecipe`.
2. **`backend/app/adapters/recipes/http_fetcher.py`:**
   - In `parse_recipe_html(html: str, final_url: str)`:
     - Extract `raw_category = _safe_call(scraper, "category")` (handle `str` or `list[str]` by joining non-empty strings with `", "`, capped at 200 chars) and set `ScrapedRecipe.category`.
3. **`backend/app/adapters/recipes/stub.py`:**
   - Set `category="Main Course"` on the default `ScrapedRecipe` returned by `StubRecipeFetcher.fetch()`.

### 2.3 Deterministic Appetizer/Snack Filtering, Health-Aware Discovery & Planning (`backend/app/planner/`)
1. **`backend/app/planner/schemas.py`:**
   - Add optional per-week override `health_focus: HealthFocus | None = None` to `MealPlanGenerateRequest`.
2. **Tighter Non-Dinner / Appetizer / Snack Filter (`backend/app/planner/engine.py`):**
   - Add `_NON_DINNER_CATEGORY_RE` matching `appetizer`, `snack`, `side dish`, `dessert`, `drink`, `beverage`, `cocktail`, `breakfast`, `brunch`, `condiment`, `dip`, `sauce`, `baking`, `candy`, `bread` and `_DINNER_CATEGORY_CUES_RE` matching `main`, `dinner`, `entree`, `entrée`, `supper`.
     - If `scraped.category` matches `_NON_DINNER_CATEGORY_RE` and does NOT match `_DINNER_CATEGORY_CUES_RE`, `_is_non_dinner_candidate()` returns **`True`**!
   - Expand `_NON_DINNER_RE` to also catch:
     - `appetizers?`, `snacks?`, `finger foods?`, `party dips?`, `cheese balls?`, `crostini`, `bruschetta`, `mozzarella sticks?`, `jalape[nñ]o poppers?`, `corn ?dogs?`, `pizza rolls?`, `pretzel bites?`, `deviled eggs?`, `party mix`, `trail mix`, `spinach artichoke dip`, `cheese dip`, `dip recipe`, `guacamole`, `hummus`, `salsa recipe`, `seasoning mix`, `spice rub`, `salad dressing`, `marinade`, `gravy recipe`, and standalone `\bbites\b`.
   - Expand `_SAVORY_DINNER_CUES_RE` carefully so real dinner entrees are never falsely blocked (e.g., `meatloaf`, `chicken pot pie`, `shepherd'?s pie`, `savory`, `flatbread pizza`, `steak bites.*(?:potato|rice|bowl|dinner|skillet)`, `salmon bites.*(?:rice|bowl|veggie|dinner)`, `chicken bites.*(?:rice|bowl|potato|dinner)` — notice `"air fryer corndog bites"` does NOT match `_SAVORY_DINNER_CUES_RE` and IS cleanly rejected!).
   - Tighten `_is_clean_scrape(scraped)` for Stage 2 discovery: require `len(scraped.raw_ingredients) >= 4` (or `fallback_text` length `>= 200` chars) so 2-ingredient frozen novelty heat-ups are skipped!
   - Call `_is_non_dinner_candidate(new_meal.title, new_meal.source_url or "", scraped)` inside `_sanitize_new_meal(...)` so even LLM-invented appetizer/snack titles without URLs are deterministically rejected in Stage 4!
3. **Health-Aware Stage 2 Queries (`_search_queries` in `backend/app/planner/engine.py`):**
   - Resolve `effective_health_focus = data.health_focus or context.household.health_focus`.
   - When searching with `appliance == "air fryer"`, prefer `"main dish"` / `"entree"` wording instead of `"easy air fryer"` so SearXNG returns real entrees rather than snack bites!
   - When `effective_health_focus == "healthy"` (or `"whole_foods"` / `"veggie_forward"` in `nutrition_goals`), bias queries with `"healthy"` / `"balanced"` + `"main dish recipe"` (and when `"high_protein"` is active, include `"high protein"` on one query lane).
4. **Stage 3 System Prompt & Profile Contract (`_planner_system_prompt`, `_household_profile_prompt_block`):**
   - Always include in `PLANNER_SYSTEM_PROMPT`:
     `"Every slot must be a substantial, real dinner entree—never an appetizer, snack, finger-food bite, dip, dessert, or standalone side dish."`
   - Include `health_focus` (using the per-week override if supplied!), `nutrition_goals`, and `complete_meals_with_sides` inside `[HOUSEHOLD PROFILE CONTRACT]`.
   - Append concise health-style guidance to `_planner_system_prompt()` based on `effective_health_focus`:
     - `"healthy"`: `"Prioritize nutritious, whole-food dinners with lean proteins, plenty of vegetables, and whole grains; avoid breaded/fried novelty snacks, heavy cream-laden dishes, and ultra-processed convenience entrees."`
     - `"balanced"`: `"Focus on well-rounded everyday family dinners featuring real proteins and vegetables; avoid novelty snack foods or appetizer-style heat-ups."`
     - `"flexible"`: *(keep comfort classics and family favorites welcome while still enforcing real dinner entrees!)*.

### 2.4 Automatic Side Pairing & Health Alignment in Recipe Enrichment (`backend/app/meals/enrichment.py`)
- In `_enrich_meal_task()`, load `complete_meals_with_sides = household.complete_meals_with_sides`, `health_focus = household.health_focus`, and `nutrition_goals = household.nutrition_goals` alongside `enable_kid_forks`.
- Pass them into `_enrichment_user_prompt(...)`:
  - **When `complete_meals_with_sides` is `True`** (and `source_type in {"ai_discovered", "recipe_url"}` or a short casual title without user-specified sides):
    - Add clear instruction:
      `"Complete Dinner Rule: Ensure the meal is a full, balanced family dinner. If the dish is already a complete all-in-one meal (e.g., soup/stew with protein & veg, rice/grain bowl, stir-fry with rice & vegetables, pasta with protein & veg, tacos/fajitas with toppings), keep it as-is. If the recipe is a standalone protein or main dish without sides (e.g., baked salmon, pork chops, grilled chicken thighs), add 1–2 quick, practical complementary components with role='side' (a vegetable and/or starch matching the dish's cuisine and weeknight pace), write brief cooking steps for each side, and include their grocery ingredients in 'ingredients' so they flow onto the shopping list."`
  - **Health Focus & Nutrition Goals Hint:**
    - When `health_focus == "healthy"` (or `nutrition_goals` is non-empty): instruct enrichment to keep added sides & recipe phrasing aligned (e.g., roasted/steamed vegetables, crisp salads, brown rice/quinoa/sweet potatoes for `"healthy"`, honoring active `nutrition_goals` like `lower_carb` → extra veggies/salad instead of heavy starch sides, `high_protein` → generous protein portions!).
  - **Allergen Safety Preserved:** Remember `_allergen_in_source_evidence` / `introduced_hits` in `enrichment.py`! Instruct enrichment NEVER to add a side containing any household hard allergen (pass `household_allergies` into `_enrichment_user_prompt()` so the LLM never accidentally adds buttered rolls to a milk/wheat-allergic family's meal!).

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:**
   - Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Settings Page (`frontend/src/pages/SettingsPage.tsx`):**
   - Inside **Household Defaults** (right near `New meal ratio` and `Enable Kid Fork notes`), add:
     1. **Health & Meal Style** (`aria-label="Health & meal style"`): 3 clean `aria-pressed` chips/buttons:
        - `Flexible / Comfort` (`"flexible"`)
        - `Balanced Everyday` (`"balanced"`)
        - `Healthy & Whole-Food` (`"healthy"`)
        - Brief 1-line helper text beneath explaining the selected mode.
     2. **Nutrition focus *(optional)***: multi-select `aria-pressed` chips (`High-Protein`, `Veggie-Forward`, `Whole / Minimally Processed`, `Lighter / Lower-Carb`, `Budget-Friendly`).
     3. **Complete dinners checkbox** (matching `Enable Kid Fork notes` style):
        - Label: **`Include veggie & starch sides with standalone entrees`**
        - Subtitle: *"Automatically adds 1–2 quick complementary sides (and their shopping list ingredients) whenever a dinner recipe is just a main dish."*
3. **This Week — `Customize this week` Per-Week Override (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - Add local state `healthFocus` initialized from `session?.household.health_focus ?? 'balanced'`.
   - Inside **`Customize this week`**, add a compact 3-button **`Meal style`** selector (`Flexible` / `Balanced` / `Healthy`, `aria-pressed`) passed as `health_focus` into `POST /api/v1/meal-plans/generate` (without overwriting the saved Settings default!).
   - Show the active style concisely in the collapsed summary when customized or set to `healthy` (e.g. `5 dinners · 50% new · Healthy · Deals on`).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Appetizer / Snack / Corndog-Bites Rejection:**
   - `parse_recipe_html()` extracts Schema.org `recipeCategory` into `ScrapedRecipe.category`.
   - `_is_non_dinner_candidate()` rejects `"Air Fryer Corndog Bites"`, `"Jalapeño Poppers"`, `"Party Cheese Dip"`, and any recipe with `scraped.category == "Appetizer"` or `"Snack"`, while accepting `"Pan-Seared Salmon with Broccoli"`, `"Chicken Pot Pie"`, and `"Garlic Steak Bites Bowl with Rice"`.
   - `_is_clean_scrape()` rejects a 2-ingredient snack stub (`["frozen corndogs", "cooking spray"]`) and accepts real `>= 4`-ingredient dinner recipes.
   - `_sanitize_new_meal()` deterministically rejects an LLM-invented `"Air Fryer Corndog Bites"` proposal even when `source_url` is `None`.
2. **Health Focus, Nutrition Goals & Complete-Meals Settings:**
   - `PATCH /api/v1/households/current` persists `health_focus`, `nutrition_goals`, and `complete_meals_with_sides` in `settings_json` and reflects them in `GET /api/v1/households/profile`.
   - `_search_queries()` includes healthy/main-dish cues when `health_focus == "healthy"` and avoids `"easy air fryer"` snack traps.
   - `_weekly_prompt()` / `_planner_system_prompt()` honor per-week `data.health_focus` override and include the non-appetizer rule.
   - `_enrichment_user_prompt()` includes the Complete Dinner side-pairing rule when `complete_meals_with_sides=True` (plus household hard-allergen exclusion reminder!) and omits side-pairing when `complete_meals_with_sides=False`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- `SettingsPage` tests verify toggling `Health & meal style` (`aria-pressed`), toggling `Nutrition focus` chips, toggling `Include veggie & starch sides with standalone entrees`, and persisting via `PATCH /api/v1/households/current`.
- `WeeklyPlanSection` (`planner.test.tsx`) tests verify selecting `Healthy` inside `Customize this week` passes `health_focus: 'healthy'` to `POST /api/v1/meal-plans/generate`.
- `scripts/run_e2e.sh` passes all **31/31** Playwright E2E tests cleanly (including Desktop + Mobile `390px` zero horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green).
