# Spec: HARDEN-6 — Deterministic Within-Week Similarity Guard, Consecutive-Protein De-Clustering & UI Polish

> **Spec ID:** `HARDEN-6`  
> **Status:** Ready for Devin.ai *(run on current `main` after `HARDEN-5`)*  
> **Target Branch:** `fix/harden-6-weekly-similarity-and-ui-polish`  
> **Recommended Devin Model:** Lite *(pure deterministic Stage 4 logic + 2 surgical frontend UI fixes; zero LLM prompt/schema edits; zero DB migrations; 100% offline tests)*  
> **Outpost Required:** No *(zero LLM prompt, schema, or sampling changes)*  
> **Prerequisites:** `HARDEN-5` (`74ebc9e`) merged on `main` (Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `backend/app/planner/engine.py`, `frontend/src/pages/MealDetailPage.tsx`, `frontend/src/components/WeekGenerationProgress.tsx`

---

## 1. Objective

Resolve three crisp polish issues observed in live testing after `HARDEN-5`, with **zero database migrations** and **zero LLM prompt/schema changes**:

1. **Deterministic Within-Week Similarity & Consecutive-Protein Guard (`backend/app/planner/engine.py`):**
   - Prevent near-duplicate or same-archetype dinners (e.g., two different pork taco recipes in the same week!) from surviving Stage 4 `_resolve_weekly_choices()`, and automatically swap day slots (respecting per-day time budgets) so identical main proteins never land on sequential nights!
2. **Remove Internal `"Candidate"` Status Pill on Meal Detail (`frontend/src/pages/MealDetailPage.tsx`):**
   - Stop displaying raw database status `"Candidate"` as a light-blue pill on `MealDetailPage` (the primary `Save to Favorites` button already signals unsaved ideas; render user-friendly pills only for `Favorite`, `Blocked`, and `Archived`).
3. **Clear Step 2 Meal List While Step 1 Is Planning (`frontend/src/components/WeekGenerationProgress.tsx`, `WeeklyPlanSection.tsx`):**
   - While Step 1 (*"Picking this week's dinners"*) is actively running during `Regenerate Week`, clear Step 2's meal list and ready-count badge so the **prior week's meals** never flash inside Step 2 before the new week arrives.

### Explicit Non-Goals (Out of Scope for HARDEN-6)
- **Zero Alembic migrations** (stay at Alembic `0022`).
- **Zero OpenAPI schema changes.**
- **Zero LLM prompt or `MealEnrichmentResult` changes** (pure deterministic Stage 4 resolver + UI fixes!).

---

## 2. Backend Specification (`backend/app/planner/engine.py`)

### 2.1 Deterministic Meal Similarity Signature & Same-Week Filter
1. Add a pure deterministic helper dataclass `MealSimilaritySignature` and extractor `_meal_similarity_signature(title: str, tags: dict[str, Any] | None = None) -> MealSimilaritySignature`:
   - **`protein: str | None`:** Normalized primary protein from `tags.get("proteins")` (first recognized protein) or deterministic regex on `title` covering:
     - `chicken`, `beef` (`beef|steak|meatball|brisket|stroganoff`), `pork` (`pork|carnitas|sausage|ham|bacon|kielbasa`), `turkey`, `fish` (`salmon|cod|tilapia|fish|tuna|halibut|mahi|trout`), `shrimp` (`shrimp|prawn|scallop`), `lamb`, `vegetarian` (`tofu|lentil|chickpea|black bean|tempeh|vegetarian`).
   - **`archetype: str | None`:** Deterministic dish family from `title` covering:
     - `tacos` (`tacos?|carnitas|fajitas?|enchiladas?|quesadillas?|burritos?|tostadas?`)
     - `pasta` (`pasta|spaghetti|penne|rigatoni|fettuccine|linguine|alfredo|bolognese|lasagna|ziti|mac (?:and|&) cheese|tortellini|ravioli|gnocchi|noodles?|lo mein|ramen|pad thai`)
     - `stir_fry` (`stir[- ]fry|fried rice|teriyaki`)
     - `curry` (`curry|tikka masala|korma|butter chicken`)
     - `soup_stew` (`soup|stew|chili|chowder|pozole|gumbo|bisque`)
     - `burgers_sandwiches` (`burgers?|sliders?|sandwiches?|panini|melts?|gyros?|wraps?`)
     - `pizza_flatbread` (`pizza|flatbread|calzone`)
     - `casserole_bake` (`casserole|pot pie|shepherd'?s pie`)
     - `bowls` (`bowls?`)
   - **`core_tokens: frozenset[str]`:** Lowercase alpha tokens (`len >= 3`) from `title`, removing stop words, cooking methods (`sheet`, `pan`, `slow`, `cooker`, `instant`, `pot`, `air`, `fryer`, `one`, `skillet`, `baked`, `roasted`, `crispy`, `grilled`, `seared`, `braised`, `pan`, `oven`), and generic modifiers (`easy`, `quick`, `classic`, `simple`, `homemade`, `best`, `spicy`, `creamy`, `garlic`, `honey`, `glazed`, `loaded`, `healthy`, `family`, `weeknight`, `style`, `with`, `and`, `the`, `for`).
2. Add `_is_too_similar_in_week(candidate: MealSimilaritySignature, chosen: Sequence[MealSimilaritySignature]) -> bool`:
   Returns `True` if for any `existing` in `chosen`:
   - **Rule A (Same protein + same archetype):** `candidate.protein` and `candidate.archetype` are both non-None and equal to `(existing.protein, existing.archetype)` *(blocks e.g. two pork taco dishes, two chicken pastas, two beef stews!)*.
   - **Rule B (Distinct-archetype cap):** `candidate.archetype in {"tacos", "curry", "stir_fry", "pizza_flatbread", "burgers_sandwiches"}` and `candidate.archetype == existing.archetype` *(ensures a week never repeats two taco nights, two curry nights, or two stir-fries when alternatives exist!)*.
   - **Rule C (High core-token overlap):** `len(candidate.core_tokens & existing.core_tokens) >= 2` and Jaccard similarity `len(a & b) / len(a | b) >= 0.5` *(blocks near-identical titles like `"Honey Garlic Glazed Salmon"` vs `"Garlic Honey Baked Salmon"`!)*.
3. **Wire into `_resolve_weekly_choices()` (`backend/app/planner/engine.py`):**
   - Maintain `used_signatures: list[MealSimilaritySignature]` synced with every accepted, repaired, or ratio-rebalanced slot!
   - During proposal validation (both `existing_meal_id` and `new_meal`), reject any candidate where `_is_too_similar_in_week(sig, used_signatures)` is `True` (logging cleanly via `logger.info(...)` — NEVER adding internal repair strings to user-facing `generation_summary.warnings`!).
   - Pass `excluded_signatures=used_signatures` into `_unused_favorite(...)`, `_scraped_new_meal(...)`, `_sanitized_discovery_result_new_meal(...)`, and ratio rebalancing (`install_web_new` / `install_favorite`) as a **first-pass preference**, relaxing `excluded_signatures` ONLY as a last-resort fallback if a tiny corpus has zero non-similar safe options left (so no dinner night is ever unnecessarily turned into `"skip"`!).

### 2.2 Schedule-Safe Consecutive-Protein De-Clustering
- Add `_decluster_consecutive_proteins(context, discovery, choices, planned_days)` called at the end of `_resolve_weekly_choices()` (right before `_postprocess_weekly_choice_notes` and day-budget warning emission!):
  - Compute `(protein, archetype)` for each day in `planned_days` (in chronological order).
  - Count adjacent pairs `(planned_days[i], planned_days[i + 1])` sharing the same non-None `protein` (or same non-None `archetype`).
  - While adjacent clashes > 0, check candidate swaps `(day_a, day_b)` among `planned_days`:
    - Only accept a swap if:
      1. It strictly reduces the adjacent clash score, AND
      2. Neither swapped choice would newly exceed its destination day's `max_active_minutes` time budget (when the original choice fit within budget!).
    - Swap `choices[day_a], choices[day_b] = choices[day_b], choices[day_a]` cleanly (bounded to at most `len(planned_days)` passes so it always terminates in `< 1ms`!).
  - Emit day-specific time-budget / appliance warnings AFTER de-clustering so warning day names always match the final assigned day!

---

## 3. Frontend Specification (`frontend/`)

### 3.1 Remove `"Candidate"` Status Pill (`frontend/src/pages/MealDetailPage.tsx`)
- Do **NOT** render a status pill when `meal.status === 'candidate'` (the primary `Save to Favorites` button already communicates unsaved status cleanly without exposing internal `"Candidate"` terminology!).
- For other statuses, render friendly user-facing labels:
  - `'active'` → **`Favorite`** (emerald subtle pill)
  - `'blocked'` → **`Blocked`** (red subtle pill)
  - `'archived'` → **`Archived`** (stone subtle pill)

### 3.2 Clear Step 2 Meal List While Step 1 Is Planning (`WeekGenerationProgress.tsx` & `WeeklyPlanSection.tsx`)
- **`frontend/src/components/WeekGenerationProgress.tsx`:**
  - Gate BOTH the `{ready} of {meals.length} ready` counter AND the Step 2 `<ul>` meal list on `!planning && meals.length > 0` so Step 2 stays cleanly empty (`"Preparing recipes…"`) while Step 1 (`planning === true`) is actively running!
  - Also soften line 56 subtitle from `"Watch SupperGrid assemble your dinners, recipes, and dish photos."` → **`"Getting your dinners and recipes ready."`**.
- **`frontend/src/components/WeeklyPlanSection.tsx`:**
  - Pass `meals={generate.isPending ? [] : generationMeals}` into `<WeekGenerationProgress ... />` so stale meals from the previous week are never even passed down while `Regenerate Week` is in Step 1!

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Within-Week Similarity Rejection:**
   - When the LLM proposes two pork taco recipes (e.g., `"Slow Cooker Pork Carnitas Tacos"` and `"Crispy Pulled Pork Tacos"`) in the same week and a distinct safe alternative exists (scraped web meal or favorite), `_resolve_weekly_choices()` rejects the duplicate pork taco and replaces it with a distinct dinner—with zero internal repair noise in `warnings`.
   - Blocks two `"chicken" + "pasta"` dishes or two high-overlap titles (`"Honey Garlic Glazed Salmon"` vs `"Garlic Honey Baked Salmon"`) when safe alternatives exist.
   - Gracefully relaxes similarity only when zero non-similar safe meals remain (never leaving a night empty when safe meals exist!).
2. **Consecutive-Protein De-Clustering:**
   - When a 5-night week has `[Pork Tenderloin, Pulled Pork Bowl, Baked Salmon, Chicken Stir Fry, Beef Chili]` (two pork dishes adjacent on Mon/Tue), `_decluster_consecutive_proteins()` swaps slots so no two identical main proteins sit back-to-back, while preserving per-day `max_active_minutes` budgets!

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- **`frontend/src/tests/meals.test.tsx`:** Verifies a `status: 'candidate'` meal on `MealDetailPage` renders the `Save to Favorites` button and does **NOT** render a `"Candidate"` badge; verifies `'active'` renders `'Favorite'`.
- **`frontend/src/tests/planner.test.tsx`:** Verifies that when clicking **`Regenerate Week`** while an existing week is loaded, `WeekGenerationProgress` shows Step 1 active and does **NOT** display the prior week's meal titles or `ready` count inside Step 2 until the new plan returns!
- **`scripts/run_e2e.sh`:** Confirm all **31/31** Playwright E2E tests pass cleanly (including Desktop + Mobile `390px` zero horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green).
