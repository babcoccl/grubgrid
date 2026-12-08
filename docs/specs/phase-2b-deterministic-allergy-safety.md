# Spec: Phase 2B — Deterministic Allergy & Hidden-Ingredient Safety Engine

> **Spec ID:** `PHASE-2B`  
> **Status:** Ready for Devin.ai *(run after `PHASE-2A` merges)*  
> **Target Branch:** `feat/phase-2b-deterministic-allergy-safety`  
> **Recommended Devin Model:** Higher *(safety-critical deterministic rule engine, negation & hidden-source taxonomy, planner integration, exhaustive edge-case tests)*  
> **Prerequisites:** `PHASE-2A` merged (`main` at Alembic `0009`)  
> **Reference Docs:** `AGENTS.md`, `docs/01-product-vision-and-requirements.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0005-multi-tenant-and-allergy-readiness.md`, `docs/adr/0011-companion-extension-and-safety-engine.md`

---

## 1. Objective

Harden SupperGrid's food allergy protection so it is genuinely safe and trustworthy for households with food allergies (both now and for future public SaaS):
1. **Deterministic Server-Side Safety Engine (`backend/app/safety/allergens.py`):** Evaluate every meal independently of LLM output using an explicit **FDA Top 9 allergen taxonomy**, a **hidden-ingredient source rulebook** (e.g., *soy sauce* → wheat + soy, *pesto* → tree nuts + milk, *worcestershire sauce* → fish, *tahini/hummus* → sesame, *mayonnaise* → eggs), **allergen-scoped negation handling** (e.g., *"gluten-free soy sauce"* clears `wheat` while STILL flagging `soy`!), **ambiguous prepared-item warnings** (e.g., *"taco seasoning"*, *"frozen Spanish rice"*, *"store-bought sauce"* → `"warning"` *"Verify label"*), and **custom user-defined allergens** (e.g., `"strawberries"`, `"mustard"`, `"coconut"`).
2. **Stored Detected Allergen Profile + Live Household Evaluation (`0010_allergen_safety_engine.py`):** Persist detected canonical allergens and rule-engine check timestamps on `meals`, while computing each household's `AllergenAssessment` deterministically against `household.allergies` so updating allergies in Settings takes effect across every meal and plan immediately.
3. **Planner Hard-Enforcement (`backend/app/planner/engine.py`):** Replace ad-hoc string matching in Stage 1 and Stage 4 with `assess_meal_safety()`, guaranteeing zero `"blocked_allergen"` meals ever appear in generated drafts or rerolls, while surfacing `"warning"` badges transparently when a meal includes ambiguous/store-bought ingredients.
4. **Clear, Non-Intrusive Safety UI:** Display crisp `Verify label` (amber) and `Allergen conflict` (red) badges with exact ingredient-level reasons on Meals, Recipe Cards, and This Week—while rendering **zero visual clutter** for households with no configured allergies!

