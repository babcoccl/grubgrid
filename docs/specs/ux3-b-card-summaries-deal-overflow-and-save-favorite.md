# Spec: UX3-B — Real Meal Descriptions, Pre-Prep Sanitizer, Single-Row Deal Overflow & Save to Favorites

> **Spec ID:** `UX3-B`  
> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/ux3-b-card-summaries-deal-overflow-and-save-favorite`  
> **Recommended Devin Model:** Lite *(zero DB migration; focused backend summary/sanitizer helpers + clean UI polish on This Week cards and Meal Detail)*  
> **Prerequisites:** `UX3-A` & sticky sidebar merged (`main` at `b06158b`, Alembic `0016`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0014-fast-two-phase-meal-planning.md`

---

## 1. Objective

Deliver four targeted live-testing polish improvements with **zero database migrations**:
1. **Real 1-Sentence Meal Descriptions (Never `"Preheat oven…"`):** Replace `derive_recipe_summary()`'s first-instruction-sentence fallback with a true appetizing 1-sentence dish description (`tags["summary"]`, populated from `SlimProposedNewMeal.brief_description` and `MealEnrichmentResult.description`), falling back for legacy meals to components / top ingredients—**never** sentence #1 of cooking instructions.
2. **Deterministic Pre-Prep Sanitizer:** Add a pure-Python `sanitize_pre_prep_notes()` guard that drops active in-the-moment cooking sentences (`"Preheat oven…"`, `"Heat a large skillet…"`, `"Bring a large pot of water to boil…"`, `"Pat meat dry…"`, `"Line a baking sheet…"`) so stale legacy rows and occasional LLM slips never pollute Pre-Prep reminders.
3. **Single-Row Deal Pill + `+N` Overflow on This Week Cards:** Keep every dinner card's matched-deals area locked to **one horizontal row** (1 primary truncated deal pill + clickable `+N` overflow badge when `matched_deals.length > 1`), preventing stacked deal pills from creating uneven card heights and empty whitespace in neighboring cards.
4. **Explicit 1-Click `"Save to Favorites"` Action:** Add an unmistakable **`Save to Favorites`** (`Heart`) button on both **This Week** dinner cards and **Meal Detail (`/meals/:mealId`)** whenever `meal.status === 'candidate'` (`New Idea`), calling `PATCH /api/v1/meals/{meal.id}` with `{ status: 'active' }` so users know immediately how to keep a generated meal in their Favorites library.

### Explicit Non-Goals (Out of Scope for UX3-B)
- **Zero new Alembic migrations** (`summary` is stored cleanly inside existing `meals.tags` JSONB, and `Save to Favorites` uses existing `PATCH /api/v1/meals/{meal_id}`).
- Do **NOT** implement Phase 4 features (receipt scanning, food photography, school lunch calendars, or smart boards).

---

## 2. Backend Specification (`backend/`)

### 2.1 Real 1-Sentence Meal Description (`backend/app/meals/`, `backend/app/planner/engine.py`)
1. **Persist `summary` in `meals.tags` (Zero Migration):**
   - Extend `MealTags` (`backend/app/meals/schemas.py`) with optional `summary: str | None = Field(default=None, max_length=240)` (update `empty_tags()` cleanly or keep default `None`).
   - Add optional `description: str | None = Field(default=None, max_length=240)` to `MealEnrichmentResult` (`backend/app/meals/enrichment.py`). Update `_enrich_meal_task()` prompts to instruct:
     *"Provide `description`: one concise, appetizing sentence describing what the finished dish is (main protein/base, flavors, sides)—NOT a cooking step or instruction (never start with 'Preheat', 'Heat', 'Bring', or 'Step 1')."*
   - During `_enrich_meal_task()`, persist `result.description` (sanitized to reject instruction-like lead-ins) into `meal.tags["summary"]` (preserving any existing `brief_description` summary if `result.description` is omitted).
   - During `_persist_candidate_meal()` (`backend/app/planner/engine.py`), persist `proposed.brief_description` directly into `meal.tags["summary"]` so brand-new cards already have a real description immediately!
