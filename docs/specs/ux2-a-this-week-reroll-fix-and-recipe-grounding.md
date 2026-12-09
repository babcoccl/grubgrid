# Spec: UX2-A — This Week Simplification, Reroll Bugfix & Novice-Safe Recipe Grounding

> **Spec ID:** `UX2-A`  
> **Status:** Ready for Devin.ai *(run after `PHASE-3D` merges to `main`)*  
> **Target Branch:** `feat/ux2-a-this-week-reroll-fix-and-recipe-grounding`  
> **Recommended Devin Model:** Higher *(planner reroll bugfix, Stage 2→3 scraped instruction grounding, food-safety recipe prompt quality, and Lock/Draft removal across backend + UI)*  
> **Prerequisites:** `PHASE-3D` merged (`main` at Alembic `0015`)  
> **Reference Docs:** `AGENTS.md`, `docs/06-ux-v2-feedback-log.md` (items #1–#7, #13), `docs/adr/0009-plan-first-ux-and-read-first-cards.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

---

## 1. Objective

Resolve the high-priority Tuesday Reroll bug, elevate AI recipe instruction quality & food safety, and streamline the **This Week** view and sidebar navigation based on live testing (`docs/06-ux-v2-feedback-log.md` #1–#7, #13):
1. **Fix Reroll Slot-Wiping Bug (#5):** Rerolling a planned night MUST NEVER turn a dinner slot into `skip` / "Unplanned nights". Fix `elif` logic in `reroll_slot()`, broaden fallback cleanly, and preserve the existing meal with a clear error message if no distinct replacement can be generated.
2. **Ground AI Recipes in Linkable Online Recipes + Novice-Safe Food-Safety Steps (#6):** Pass `scraped.instructions` from Stage 2 into Stage 3, strongly prefer real linkable `source_url` scraped recipes for new meals, and require concrete numbered cooking steps with explicit heat/oven temperatures, cook durations, and USDA safe internal temperatures (`165°F` poultry, `160°F` ground meats, `145°F` pork/fish/steaks) in both planner and enrichment prompts.
3. **Remove Lock Plan / Draft Ceremony (#1):** Treat weekly plans as always directly editable—remove Lock/Unlock/Draft badges and buttons from This Week while preserving `times_planned`, `last_planned_at`, `candidate -> active` promotion, and 1-tap meal rating seamlessly without requiring a manual "Lock" click.
4. **This Week UI Polish & Navigation (#2, #3, #4, #7, #13):**
   - Make `View Shopping List` a consistent primary button alongside `Regenerate Week`.
   - Convert `Customize this week` into a self-contained inline collapsible accordion card.
   - Replace `Weekly store deals` label + switch button with a single clean `Use weekly store deals` checkbox.
   - Make `MealDetailPage` back navigation context-aware (`Back to This Week` / `Back to Insights` / `Back to Meals`).
   - Move `Insights` to the bottom of the left sidebar navigation, right above `Settings`.

### Explicit Non-Goals (Out of Scope for UX2-A)
- **Zero new Alembic migrations.**
- Do **NOT** modify Meals cards, Kid Fork toggle, or MealDetail ingredient layout (covered by `UX2-B`).
- Do **NOT** modify Deals, Shopping List, or Staples pages (covered by `UX2-C`).

---

## 2. Backend Specification (`backend/`)

### 2.1 Fix Reroll Slot-Wiping Bug (`backend/app/planner/engine.py`)
In `reroll_slot()`:
1. Change `elif proposal.new_meal is not None:` to `if meal_id is None and proposal.new_meal is not None:` so a valid `new_meal` is still accepted even if the LLM also emitted an invalid or duplicate `existing_meal_id`.
2. Respect `data.mode` cleanly:
   - If `data.mode == "favorite"` and `meal_id is None`: pick `_unused_favorite(context, used, excluded_ids)`.
   - If `data.mode == "new"` and `new_meal is None` and `discovery.scraped` has an unused scraped recipe: synthesize or retry cleanly; if still `None`, do NOT wipe the slot!
   - If `data.mode in {"any", "deal_focused"}` and `meal_id is None and new_meal is None`: fall back to `_unused_favorite(context, used, excluded_ids)`.
3. **CRITICAL INVARIANT:** Remove the destructive fallback (`slot.slot_type = "skip"; slot.meal_id = None`). If `meal_id is None and new_meal is None` after fallback, **leave `slot` completely unchanged** and raise `HTTPException(status.HTTP_409_CONFLICT, "Could not find a distinct replacement dinner for this night. Try a different reroll option or add more meals.")`.

### 2.2 Novice-Safe Recipe Instructions & Online Recipe Grounding (`backend/app/planner/engine.py` + `backend/app/meals/enrichment.py`)
1. In `_discovery_prompt_lines()` (`backend/app/planner/engine.py`):
   - Include a concise excerpt of `scraped.instructions` (up to ~600 chars, whitespace-normalized) alongside `scraped_title`, `ingredients`, `prep`, and `cook` so Stage 3 sees the actual real-world recipe steps!
2. In `PLANNER_SYSTEM_PROMPT` (`backend/app/planner/engine.py`):
   - Strongly prefer selecting a real scraped recipe from `WEB-DISCOVERED RECIPE CANDIDATES` (preserving its exact `source_url`) whenever creating a `new_meal`.
   - Require every `new_meal` main component's `instructions` to contain **clear, numbered, novice-safe cooking steps with explicit oven/stovetop temperatures, cook durations, and USDA food-safety internal temperatures** (`165°F` for poultry, `160°F` for ground beef/pork, `145°F` for pork chops/fish/steaks, plus visual doneness cues).
3. In `_enrich_meal_task()` (`backend/app/meals/enrichment.py`):
   - Update `user_prompt` and `system_prompt` to mandate clear, numbered, novice-safe cooking steps with explicit heat/oven temperatures, cook durations, and safe internal temperatures for any protein (preserving scraped instructions faithfully when `scraped.instructions` is present, and writing concise, food-safe steps when expanding casual descriptions).

### 2.3 Always-Editable Plans Without Lock/Draft Friction (`backend/app/planner/`)
1. In `generate_plan()` (`backend/app/planner/engine.py`):
   - Allow regenerating an existing week directly without throwing `409` on `"locked"` status (default `replace_locked: bool = True` on `MealPlanGenerateRequest` while keeping `completed` plans protected unless explicitly replaced).
   - Record `meal.last_planned_at = now` and increment `meal.times_planned += 1` (for newly planned distinct meals on that week's plan) directly when a plan is generated or when a slot's `meal_id` is assigned via `update_slot()` / `reroll_slot()` (avoiding double-incrementing on the same week's regeneration if the same meal stays on the same plan!).
2. Keep existing `/lock` and `/unlock` endpoints intact for API backward compatibility, and allow `update_slot()` and `reroll_slot()` on any non-`completed` plan (both `"draft"` and `"locked"`).
3. Keep `FeedbackBar` / `POST /api/v1/meals/{meal_id}/feedback` available on any planned meal (promoting `candidate` → `active` automatically when a user rates a candidate meal as `"loved"` or `"ok"`!).

---

## 3. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **This Week Simplification (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - **Remove Lock/Draft UI (#1):** Remove `Lock Plan`, `Unlock to Edit`, `Regenerate Draft` (rename to **`Regenerate Week`**), the `Draft`/`Locked` status pill, and the `"This week's plan is locked"` banner. Always enable `Edit Night`, `Reroll`, and a compact meal rating control (`FeedbackBar` / `Rate`) on planned cards!
   - **Consistent Action Bar (#2):** Render **`View Shopping List`** as a primary button (`btn btn-primary`) right beside **`Regenerate Week`** (`btn btn-secondary`) when a plan exists (and **`Plan My Week`** as `btn btn-primary` when no plan exists yet).
   - **Self-Contained `Customize this week` Accordion (#3):** Remove the detached `Customize this week` button from the top action bar. Instead, render a single cohesive collapsible card directly beneath the action bar whose clickable header (`Customize this week` + compact summary like `5 dinners · Deals on` + rotating chevron) expands/collapses its controls in-place.
   - **Simple Deals Checkbox (#4):** Inside the Customize accordion, replace the `Weekly store deals` label + big switch button with a single clean checkbox: `<label className="inline-flex items-center gap-2 text-sm font-medium cursor-pointer"><input type="checkbox" ... /> Use weekly store deals</label>`.
3. **Context-Aware Back Navigation (`WeeklyPlanSection.tsx`, `InsightsPage.tsx`, `MealDetailPage.tsx`) (#7):**
   - Pass React Router state on meal links: `state={{ backTo: '/', backLabel: 'Back to This Week' }}` from `WeeklyPlanSection.tsx`, and `state={{ backTo: '/insights', backLabel: 'Back to Insights' }}` from `InsightsPage.tsx`.
   - In `MealDetailPage.tsx`, read `useLocation().state` and render the back link to `state?.backTo ?? '/meals'` with label `state?.backLabel ?? 'Back to Meals'`.
4. **Sidebar Nav Ordering (`frontend/src/components/AppShell.tsx`) (#13):**
   - Keep active weekly workflow links at the top (`This Week`, `Shopping List`, `Meals`, `Staples`, `Deals`) and move **`Insights`** to the bottom right above **`Settings`**.

---

## 4. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Reroll Never Wipes Dinner Slot:** When `reroll_slot()` receives an invalid/duplicate `existing_meal_id` with no unused favorite fallback (or `mode="new"` returns an existing ID), the endpoint returns `409 Conflict` and the existing Tuesday `MealPlanSlot` keeps its original `slot_type="planned_meal"` and `meal_id` intact!
2. **Reroll Accepts `new_meal` Independently:** When `SingleSlotProposal` returns an invalid `existing_meal_id` alongside a valid `new_meal`, `reroll_slot()` accepts `new_meal` instead of discarding it.
3. **Scraped Instructions Grounding:** `_discovery_prompt_lines()` includes scraped instructions text when present, and both planner and enrichment prompts contain food-safety temperature/time guidance.
4. **Always-Editable Plans:** Regenerating a plan works without unlocking; rating a `candidate` meal `"loved"` promotes it to `"active"`.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `WeeklyPlanSection` test: verifies no `Lock Plan` / `Draft` pill renders, `View Shopping List` is styled as a button, `Customize this week` expands in-place from its own accordion header, and `Use weekly store deals` is a checkbox.
- `MealDetailPage` test: renders `Back to This Week` when navigated with location state `{ backTo: '/', backLabel: 'Back to This Week' }`, and defaults to `Back to Meals`.
- `AppShell` test: verifies `Insights` appears immediately above `Settings` at the bottom of the desktop sidebar nav.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