### Explicit Non-Goals (Out of Scope for Phase 2B)
- Do **NOT** implement per-household-member individual allergy profiles yet (Phase 3 — Phase 2B operates on household-level `households.allergies`).
- Do **NOT** implement Taste Profile / Insights Dashboard (Phase 2C).
- Do **NOT** claim medical or clinical certification; include a concise, clear informational disclaimer (*"Always verify packaged food labels for hidden allergens and cross-contamination."*).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0010_allergen_safety_engine.py`
- `revision = "0010"`, `down_revision = "0009"`.
- `upgrade()`:
  - Add columns to `meals` (`backend/app/meals/models.py`):
    - `safety_metadata: JSONB`, not null, server default `'{}'::jsonb` *(stores `{"detected_top9": list[str], "detected_sources": list[{"allergen": str, "ingredient": str, "reason": str}], "ambiguous_ingredients": list[str]}`)*
    - `safety_checked_at: DateTime(timezone=True)`, nullable
- `downgrade()`:
  - Drop `safety_checked_at` and `safety_metadata` from `meals`.

---

## 3. Deterministic Safety Engine (`backend/app/safety/`)

Create `backend/app/safety/__init__.py` and `backend/app/safety/allergens.py` (pure Python, zero DB or LLM imports — blazing fast and 100% unit-testable!).

### 3.1 Canonical FDA Top 9 Taxonomy & Aliases
Normalize household allergy inputs so common user phrasing maps to canonical Top 9 keys (while keeping unknown strings as custom allergens):
- `peanuts` (aliases: `peanut`)
- `tree nuts` (aliases: `tree nut`, `nuts`, `almonds`, `walnuts`, `pecans`, `cashews`, `pistachios`, `hazelnuts`, `pine nuts`)
- `milk` (aliases: `dairy`, `lactose`, `casein`, `whey`)
- `eggs` (aliases: `egg`)
- `wheat` (aliases: `gluten`, `celiac`)
- `soy` (aliases: `soya`, `soybean`, `soybeans`)
- `fish` (aliases: `finfish`)
- `shellfish` (aliases: `crustacean`, `crustaceans`, `mollusk`, `shrimp`, `crab`, `lobster`)
- `sesame` (aliases: `sesame seed`, `sesame seeds`)

### 3.2 Direct & Hidden-Source Rulebook
Define clear, maintainable word-boundary term tables mapping ingredient/meal phrases to one or more canonical Top 9 allergens with human-readable reasons:
- **`peanuts`:** `peanut`, `peanut butter`, `peanut oil`, `groundnut`, `satay`, `arachis`
- **`tree nuts`:** `almond`, `walnut`, `pecan`, `cashew`, `pistachio`, `hazelnut`, `filbert`, `macadamia`, `brazil nut`, `pine nut`, `pesto` *(hidden: pine nuts)*, `marzipan`, `praline`, `gianduja`, `nutella`, `almond milk`, `almond flour`, `cashew cream`
- **`milk`:** `milk`, `cheese`, `butter` *(careful: `"peanut butter"`, `"almond butter"`, `"sunflower butter"`, `"apple butter"`, `"cocoa butter"`, `"butternut squash"` MUST NOT falsely trigger `milk`!!)*, `cream` *(careful: `"coconut cream"`, `"cream of tartar"` MUST NOT falsely trigger `milk`!)*, `yogurt`, `whey`, `casein`, `ghee`, `buttermilk`, `mozzarella`, `cheddar`, `parmesan`, `ricotta`, `feta`, `brie`, `mascarpone`, `gouda`, `provolone`, `monterey jack`, `queso`, `sour cream`, `half-and-half`, `half and half`, `alfredo`, `bechamel`, `béchamel`, `pesto` *(hidden: parmesan)*, `ranch`, `ice cream`
- **`eggs`:** `egg`, `eggs`, `egg yolk`, `egg white`, `mayonnaise`, `mayo`, `aioli`, `meringue`, `hollandaise`, `custard`, `carbonara`, `brioche`, `egg noodle`, `egg noodles`
- **`wheat`:** `wheat`, `all-purpose flour`, `bread flour`, `white flour`, `whole wheat`, `flour` *(careful: `"almond flour"`, `"rice flour"`, `"coconut flour"`, `"corn flour"`, `"oat flour"`, `"chickpea flour"`, `"tapioca flour"`, `"gluten-free flour"` MUST NOT trigger `wheat`!)*, `bread`, `pasta`, `spaghetti`, `penne`, `macaroni`, `fettuccine`, `lasagna`, `ramen`, `udon`, `couscous`, `farro`, `bulgur`, `semolina`, `seitan`, `panko`, `breadcrumbs`, `bread crumbs`, `croutons`, `crackers`, `flour tortilla`, `soy sauce` *(hidden: wheat)*, `teriyaki` *(hidden: soy sauce / wheat)*, `roux`, `hoisin` *(hidden: wheat)*
- **`soy`:** `soy`, `soya`, `soybean`, `tofu`, `tempeh`, `edamame`, `miso`, `tamari`, `soy sauce`, `teriyaki`, `hoisin`, `textured vegetable protein`, `tvp`, `soy milk`
- **`fish`:** `salmon`, `tuna`, `cod`, `haddock`, `tilapia`, `halibut`, `trout`, `mahi`, `snapper`, `anchovy`, `anchovies`, `sardine`, `mackerel`, `fish`, `fish sauce`, `worcestershire` *(hidden: anchovies)*, `caesar dressing` *(hidden: anchovies)*, `bonito`, `dashi`
- **`shellfish`:** `shrimp`, `prawn`, `crab`, `lobster`, `clam`, `mussel`, `oyster`, `scallop`, `crawfish`, `crayfish`, `calamari`, `squid`, `shellfish`
- **`sesame`:** `sesame`, `sesame oil`, `sesame seed`, `tahini`, `hummus` *(hidden: tahini/sesame)*, `halvah`, `gomashio`, `za'atar`, `furikake`

