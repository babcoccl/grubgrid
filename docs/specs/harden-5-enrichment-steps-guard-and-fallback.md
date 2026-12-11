# Spec: HARDEN-5 — Guarantee Enriched Recipe Steps & Fix `Complete Dinner Rule` Empty-Components Regression

> **Spec ID:** `HARDEN-5`  
> **Status:** Ready for Devin.ai *(urgent regression fix on current `main` after `PLANNER-2`)*  
> **Target Branch:** `fix/harden-5-enrichment-steps-regression`  
> **Recommended Devin Model:** Lite *(tiny, tightly scoped schema + prompt + fallback UI fix; zero DB migrations; 100% offline CI tests + live GPU Outpost verification)*  
> **Outpost Required:** **Yes — attach GPU Outpost!** *(verify live `Qwen3.6-27B` with `LLM_DISABLE_THINKING=true` produces full numbered steps + ingredients on all-in-one meals AND standalone proteins)*  
> **Prerequisites:** `PLANNER-2` (`c6d9e7e`) merged on `main` (Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `backend/app/meals/enrichment.py`, `frontend/src/pages/MealDetailPage.tsx`

---

## 1. Objective & Root Cause

Live testing after `PLANNER-2` surfaced a regression where newly generated all-in-one meals (e.g., *Sheet Pan Honey Garlic Salmon* with carrots and broccoli, *One-Pot Creamy Tuscan Chicken* with sun-dried tomatoes and spinach) finished enrichment with `enrichment_status = "ready"` but **`components == []`** (zero preparation steps!), causing `MealDetailPage` to display raw internal `AI-planned meal brief:` text under `Kitchen Notes`.

Two compounding defects caused this:
1. **Prompt wording trap (`backend/app/meals/enrichment.py`):** `PLANNER-2`'s `complete_dinner_instruction` told the LLM *"If the dish is already a complete all-in-one meal (...), **keep it as-is**."* With `LLM_DISABLE_THINKING=true`, local `Qwen3.6-27B` interpreted *"keep it as-is"* literally on brief-only AI-discovered meals and returned `"components": []` (omitting steps completely).
2. **Unconstrained Pydantic / JSON Schema (`MealEnrichmentResult`):** Both `components` and `ingredients` used `Field(default_factory=list)`—meaning **neither field appeared in JSON Schema `"required"`** sent to `llama.cpp`'s native `json_schema` grammar decoder—and `EnrichedComponent.instructions` was nullable with zero validation requiring non-empty steps on main components! As a result, empty-component outputs passed validation silently without triggering `complete_json(..., repair=True)`.

### Scope (Zero DB Migrations)
1. **Reword `complete_dinner_instruction` cleanly** (`backend/app/meals/enrichment.py`) so the LLM ALWAYS outputs full ingredients and step-by-step cooking instructions in `components` even when a meal already includes a vegetable or starch.
2. **Make `components` & `ingredients` structurally required in `MealEnrichmentResult`** (removing `default_factory=list`, requiring `min_length=1`, and adding a `@model_validator(mode="after")` requiring at least one `role == "main"` component and non-empty `instructions` (`>= 15` non-whitespace chars) on every `role == "main"` component!) so BOTH `llama.cpp`'s native `json_schema` grammar AND Pydantic's repair retry guarantee no meal ever commits `"ready"` with missing steps!
3. **Never leak raw `"AI-planned meal brief:"` text under `Kitchen Notes` (`frontend/src/pages/MealDetailPage.tsx`):** When `components.length === 0` and `meal.raw_input` starts with `"AI-planned meal brief:"`, display a clean plain-English message (*"Cooking steps haven't been written for this meal yet."*) with a direct 1-click **`Write full recipe`** button (`enrich.mutate()`) so any previously affected meal can be repaired in one tap!

### Explicit Non-Goals (Out of Scope for HARDEN-5)
- **Zero Alembic migrations** (stay at Alembic `0022`).
- **Zero OpenAPI schema changes.**
- Do **NOT** weaken `PLANNER-2`'s appetizer/snack rejection or health controls.

---

## 2. Backend Specification (`backend/`)

### 2.1 Structural Validation on `MealEnrichmentResult` (`backend/app/meals/enrichment.py`)
1. Update `MealEnrichmentResult`:
   - Remove `default_factory=list` from `components` and `ingredients` so BOTH are required in `model_json_schema()["required"]` (enforced directly by `llama.cpp` native `json_schema` grammar!):
     ```python
     components: list[EnrichedComponent] = Field(min_length=1, max_length=30)
     ingredients: list[EnrichedIngredient] = Field(min_length=1, max_length=100)
     ```
   - Add `@model_validator(mode="after")` (`_require_actionable_steps`) on `MealEnrichmentResult`:
     - Verify at least one component has `role == "main"` (otherwise raise `ValueError("Meal must include at least one main component")`).
     - Verify every `role == "main"` component (and every `prep_style == "from_scratch"` component) has non-empty `instructions` with `len(" ".join((component.instructions or "").split())) >= 15` (otherwise raise `ValueError("Main and from-scratch components must include step-by-step cooking instructions")`).
   - Because `_enrich_meal_task()` calls `llm.complete_json(..., repair=True)`, any malformed or step-less LLM draft immediately triggers an automatic schema-repair retry rather than silently committing `"ready"` with 0 steps!
2. Update `default_meal_enrichment_fixture()` in `backend/app/core/deps.py`:
   - Replace `"instructions": None` with realistic numbered cooking steps (e.g., `"1. Season chicken and cook in a skillet over medium-high heat for 6–7 minutes per side until internal temperature reaches 165°F."`).
   - Audit any inline `MealEnrichmentResult` test fixtures in `backend/tests/` (such as `conftest.py` and `test_meals.py` / `test_planner2.py`) and ensure every `main` / `from_scratch` component has `>= 15` characters of instructions.

### 2.2 Remove `"keep it as-is"` Ambiguity in `_enrichment_user_prompt()` (`backend/app/meals/enrichment.py`)
- Replace `complete_dinner_instruction` with unambiguous wording:
  ```python
  complete_dinner_instruction = (
      " Complete Dinner Rule: ALWAYS write full grocery ingredients and clear, numbered "
      "step-by-step cooking instructions inside 'components' (including at least one "
      "role='main' component with explicit oven/stovetop temperatures, cook times, and "
      "doneness cues). If the dish already includes a vegetable or starch (e.g., sheet pan "
      "salmon with carrots and broccoli, one-pot chicken with spinach, soup/stew, bowl, "
      "stir-fry over rice, pasta with veg, tacos), do NOT add extra side components—simply "
      "write the complete recipe steps and ingredients for the dish itself. Only when the "
      "dish is a standalone protein or main with no vegetable or starch (e.g., plain baked "
      "salmon, pork chops, grilled chicken thighs), also add 1–2 quick, practical "
      "complementary components with role='side', write brief cooking steps for each side, "
      "and include their grocery ingredients in 'ingredients' so they flow onto the shopping list."
      if pair_sides
      else ""
  )
  ```
- Also add an explicit always-on sentence right before `Meal title:` regardless of `pair_sides`:
  `"REQUIRED: 'components' MUST contain at least one role='main' component with numbered step-by-step cooking instructions (never empty or null), and 'ingredients' MUST list every grocery item needed to cook the meal."`

---

## 3. Frontend Specification (`frontend/src/pages/MealDetailPage.tsx`)

- In `AssemblySteps` (`frontend/src/pages/MealDetailPage.tsx`):
  - Detect internal planner briefs: `const isInternalBrief = Boolean(meal.raw_input && /^AI-planned meal brief:/i.test(meal.raw_input.trim()))`.
  - When `components.length === 0`:
    - If `isInternalBrief` (or `meal.raw_input` is empty): do **NOT** render `"Kitchen Notes"` with raw `"AI-planned meal brief:\nTitle:..."` text!
    - Instead render a friendly plain-English empty state:
      - If `meal.enrichment_status === 'pending'`: `"Writing cooking steps…"`
      - Otherwise: `"Cooking steps haven't been written for this meal yet."` plus a clean **`Write full recipe`** button (calling the existing `enrich.mutate()` handler, disabled while `enrich.isPending`!) so any meal affected before this fix can be regenerated in one click!
    - Keep rendering `"Kitchen Notes"` for genuine user-typed casual meal notes (where `!isInternalBrief`).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **JSON Schema & Validation Guard:**
   - `"components"` and `"ingredients"` are present in `MealEnrichmentResult.model_json_schema()["required"]`.
   - `MealEnrichmentResult.model_validate(...)` raises `ValidationError` when:
     - `components` is missing or empty (`[]`),
     - `ingredients` is missing or empty (`[]`),
     - no component has `role == "main"`, or
     - a `role == "main"` / `prep_style == "from_scratch"` component has `instructions=None`, `""`, or `< 15` characters.
   - `MealEnrichmentResult` succeeds cleanly for valid recipes including store-bought / semi-prepared side components (which may have brief instructions or `None`).
2. **Repair Trigger & Prompt Verification:**
   - `_enrichment_user_prompt(...)` does NOT contain `"keep it as-is"`, explicitly requires `role='main'` numbered cooking steps, and preserves side-pairing guidance for standalone proteins.
   - If a stub LLM first returns `components: []` on enrichment, `OpenAILLMAdapter` triggers schema repair rather than silently saving an empty recipe.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- Add a Vitest test in `frontend/src/tests/meals.test.tsx`:
  - When a meal has `components: []` and `raw_input: "AI-planned meal brief:\nTitle: Sheet Pan Salmon..."`, `MealDetailPage` does **NOT** render `"AI-planned meal brief:"` or `"Kitchen Notes"`, renders `"Cooking steps haven't been written for this meal yet."`, and wires **`Write full recipe`** to `POST /api/v1/meals/{id}/enrich`.
  - When a meal has `components: []` and user-written `raw_input: "Brown beef, serve with shells"`, `"Kitchen Notes"` still renders cleanly.
- Verify all **31/31** Playwright E2E tests (`scripts/run_e2e.sh`) pass cleanly!

### Live GPU Outpost Verification (Required Before Opening PR)
- Against the attached GPU Outpost (`LLM_BASE_URL` / `LLM_MODEL` with `LLM_DISABLE_THINKING=true`, isolated local throwaway DB — NEVER touch production!):
  1. Run `python -m scripts.stress_test_llm --disable-thinking --scenarios A,B` and confirm enrichment succeeds with non-empty `components` (numbered cooking steps) and `ingredients`.
  2. Run a quick live enrichment check on both an all-in-one AI brief (*"Sheet Pan Honey Garlic Salmon — Roasted salmon fillets with glazed carrots and broccoli florets"*, *"One-Pot Creamy Tuscan Chicken — Chicken thighs simmered in garlic parmesan sauce with sun-dried tomatoes and spinach"*) AND a standalone main (*"Garlic Herb Pork Chops"*) confirming full numbered steps, ingredients, kid fork notes, and side pairing on the standalone main—report sanitized verification results in the PR description (zero LAN IPs, hostnames, credentials, or temp JSON committed!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green).
