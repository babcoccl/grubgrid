# Spec: ONBOARD-7 — Curated Food Blog Directory with Descriptions in Onboarding & Settings

> **Spec ID:** `ONBOARD-7`  
> **Status:** Ready for Devin.ai *(zero DB migrations, 100% offline — backend preset catalog + OpenAPI typegen + shared frontend picker)*  
> **Target Branch:** `feat/onboard-7-curated-food-blog-directory`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(high-craft selectable blog cards, responsive mobile/desktop grid, backend preset catalog + OpenAPI typegen)*  
> **Outpost Required:** **No** *(100% offline pytest + Vitest + Playwright E2E; zero LLM prompt/schema edits)*  
> **Prerequisites:** Latest `main` (post-`ONBOARD-6`, Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `backend/app/households/presets.py`, `backend/app/households/router.py`, `frontend/src/components/onboarding/FavoriteMealsStep.tsx`, `frontend/src/pages/SettingsPage.tsx`

---

## 1. Objective

Make it effortless for families to pick great food blogs for meal inspiration—without needing to memorize blog domains—by replacing the 6 bare domain strings in Onboarding Step 3 and the empty text box in Settings with a **curated 25-blog directory** featuring clear 1-sentence descriptions grouped across 6 themes (**Quick & Easy**, **Healthy & Whole-Food**, **Kid-Friendly & Budget**, **Elevated Comfort & Baking**, **Asian & Pacific**, and **Mediterranean, Latin & Indian**):
1. **Single Backend Catalog (`GET /api/v1/households/recipe-sites`):** Define `RECIPE_SITE_CATALOG` in `backend/app/households/presets.py` right beside `CUISINE_CATALOG` and `APPLIANCE_CATALOG` (zero DB migrations!).
2. **Shared `<RecipeSitePicker />` Component:** Renders crisp, scannable selectable blog cards (Name, quiet domain, theme pill, checkmark, and 1-sentence description), category filter tabs, and the custom domain input.
3. **Onboarding Step 3 (`FavoriteMealsStep.tsx`):** Show **`Food blogs for inspiration (optional)`** **directly visible right below Tier 2 (Cuisines)**—smartly surfacing **6 recommended blog cards** dynamically matched to the Weeknight Vibe & Cuisines the user just selected above, with a clean **`Browse all 25 by theme`** expandable filter view so it feels helpful and inspiring without turning into a 25-card wall! Keep **Recipe URLs**, **Quick Standbys**, and **Manual Favorite Meals** tucked in the collapsed `+ Already have favorite recipes to import? (optional)` disclosure.
4. **Settings (`SettingsPage.tsx` → `Favorite Food Blogs`):** Upgrade `Favorite Food Blogs` to reuse `<RecipeSitePicker />` so households can browse all 25 blogs by theme, toggle favorites in 1 tap, or add any custom domain—fully integrated with `UX6-E`'s dirty tracking and Save button!

---

## 2. Backend Scope (Zero DB Migrations)

### 2.1 Schema (`backend/app/households/schemas.py`)
Add `RecipeSitePresetOut`:
```python
RecipeSiteCategory = Literal[
    "quick_easy",
    "healthy",
    "kid_friendly",
    "comfort_classics",
    "asian",
    "global",
]


class RecipeSitePresetOut(BaseModel):
    domain: str
    name: str
    category: RecipeSiteCategory
    category_label: str
    description: str
    vibe_tags: list[str] = Field(default_factory=list)
    cuisine_tags: list[str] = Field(default_factory=list)
```

### 2.2 Curated 25-Blog Catalog (`backend/app/households/presets.py`)
Define `RECIPE_SITE_CATALOG: list[RecipeSitePresetOut]` containing all 25 curated blogs (preserving all 6 prior blogs + 19 dinner-focused additions across 6 themes):

1. **`quick_easy` — `"Quick & Easy"`**
   - `recipetineats.com` — **RecipeTin Eats**: `"Fast, foolproof everyday dinners with bold flavor and super-clear step-by-step instructions."` (`vibe_tags=["balanced", "quick_weeknights", "kid_friendly"]`, `cuisine_tags=["american", "asian", "italian", "mexican"]`)
   - `damndelicious.net` — **Damn Delicious**: `"Quick 30-minute weeknight dinners, sheet-pan meals, and one-pot pastas using supermarket staples."` (`vibe_tags=["balanced", "quick_weeknights"]`, `cuisine_tags=["american", "asian", "italian", "mexican"]`)
   - `pinchofyum.com` — **Pinch of Yum**: `"Modern, approachable weeknight meals, SOS quick dinners, and cozy bowls made for busy evenings."` (`vibe_tags=["balanced", "quick_weeknights", "veggie_forward"]`, `cuisine_tags=["american", "healthy_bowls", "soups_stews", "asian"]`)
   - `gimmesomeoven.com` — **Gimme Some Oven**: `"Speedy skillet dinners, fresh salads, soups, and low-ingredient weeknight shortcuts."` (`vibe_tags=["balanced", "quick_weeknights"]`, `cuisine_tags=["american", "mexican", "mediterranean", "soups_stews"]`)
2. **`healthy` — `"Healthy & Whole-Food"`**
   - `skinnytaste.com` — **Skinnytaste**: `"Lighter, high-protein, family-friendly versions of classic comfort foods with everyday ingredients."` (`vibe_tags=["healthy", "high_protein", "lower_carb"]`, `cuisine_tags=["american", "italian", "mexican", "seafood"]`)
   - `downshiftology.com` — **Downshiftology**: `"Clean, minimally processed, naturally gluten-free dinners built around fresh produce and lean proteins."` (`vibe_tags=["healthy", "whole_foods", "high_protein", "lower_carb"]`, `cuisine_tags=["healthy_bowls", "mediterranean", "seafood"]`)
   - `loveandlemons.com` — **Love and Lemons**: `"Bright, vegetable-forward seasonal dinners, hearty grain bowls, and fresh meatless nights."` (`vibe_tags=["healthy", "veggie_forward", "whole_foods"]`, `cuisine_tags=["healthy_bowls", "mediterranean", "italian", "soups_stews"]`)
   - `minimalistbaker.com` — **Minimalist Baker**: `"Simple, mostly plant-forward and whole-food meals using 10 ingredients or fewer, one bowl, or 30 minutes."` (`vibe_tags=["healthy", "veggie_forward", "whole_foods", "quick_weeknights"]`, `cuisine_tags=["healthy_bowls", "asian", "indian", "mexican"]`)
3. **`kid_friendly` — `"Kid-Friendly & Budget"`**
   - `budgetbytes.com` — **Budget Bytes**: `"Affordable, approachable family dinners designed around low-cost pantry staples and clear value."` (`vibe_tags=["balanced", "budget_friendly", "quick_weeknights", "kid_friendly"]`, `cuisine_tags=["american", "mexican", "italian", "soups_stews"]`)
   - `spendwithpennies.com` — **Spend With Pennies**: `"Classic, picky-eater-friendly comfort dinners, casseroles, and slow-cooker meals kids actually eat."` (`vibe_tags=["flexible", "budget_friendly", "kid_friendly"]`, `cuisine_tags=["american", "comfort", "italian", "soups_stews"]`)
   - `natashaskitchen.com` — **Natasha's Kitchen**: `"Crowd-pleasing family dinners—from crispy chicken and baked salmon to cozy soups—tested for real households."` (`vibe_tags=["balanced", "kid_friendly"]`, `cuisine_tags=["american", "seafood", "italian", "soups_stews"]`)
   - `wellplated.com` — **Well Plated**: `"Wholesome, budget-conscious family dinners, Instant Pot staples, and kid-approved weeknight favorites."` (`vibe_tags=["healthy", "balanced", "budget_friendly", "high_protein", "kid_friendly"]`, `cuisine_tags=["american", "healthy_bowls", "seafood", "soups_stews"]`)
4. **`comfort_classics` — `"Comfort & Chef-Tested"`**
   - `onceuponachef.com` — **Once Upon a Chef**: `"Chef-tested, reliable family classics—roasts, pastas, and polished weeknight mains that always turn out right."` (`vibe_tags=["balanced", "flexible"]`, `cuisine_tags=["american", "italian", "seafood", "comfort"]`)
   - `smittenkitchen.com` — **Smitten Kitchen**: `"Creative, deeply flavorful home cooking from a real home kitchen, spanning cozy stews, skillets, and mains."` (`vibe_tags=["flexible", "balanced"]`, `cuisine_tags=["american", "italian", "comfort", "soups_stews"]`)
   - `halfbakedharvest.com` — **Half Baked Harvest**: `"Rich, cozy, restaurant-style comfort dinners, skillet bakes, and bold seasonal twists for special nights."` (`vibe_tags=["flexible"]`, `cuisine_tags=["american", "comfort", "italian", "mexican"]`)
   - `seriouseats.com` — **Serious Eats**: `"Technique-driven, rigorously tested classics for cooks who want the best possible version of a dish."` (`vibe_tags=["flexible", "balanced"]`, `cuisine_tags=["american", "bbq_southern", "asian", "italian"]`)
   - `sallysbakingaddiction.com` — **Sally's Baking Addiction**: `"Reliable, from-scratch breads, pizza doughs, muffins, breakfast bakes, and family desserts tested to work every time."` (`vibe_tags=["flexible", "kid_friendly"]`, `cuisine_tags=["american", "comfort"]`)
5. **`asian` — `"Asian & Pacific"`**
   - `thewoksoflife.com` — **The Woks of Life**: `"Authentic and takeout-style Chinese and Asian stir-fries, noodle dishes, and family-style rice bowls."` (`vibe_tags=["balanced", "quick_weeknights"]`, `cuisine_tags=["asian"]`)
   - `justonecookbook.com` — **Just One Cookbook**: `"Approachable Japanese home cooking—teriyaki, katsu, udon, curries, and weeknight rice bowls made simple."` (`vibe_tags=["balanced", "kid_friendly"]`, `cuisine_tags=["japanese", "asian", "seafood"]`)
   - `hot-thai-kitchen.com` — **Hot Thai Kitchen**: `"Authentic yet weeknight-friendly Thai curries, stir-fries, and noodle dishes with clear ingredient swaps."` (`vibe_tags=["balanced", "veggie_forward"]`, `cuisine_tags=["thai", "asian"]`)
   - `maangchi.com` — **Maangchi**: `"Approachable Korean home-cooked favorites including bulgogi, bibimbap, savory pancakes, and comforting stews."` (`vibe_tags=["balanced", "high_protein"]`, `cuisine_tags=["asian", "soups_stews"]`)
6. **`global` — `"Mediterranean, Latin & Indian"`**
   - `themediterraneandish.com` — **The Mediterranean Dish**: `"Vibrant olive-oil-forward Greek and Mediterranean grilled meats, sheet-pan seafood, and fresh salads."` (`vibe_tags=["healthy", "whole_foods", "veggie_forward"]`, `cuisine_tags=["mediterranean", "middle_eastern", "seafood", "healthy_bowls"]`)
   - `mexicoinmykitchen.com` — **Mexico in My Kitchen**: `"Traditional home-style Mexican tacos, enchiladas, stews, and salsas built on approachable ingredients."` (`vibe_tags=["balanced", "flexible"]`, `cuisine_tags=["mexican"]`)
   - `indianhealthyrecipes.com` — **Swasthi's Recipes**: `"Family-friendly, reliably spiced Indian curries, dals, biryanis, and weeknight Instant Pot favorites."` (`vibe_tags=["balanced", "healthy", "veggie_forward"]`, `cuisine_tags=["indian"]`)
   - `isabeleats.com` — **Isabel Eats**: `"Easy, crowd-pleasing Mexican and Tex-Mex weeknight dinners—sheet-pan fajitas, skillet bowls, and family tacos."` (`vibe_tags=["balanced", "quick_weeknights", "kid_friendly"]`, `cuisine_tags=["mexican"]`)

### 2.3 Endpoint (`backend/app/households/router.py`)
Add authenticated read-only endpoint mirroring `/cuisines`:
```python
@households_router.get("/recipe-sites")
async def recipe_site_catalog(ctx: CurrentContext) -> list[RecipeSitePresetOut]:
    return RECIPE_SITE_CATALOG
```
Regenerate OpenAPI & TypeScript contracts (`npm run gen:api-types` in `frontend/`).

---

## 3. Frontend Scope — Shared `<RecipeSitePicker />` in Onboarding & Settings

### 3.1 Reusable `RecipeSitePicker` Component (`frontend/src/components/RecipeSitePicker.tsx`)
Build a clean, tactile, mobile-first component supporting two modes (`onboarding` and `settings`):
- **Data:** Fetches `GET /api/v1/households/recipe-sites` via TanStack Query (`queryKey: ['recipe-site-catalog']`, `staleTime: Infinity`).
- **Props:**
  - `selectedSites: string[]`
  - `onChange: (nextSites: string[]) => void`
  - `mode: 'onboarding' | 'settings'`
  - `recommendedCuisines?: string[]` *(from Step 3 Tier 2 or household `preferred_cuisines`)*
  - `recommendedVibes?: string[]` *(e.g. `[healthFocus, ...nutritionGoals, ...(quickWeeknights ? ['quick_weeknights'] : []), ...(enableKidForks ? ['kid_friendly'] : [])]`)*
  - `customInputLabel?: string`, `customButtonLabel?: string` *(so Settings keeps `Favorite food blog domain` + `Add Blog` cleanly for existing E2E tests!)*
- **Smart Recommendation Ranking (`rankRecommendedSites`):**
  - Score each catalog entry by matching `cuisine_tags` (+3 each) and `vibe_tags` (+2 each), breaking ties deterministically by catalog order (ensuring at least 1 popular all-rounder like `budgetbytes.com` or `recipetineats.com` appears if zero filters match yet!).
- **Selectable Blog Card Design (Mobile `1-col`, Desktop `2-col`):**
  - Each card is an accessible `<button type="button" aria-pressed={selected}>` (`min-h-14`, `.card` / warm emerald selected ring + crisp `Check` icon in top-right when selected):
    - **Line 1:** Bold `site.name` + subtle category pill (`site.category_label`)
    - **Line 2:** Quiet domain (`site.domain`, `text-xs muted`)
    - **Line 3:** Crisp 1-sentence `site.description` (`text-xs leading-relaxed text-stone-600 dark:text-stone-300`)
  - Any user-selected custom domain NOT in the 25-blog catalog renders cleanly as a removable pill right above the cards (`aria-label="Remove {domain}"`, `min-h-10`).
- **Mode Behavior:**
  - **`mode="onboarding"` (Visible directly below Tier 2 Cuisines in `FavoriteMealsStep.tsx`!):**
    - Shows **`6` smart-matched recommended cards** immediately in a clean responsive grid (`grid-cols-1 sm:grid-cols-2 gap-2.5`), dynamically updating as the user toggles Tier 1 vibes & Tier 2 cuisines above (always keeping already-selected blogs visible at the top so a selected blog never vanishes!).
    - Right beneath those 6 cards, render a clean toggle (`min-h-11`, `aria-expanded`): **`Browse all 25 blogs by theme`** (with category filter pills: `All`, `Quick & Easy`, `Healthy & Whole-Food`, `Kid-Friendly & Budget`, `Comfort & Chef-Tested`, `Asian & Pacific`, `Mediterranean, Latin & Indian`) + custom domain add form inside the expanded browser!
  - **`mode="settings"` (`SettingsPage.tsx` → `Favorite Food Blogs`):**
    - Shows currently selected blogs cleanly at the top (with `Remove {domain}` buttons, `min-h-10`), followed by the **category filter pill strip** (`Recommended`, `All (25)`, plus all 6 themes) rendering the descriptive selectable blog cards (defaulting to `Recommended` or `Quick & Easy` / `All` cleanly without bloating Settings' vertical height—e.g. defaulting to `Recommended` showing 6 cards with 1 tap to view any theme or `All (25)`!), plus the existing custom blog input (`aria-label="Favorite food blog domain"` + `Add Blog` button) at the bottom!
    - Toggling any card immediately updates `sites` in `SettingsPage`, triggering `UX6-E`'s existing dirty tracking & `Save` button cleanly!

### 3.2 Integrate into `FavoriteMealsStep.tsx` & `SettingsPage.tsx`
1. **`frontend/src/components/onboarding/FavoriteMealsStep.tsx`:**
   - Remove hardcoded `BLOG_SUGGESTIONS`.
   - Render **`Food blogs for inspiration`** (`<RecipeSitePicker mode="onboarding" ... />`) **directly below Tier 2 (`Which cuisines & dinner styles do you enjoy?`)**, visible by default!
   - Update the collapsed power-user disclosure below it to focus strictly on specific recipes: **`Already have specific recipes to import? (optional)`** (holding Quick Family Standbys, Recipe URLs, and Manual Favorite Meals — keeping a friendly label match if any test looks for `/Already have .* recipes/`!).
2. **`frontend/src/pages/SettingsPage.tsx`:**
   - Wire `<RecipeSitePicker mode="settings" ... />` into the `Favorite Food Blogs` section (`#favorite-blogs-settings`), passing `recommendedCuisines={session.household.preferred_cuisines}` and household vibe tags (`health_focus`, `nutrition_goals`, `enable_kid_forks`), and preserving `Favorite food blog domain` + `Add Blog` + `Save Blogs` (`Save`) so existing Settings E2E & unit tests stay green!

---

## 4. Non-Goals (Do Not Scope-Creep)
- Do **NOT** add any database table, column, or Alembic migration.
- Do **NOT** modify LLM prompts, planner scoring, or recipe scraping logic.
- Do **NOT** remove `sallysbakingaddiction.com` or any of the 6 previously suggested domains (all 6 are included in the 25-blog catalog!).
- Keep `>= 16px` mobile inputs, `>= 44×44` primary touch targets, WCAG AA contrast, and zero `375px`/`390px` horizontal overflow.

---

## 5. Verification & Acceptance Criteria
1. **Backend Pytest (`backend/tests/`):**
   - Test `GET /api/v1/households/recipe-sites` requires auth (`401` signed out), returns all 25 entries with unique lowercase root domains, non-empty names/descriptions, valid categories, and includes all 6 prior blogs (`budgetbytes.com`, `skinnytaste.com`, `seriouseats.com`, `halfbakedharvest.com`, `recipetineats.com`, `sallysbakingaddiction.com`).
2. **Frontend Vitest (`frontend/src/tests/`):**
   - `RecipeSitePicker` & `FavoriteMealsStep`: verifies curated blog cards with descriptions appear **directly below Cuisines** without needing to expand a disclosure; selecting Mexican/Asian/Healthy shifts the smart-matched recommendations dynamically; `Browse all 25 blogs by theme` filters across all 6 categories; tapping a blog card toggles selection and persists on `Save & Continue`.
   - `SettingsPage`: verifies `Favorite Food Blogs` renders descriptive blog cards, toggling a card marks the section dirty and saves cleanly, and custom domain entry (`Add Blog`) continues to work.
3. **Playwright E2E (`frontend/e2e/01-onboarding-and-auth.spec.ts`, `03-settings-toggles-appliances-and-schedule.spec.ts`):**
   - Update Step 3 in `01-onboarding-and-auth.spec.ts` to click a visible descriptive blog card directly below Cuisines (and expand `Already have specific recipes to import?` for manual meals & Recipe URLs); confirm zero `375px`/`390px` mobile horizontal overflow!
4. **Quality Gates (`AGENTS.md`):**
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q` all pass.
   - `frontend/`: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass.
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green.