### 3.3 Allergen-Scoped Negation Rules (CRITICAL Edge Cases!)
Handle allergen-free qualifiers **per allergen**, never blindly suppressing unrelated allergens on the same ingredient:
- `"gluten-free"` / `"wheat-free"` → clears `wheat` ONLY (so `"gluten-free soy sauce"` does NOT flag `wheat`, **and STILL flags `soy`**!).
- `"dairy-free"` / `"milk-free"` / `"vegan"` (for milk/eggs/fish/shellfish) → clears `milk` (and `vegan` clears `milk`/`eggs`/`fish`/`shellfish`) while keeping `soy`, `wheat`, `tree nuts`, `peanuts`, `sesame` active!
- `"nut-free"` / `"peanut-free"` / `"tree-nut-free"` / `"egg-free"` / `"soy-free"` / `"sesame-free"` → clears the matching allergen on that specific ingredient string!
- `"butternut squash"` / `"peanut butter"` / `"coconut milk"` / `"oat milk"` / `"almond milk"` / `"soy milk"` → explicit safe-compound exclusions so `"butternut squash"` never flags `milk` or `tree nuts`, `"oat milk"` never flags `milk`, and `"almond milk"` flags `tree nuts` (not `milk`)!

### 3.4 Ambiguous / Packaged-Item Warning Detector
When `household_allergies` is non-empty, check for ambiguous/composite ingredients (or meals with zero extracted ingredients yet, e.g., un-enriched casual text) that warrant a `"warning"` (*"Verify label"*) badge:
- Packaged/composite terms: `seasoning`, `seasoning packet`, `sauce`, `dressing`, `marinade`, `curry paste`, `broth`, `stock`, `bouillon`, `frozen`, `premade`, `store-bought`, `mix`, `breaded`, `battered`, `gravy`, `sausage`, `deli`, `tortilla` *(ambiguous corn vs. flour when `wheat` is an allergy!)*, `noodles` *(ambiguous rice vs. wheat/egg)*.
- Only emit a `"warning"` if the meal is NOT already `"blocked_allergen"` (confirmed conflict always dominates) AND `household_allergies` is non-empty!
- If a meal has `0` ingredients and `household_allergies` is non-empty, return `"warning"` (*"No ingredient list yet — verify ingredients against household allergies"*).

### 3.5 Output Models & Functions
- `AllergenHit(BaseModel)`: `allergen: str`, `ingredient: str`, `reason: str`, `severity: Literal["confirmed", "warning"]`
- `AllergenAssessment(BaseModel)`:
  - `status: Literal["safe", "warning", "blocked_allergen"]`
  - `hits: list[AllergenHit]`
  - `detected_top9: list[str]`
- Functions:
  - `detect_meal_allergens(title: str, ingredients: list[str], components: list[str], llm_allergen_flags: list[str]) -> dict[str, Any]` *(populates `meals.safety_metadata`)*
  - `assess_meal_safety(*, title: str, ingredients: list[str], components: list[str], llm_allergen_flags: list[str], household_allergies: list[str]) -> AllergenAssessment`

---

## 4. Backend Integration (`meals/`, `planner/`)