2. **Fix `derive_recipe_summary()` (`backend/app/meals/service.py`):**
   - Priority order (NEVER fall back to sentence #1 of `main.instructions`!):
     1. `meal.tags.get("summary")` if non-empty and not an active cooking command.
     2. Concise human-friendly synthesis from `meal_ingredients` (top 4–5 non-staple-seasoning display names, e.g. `"Made with chicken thighs, baby potatoes, zucchini, and garlic"` — pass optional `ingredients: Sequence[MealIngredient] | None = None` from `list_meals`, `detail_out`, and `hydrate_plan`!).
     3. Clean component names when multiple distinct components exist (e.g. `"Sheet-pan chicken with roasted broccoli"` — skip if there's only 1 component whose name merely duplicates `meal.title`!).
     4. Non-URL `meal.raw_input` ONLY when it's a brief user description (does NOT start with `"Scraped recipe"`, `"Clipped recipe"`, `"http"`, or cooking command verbs).
     5. Otherwise `None` (cleanly omitted rather than showing `"Preheat oven to 400°F"`!).

### 2.2 Deterministic Pre-Prep Sanitizer (`backend/app/meals/pre_prep.py` or `backend/app/planner/`)
Create pure-Python helper `sanitize_pre_prep_notes(value: str | None) -> str | None`:
- Splits `value` into sentences (`re.split(r"(?<=[.!?])\s+", text.strip())`).
- Drops any sentence that matches active in-the-moment cooking lead-ins/phrases (case-insensitive) **unless** the sentence explicitly mentions an ahead-of-time cue (`night before`, `day before`, `morning`, `overnight`, `hours ahead`, `earlier in the day`, `ahead of time`, `in advance`, `slow cooker`, `crock-pot`, `crockpot`, `thaw`, `defrost`, `marinate`, `brine`):
  - Active-cooking reject patterns: `preheat`, `heat (a |the )?(large |medium |heavy )?(skillet|pan|pot|oil|oven|grill)`, `bring .* to (a )?boil`, `pat .* dry`, `line (a |the )?(large |rimmed )?baking sheet`, `grease (a |the )?pan`, `cook (pasta|rice|noodles) according to`, `season .* right before`.
- Joins remaining sentences; returns `None` if empty!
- Apply `sanitize_pre_prep_notes()` in:
  1. `_enrich_meal_task()` before saving `meal.pre_prep_notes`,
  2. `_persist_candidate_meal()` and `generate_plan()` / `reroll_slot()` for `pre_prep_notes` & `custom_pre_prep_notes`,
  3. `hydrate_plan()` (`backend/app/planner/service.py`) when computing `meal_out.pre_prep_notes`, `slot.custom_pre_prep_notes`, and `pre_prep_reminders` (so existing older DB meals stop showing `"Preheat oven"` immediately without requiring manual DB cleanup!).

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Single-Row Deal Pill + `+N` Overflow (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - Lock the matched-deals display on every dinner card to **one clean single line**:
     - Show `slot.matched_deals[0]` as a compact single-line `badge-deal` with `truncate` (`max-w-[...]` / `min-w-0`), e.g. `🏷 Chicken Thighs $1.99/lb`.
     - If `slot.matched_deals.length > 1`, render a compact clickable overflow pill right beside it: **`+{slot.matched_deals.length - 1}`** (with `title` listing all matched deals and `aria-expanded` toggle revealing the full deal list in a compact inline popover when clicked!).
   - Keep `slot.reasoning_badge` single-line (`truncate max-w-full`) and `meal.recipe_summary` clamped (`line-clamp-2`) so cards in a horizontal row stay visually balanced without excessive whitespace!
3. **Explicit 1-Click `"Save to Favorites"` Button (`WeeklyPlanSection.tsx` & `MealDetailPage.tsx`):**
   - On **`WeeklyPlanSection.tsx`** dinner cards: when `meal.status === 'candidate'`, render a clean secondary/emerald-tinted button **`Save Favorite`** (with `Heart` icon from `lucide-react`) right in the card action footer alongside `Reroll ▾`. Clicking calls `PATCH /api/v1/meals/{meal.id}` with `{ status: 'active' }`, invalidates `['meal-plan']` and `['meals']`, and immediately updates the card pill from `New Idea` to `Favorite`!
   - On **`MealDetailPage.tsx`**: in the read-mode header, when `meal.status === 'candidate'`, render a prominent emerald **`Save to Favorites`** (`Heart` icon) button right alongside `Edit Meal` and `Delete` (calling the same `PATCH /api/v1/meals/{meal.id}` with `{ status: 'active' }` and invalidating `['meal', mealId]`, `['meals']`, and `['meal-plan']`).

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Real Descriptions & Safe Fallback:**
   - `derive_recipe_summary()` returns `tags["summary"]` when present, falls back to ingredient/component summary for older meals, and **NEVER** returns `"Preheat oven to 400°F..."` from `main.instructions`!
   - `_persist_candidate_meal()` saves `brief_description` into `meal.tags["summary"]`.
   - `_enrich_meal_task()` persists `result.description` into `meal.tags["summary"]`.
2. **Pre-Prep Sanitizer:**
   - `sanitize_pre_prep_notes("Preheat oven to 400°F (200°C). Line a baking sheet.")` returns `None`.
   - `sanitize_pre_prep_notes("Bring a large pot of salted water to boil. Preheat oven to 400°F.")` returns `None`.
   - `sanitize_pre_prep_notes("Dice tomatoes and onions in the morning. Preheat oven to 400°F.")` preserves `"Dice tomatoes and onions in the morning."` and strips `"Preheat oven to 400°F."`.
   - `sanitize_pre_prep_notes("Marinate chicken overnight in the fridge.")` is preserved intact.
   - `hydrate_plan()` omits sanitized-out legacy pre-prep notes from `pre_prep_reminders`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `WeeklyPlanSection` test:
  - When a slot has 3 matched deals, renders only the first deal pill plus a `+2` toggle button by default, and reveals all 3 deals when `+2` is clicked.
  - Renders `Save Favorite` button on `status === 'candidate'` (`New Idea`) cards, calls `PATCH /api/v1/meals/{id}` with `{ status: 'active' }` on click, and does NOT render `Save Favorite` on already-active `Favorite` cards.
- `MealDetailPage` test:
  - Renders `Save to Favorites` button when `meal.status === 'candidate'`, calls `PATCH /api/v1/meals/{id}` with `{ status: 'active' }`, and hides the button when `meal.status === 'active'`.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