1. **Meals Module (`backend/app/meals/`):**
   - Call `detect_meal_allergens(...)` and update `meal.safety_metadata` + `meal.safety_checked_at = datetime.now(UTC)` on meal create, `PATCH /api/v1/meals/{id}`, and after background enrichment (`enrichment.py`).
   - Expose `safety: AllergenAssessmentOut` on `MealSummaryOut` and `MealDetailOut` (evaluated live against the caller's `household.allergies`!).
   - When `household.allergies` is empty, `safety.status == "safe"`, `safety.hits == []`, and `safety.detected_top9` still shows detected Top 9 allergens for informational display on the Recipe Card if desired.
2. **Planner Engine (`backend/app/planner/engine.py`, `service.py`, `schemas.py`):**
   - Replace `meal_hits_allergen(...)` in Stage 1 and Stage 4 with `assess_meal_safety(...)`:
     - **Stage 1:** Hard-exclude any corpus meal whose assessment is `"blocked_allergen"`.
     - **Stage 4:** Hard-reject any AI-proposed `new_meal` whose assessment is `"blocked_allergen"` (logging a clear warning in `generation_summary.warnings` and substituting a safe favorite if available).
   - Expose `safety: AllergenAssessmentOut | None = None` on `MealPlanSlotOut` (hydrated cleanly against `household.allergies` in `hydrate_plan`) so any `"warning"` (*Verify label*) or conflict (e.g., if the user added a new allergy *after* generating a plan!) is immediately visible on the weekly menu!

---

## 5. Frontend Changes (`frontend/`)

Export OpenAPI (`python scripts/export_openapi.py`) and run `npm run gen:api-types`.

1. **New Reusable `SafetyBadge.tsx` (`frontend/src/components/SafetyBadge.tsx`):**
   - Renders **nothing** when `safety.status === 'safe'` (zero visual clutter for allergy-free households or verified-safe meals!).
   - Renders a crisp amber **`Verify label`** pill (`ShieldAlert` icon) when `safety.status === 'warning'`, expandable/clickable to reveal the exact reasons (e.g., *"taco seasoning — packaged item; verify label"*).
   - Renders a crisp red **`Allergen conflict`** pill (`AlertTriangle` icon) when `safety.status === 'blocked_allergen'`, showing exact hidden-source explanations (e.g., *"soy sauce → wheat, soy"*).
2. **Surface `SafetyBadge` Cleanly Across Existing Views:**
   - **`MealsPage.tsx`:** Show `SafetyBadge` on meal cards when `warning` or `blocked_allergen`.
   - **`MealDetailPage.tsx`:** Show prominent safety callout box at the top of the Read-First Recipe Card whenever `warning` or `blocked_allergen` (listing each hit clearly), plus subtle informational *"Contains: Milk, Wheat"* tag line when `detected_top9` is non-empty.
   - **`WeeklyPlanSection.tsx`:** Show `SafetyBadge` on any planned dinner card whose slot has `warning` or `blocked_allergen`.
   - **`SettingsPage.tsx` & `OnboardingPage.tsx`:** Add a concise 1-line informational note below the Allergies section (*"SupperGrid automatically checks meals for FDA Top 9 and hidden allergen sources (like soy sauce → wheat/soy), plus flags packaged items to verify. Always check product labels for severe allergies."*).

---

## 6. Required Tests

### Backend (`backend/tests/test_safety_engine.py` + updates to `test_planner.py`, `test_meals.py`)
Must be exhaustive and 100% deterministic offline:
1. **Hidden Sources:**
   - `"soy sauce"` triggers BOTH `wheat` AND `soy`.
   - `"basil pesto"` triggers BOTH `tree nuts` AND `milk`.
   - `"worcestershire sauce"` and `"caesar dressing"` trigger `fish`.
   - `"hummus"` and `"tahini"` trigger `sesame`.
   - `"mayonnaise"` triggers `eggs`.
2. **False-Positive Guards (CRITICAL!):**
   - `"butternut squash"` does NOT trigger `milk` or `tree nuts`.
   - `"peanut butter"` triggers `peanuts`, NOT `milk`.
   - `"almond milk"` triggers `tree nuts`, NOT `milk`.
   - `"oat milk"` and `"coconut cream"` do NOT trigger `milk`.
   - `"rice flour"` and `"almond flour"` do NOT trigger `wheat` (`almond flour` DOES trigger `tree nuts`!).
3. **Allergen-Scoped Negations:**
   - `"gluten-free soy sauce"` clears `wheat` AND **still triggers `soy`**!
   - `"dairy-free cheese"` clears `milk`.
   - `"peanut-free sunflower butter"` clears `peanuts` and does NOT trigger `milk`.
4. **Custom Allergens & Ambiguity Warnings:**
   - Custom allergy `"strawberries"` blocks `"Fresh strawberry salad"` (singular/plural matching).
   - `"taco seasoning"` with household allergy `["wheat"]` returns `status="warning"` with verify-label explanation.
   - Empty `household_allergies=[]` returns `status="safe"`, `hits=[]` (no false warnings for allergy-free households!).
5. **Planner & Meal Integration:**
   - Stage 1 excludes a corpus meal containing `"worcestershire sauce"` when household has `"fish"` allergy.
   - Stage 4 rejects an AI-proposed meal containing `"pesto"` when household has `"tree nuts"` allergy and logs a warning.
   - Updating household allergies in `PATCH /api/v1/households/current` immediately reflects on `GET /api/v1/meals` and `GET /api/v1/meal-plans/current` (multi-tenant verified: Household A's allergies never affect Household B's safety badges!).
6. Alembic `upgrade head` → `downgrade -1` (`0009`) → `upgrade head` succeeds cleanly.

### Frontend (`frontend/src/tests/`)
- `SafetyBadge` tests: renders nothing on `safe`, renders amber `Verify label` with expandable hit list on `warning`, renders red `Allergen conflict` with hidden-source reason on `blocked_allergen`.
- `meals.test.tsx` / `planner.test.tsx`: verifies badges render cleanly on meal cards, recipe detail, and weekly slots.

---

## 7. Acceptance Criteria

1. Alembic `0010_allergen_safety_engine.py` upgrades and downgrades cleanly against PostgreSQL 16.
2. Deterministic rule engine in `backend/app/safety/allergens.py` handles all FDA Top 9 allergens, hidden sources, false-positive exclusions, allergen-scoped negations, custom allergens, and packaged-item warnings with 100% offline test coverage.
3. Weekly planner Stage 1 and Stage 4 hard-block any `"blocked_allergen"` meal independently of LLM output.
4. UI renders zero clutter for allergy-free households while surfacing crisp, explainable amber/red badges whenever allergies are configured.
5. OpenAPI JSON/TS types are regenerated and every check in `AGENTS.md` (including `extension/` CI) passes with zero errors.
