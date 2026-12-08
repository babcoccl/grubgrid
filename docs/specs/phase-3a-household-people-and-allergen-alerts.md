# Spec: Phase 3A — Household Member Profiles & Per-Person Allergy Alerts

> **Spec ID:** `PHASE-3A`  
> **Status:** Ready for Devin.ai *(run after `PHASE-2D` merges)*  
> **Target Branch:** `feat/phase-3a-household-people-and-allergen-alerts`  
> **Recommended Devin Model:** Lite *(standard CRUD table, deterministic safety extension, planner prompt enrichment, and clean UI cards)*  
> **Prerequisites:** `PHASE-2D` merged (`main` at Alembic `0011`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/03-phased-roadmap.md`, `docs/adr/0005-multi-tenant-and-allergy-readiness.md`, `docs/adr/0011-companion-extension-and-safety-engine.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`

---

## 1. Objective

Enable SupperGrid to model every individual eating in the household (adults and kids—without requiring login accounts for kids!) and surface **bold, unmistakable per-person allergy flags** without over-blocking the rest of the family from cooking meals that can be forked or adapted (`ADR-0013`):
1. **Household People Profiles (`household_people`):** Non-login family profiles (`adult` | `kid`) with `name`, optional `linked_user_id`, individual `allergies`, `block_household_plan` (default **`false`**), `dislikes`, `likes`, and `notes`.
2. **Two-Tier Deterministic Allergy Safety (`backend/app/safety/allergens.py` + `backend/app/meals/safety.py`):**
   - Household-level `households.allergies` (and any person with `block_household_plan=True`) continue to **hard-block** meals in Stage 1 & Stage 4 of the planner.
   - Individual `household_people.allergies` with `block_household_plan=False` (the default) **do NOT block** the household from planning or cooking the meal; instead, `AllergenAssessment.person_alerts` emits structured per-person alerts naming that individual, matched allergens, and triggering ingredients.
3. **Per-Person Meal Feedback & Planner Personalization:**
   - Allow optional per-person feedback tags (`person_reactions`) on `meal_feedback` (e.g., *"Adults loved it, Leo skipped it"*), and feed household people's allergies, dislikes, and likes into Stage 3 planner prompts so the AI writes specific, practical parallel kid-fork / swap notes.
4. **Bold Per-Person Alert UI (`SafetyBadge.tsx` + `SettingsPage.tsx`):**
   - Render bold, unmistakable red/amber person-named alert badges (e.g., **`⚠ Emma: Milk allergen`**) across Meals, Recipe Cards, and This Week whenever a meal involves an allergen for a specific household member—while rendering **zero clutter** when no allergies match.

### Explicit Non-Goals (Out of Scope for Phase 3A)
- Do **NOT** implement Kitchen Appliances or Day-of-Week Time/Pre-Prep Schedules (Phase 3B).
- Do **NOT** implement Rotating Breakfasts / School Lunches (Phase 3C).
- Do **NOT** implement Instacart IDP or store digital-cart badges (Phase 3D).
- Do **NOT** implement clinical picky-eater food-chaining workflows (Phase 5).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0012_household_people_and_person_allergies.py`
- `revision = "0012"`, `down_revision = "0011"`.
- Ensure all new SQLAlchemy models are registered on `Base.metadata` and imported in `backend/alembic/env.py`.
- `upgrade()`:
  1. Create table **`household_people`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/households/models.py`):
     - `id`: `UUID`, primary key
     - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
     - `name`: `String(80)`, not null *(e.g. `"Chris"`, `"Emma"`, `"Leo"`)*
     - `role`: `String(16)`, not null, server default `'kid'` *(`"adult"` | `"kid"`)*
     - `linked_user_id`: `UUID`, FK → `users.id` (`ON DELETE SET NULL`), nullable *(optional link for adult login accounts)*
     - `allergies`: `JSONB`, not null, server default `'[]'::jsonb`
     - `block_household_plan`: `Boolean`, not null, server default `false` *(when `false`, meals flag this person boldly without blocking household planning; when `true`, hard-blocks meals identically to `households.allergies`)*
     - `dislikes`: `JSONB`, not null, server default `'[]'::jsonb`
     - `likes`: `JSONB`, not null, server default `'[]'::jsonb`
     - `notes`: `Text`, nullable
     - `is_active`: `Boolean`, not null, server default `true`
     - `sort_order`: `Integer`, not null, server default `'0'`
     - Index `ix_household_people_household_active` on `(household_id, is_active)`.
  2. Add column **`person_reactions`** to **`meal_feedback`** (`backend/app/meals/models.py`):
     - `person_reactions`: `JSONB`, not null, server default `'[]'::jsonb` *(stores list of `{"person_id": str, "person_name": str, "reaction": "loved" | "ok" | "skipped"}`)*
- `downgrade()`:
  - Drop `person_reactions` from `meal_feedback` and drop `household_people`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Household People CRUD (`backend/app/households/`)
Mount under existing `households_router` (`/api/v1/households/people`):
- **Schemas (`backend/app/households/schemas.py`):**
  - `PersonRole = Literal["adult", "kid"]`
  - `HouseholdPersonCreateRequest`:
    - `name: str = Field(min_length=1, max_length=80)`
    - `role: PersonRole = "kid"`
    - `linked_user_id: uuid.UUID | None = None`
    - `allergies: list[str] = Field(default_factory=list)` *(normalized/deduplicated)*
    - `block_household_plan: bool = False`
    - `dislikes: list[str] = Field(default_factory=list)`
    - `likes: list[str] = Field(default_factory=list)`
    - `notes: str | None = Field(default=None, max_length=500)`
    - `sort_order: int = 0`
  - `HouseholdPersonUpdateRequest`: all fields optional (`is_active: bool | None = None` included).
  - `HouseholdPersonOut`: all fields + `id`, `created_at`, `updated_at`.
- **Endpoints (`backend/app/households/router.py`):**
  - `GET /api/v1/households/people` (query `include_inactive: bool = False`) → lists people strictly filtered by `ctx.household_id`, ordered by `sort_order ASC, role ASC, name ASC`.
  - `POST /api/v1/households/people` (`201 Created`) → validates `linked_user_id` (if provided) belongs to `ctx.household_id` via `HouseholdMember`, normalizes allergy/dislike/like lists, persists row.
  - `PATCH /api/v1/households/people/{person_id}` → tenant-scoped update.
  - `DELETE /api/v1/households/people/{person_id}` (`204 No Content`) → tenant-scoped delete.

### 3.2 Deterministic Per-Person Allergy Evaluation (`backend/app/safety/allergens.py` + `backend/app/meals/safety.py`)
1. In `backend/app/safety/allergens.py` (keep 100% pure Python, zero DB/LLM imports):
   - Add models:
     ```python
     class PersonAllergenProfile(BaseModel):
         person_id: str
         person_name: str
         role: Literal["adult", "kid"] = "kid"
         allergies: list[str] = Field(default_factory=list)
         block_household_plan: bool = False

     class PersonAllergenAlert(BaseModel):
         person_id: str
         person_name: str
         role: Literal["adult", "kid"]
         status: Literal["warning", "allergen_alert"]
         matched_allergens: list[str]
         hits: list[AllergenHit]
         block_household_plan: bool = False
     ```
   - Extend `AllergenAssessment` with `person_alerts: list[PersonAllergenAlert] = Field(default_factory=list)`.
   - Extend `assess_meal_safety(...)` with optional `people: Sequence[PersonAllergenProfile] = ()`:
     - First evaluate household-wide allergies: `effective_blocking_allergies = list(household_allergies)` + any `person.allergies` where `person.block_household_plan` is `True`.
     - Run the existing deterministic rule engine against `effective_blocking_allergies` to produce the top-level `status` (`"safe" | "warning" | "blocked_allergen"`) and `hits`.
     - Separately, for every `person` in `people` with non-empty `person.allergies`, run the deterministic engine against that person's `allergies`:
       - If any `confirmed` hit matches → emit `PersonAllergenAlert(status="allergen_alert", matched_allergens=sorted({h.allergen for h in hits if h.severity == "confirmed"}), hits=person_hits, block_household_plan=person.block_household_plan)`.
       - Else if any `warning` hit matches → emit `PersonAllergenAlert(status="warning", matched_allergens=sorted({h.allergen for h in hits}), hits=person_hits, block_household_plan=person.block_household_plan)`.
       - **Critical Invariant:** When `person.block_household_plan` is `False` (default) and `household_allergies` does NOT match, top-level `AllergenAssessment.status` MUST remain `"safe"` (or `"warning"` if household-level ambiguity applies)—it MUST NOT escalate to `"blocked_allergen"`! That guarantees the meal is **never blocked** from the household plan while still carrying a bold `person_alerts` flag for that individual.
2. In `backend/app/meals/safety.py`:
   - Add `load_household_people_profiles(db: AsyncSession, household_id: uuid.UUID) -> list[PersonAllergenProfile]` (loads active `HouseholdPerson` rows in 1 query).
   - Update `assess_loaded_meal(...)` to accept optional `people: Sequence[PersonAllergenProfile] = ()` and pass it into `assess_meal_safety(...)`.
   - Wire `people = await load_household_people_profiles(db, ctx.household_id)` into all meal/plan hydration points (`backend/app/meals/service.py`, `backend/app/meals/router.py`, `backend/app/planner/service.py`, `backend/app/planner/engine.py`).

### 3.3 Planner Integration & Per-Person Feedback (`backend/app/planner/engine.py` + `backend/app/meals/`)
1. **Planner Context & Prompts (`backend/app/planner/engine.py`):**
   - Load active `HouseholdPerson` rows inside `load_planner_context()` and store on `PlannerContext.people`.
   - Stage 1 & Stage 4 hard-blocking: pass `people` into `assess_meal_safety(...)`. Because `assess_meal_safety` only returns `status == "blocked_allergen"` for `households.allergies` and people with `block_household_plan=True`, meals affecting a `block_household_plan=False` person remain **eligible**, while meals affecting a strict household/person blocker remain **hard-blocked**.
   - Add a `[HOUSEHOLD PEOPLE & INDIVIDUAL NEEDS]` prompt section to `_weekly_prompt()` and `_reroll_prompt()` listing each active person's name, role, individual flagged allergies, dislikes, and likes. Instruct the LLM: *"When planning a meal that overlaps an individual's flagged allergen (non-blocking), include a brief, practical parallel-meal swap or set-aside instruction in `custom_kid_notes` naming that person."*
2. **Per-Person Meal Feedback (`backend/app/shopping/schemas.py` + `backend/app/meals/router.py`):**
   - Extend `MealFeedbackCreateRequest` and `MealFeedbackOut` with optional `person_reactions: list[PersonReactionInOut] = Field(default_factory=list)` (`{ person_id: uuid.UUID, person_name: str | None = None, reaction: Literal["loved", "ok", "skipped"] }`).
   - Validate any supplied `person_id` belongs to `ctx.household_id` and hydrate `person_name` from `HouseholdPerson` on save so feedback stays readable even if a profile is later renamed or archived.

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Bold Named Per-Person Allergen Flag (`frontend/src/components/SafetyBadge.tsx`):**
   - Keep returning `null` (zero clutter!) when `safety.status === 'safe'` AND `(safety.person_alerts?.length ?? 0) === 0`.
   - Render existing household-level `Allergen conflict` / `Verify label` badge when `safety.status !== 'safe'`.
   - For each alert in `safety.person_alerts`:
     - Render a **bold, unmistakably prominent pill** naming the exact person and matched allergen(s):
       - For `status === 'allergen_alert'`: high-contrast red border/fill (`border-red-500 bg-red-600 text-white dark:border-red-500 dark:bg-red-700 dark:text-white font-bold`) with `AlertTriangle` icon and text e.g. **`Emma: milk allergen`** (clickable to expand the exact triggering ingredient(s) and reason, e.g., `cheddar cheese — milk`, plus disclaimer *"Verify labels and prep a safe portion for Emma"*).
       - For `status === 'warning'`: bold amber border/fill (`border-amber-400 bg-amber-100 text-amber-950 font-semibold`) with text e.g. **`Emma: verify milk`**.
   - Because `SafetyBadge` is already rendered on Meals, Recipe Cards (`/meals/:mealId`), and This Week dinner cards, every surface immediately displays these bold per-person flags automatically!
3. **Household People Manager (`frontend/src/pages/SettingsPage.tsx`):**
   - Add a clean **"Family & Household Profiles"** card (above or near Allergies & Dislikes) using Warm Kitchen styling:
     - Lists existing `household_people` with role pill (`Adult` / `Kid`), allergy pills, likes/dislikes chips, and a quick badge (`Flags meals` vs. `Blocks meals`).
     - Clean **Add Person** form / inline editor: `Name`, `Role (Adult / Kid)`, FDA Top 9 allergy chips + custom allergy input, toggle **"Hard-block meals from weekly plans"** (unchecked by default, with clear helper text: *"Off (default): meals still appear with a bold alert naming this person so you can fork or substitute. On: completely excludes meals with this allergen from planned weeks."*), `Likes`, `Dislikes`, `Notes`, and Save/Delete controls.
4. **Optional Per-Person Feedback Pills (Existing Meal Feedback Drawer/Card):**
   - Where meal feedback is submitted (`MealDetailPage` / `WeeklyPlanSection`), if `household_people` has profiles, show compact optional 1-tap reaction chips per person (`Emma: Loved / OK / Skipped`) without adding friction to standard 1-tap meal rating.

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **People CRUD & Multi-Tenancy:** `GET / POST / PATCH / DELETE /api/v1/households/people` strictly isolate tenants (Household B cannot access/edit/delete Household A's people); invalid cross-tenant `linked_user_id` returns `400`/`404`.
2. **Non-Blocking Per-Person Allergy Alerts:**
   - Household has empty `households.allergies`, Person `"Emma"` has `allergies=["milk"]` and `block_household_plan=False`.
   - Meal `"Tacos"` with `"cheddar cheese"` evaluates to `status="safe"`, `person_alerts=[PersonAllergenAlert(person_name="Emma", status="allergen_alert", matched_allergens=["milk"], ...)]`.
   - Planner Stage 1 & Stage 4 **do NOT exclude** `"Tacos"` from generated plans or rerolls, AND the hydrated slot includes `safety.person_alerts` naming `"Emma"`.
3. **Opt-In Per-Person Hard Block:**
   - Setting `block_household_plan=True` on `"Emma"` causes `"Tacos"` to evaluate to `status="blocked_allergen"` (with `person_alerts` still populated) and hard-blocks `"Tacos"` in planner Stage 1 & Stage 4.
4. **Hidden-Source Accuracy for People:** Person `"Leo"` with `allergies=["wheat"]` triggers a bold alert on `"Teriyaki Chicken"` containing `"soy sauce"` (hidden wheat), while `"gluten-free soy sauce"` does NOT alert `"Leo"` for wheat.
5. **Per-Person Feedback:** Submitting `person_reactions` persists and hydrates `person_name`; cross-tenant `person_id` is rejected (`400`/`404`).
6. **Alembic Migration:** `0012` upgrades and downgrades cleanly (`0011` <-> `0012`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `SafetyBadge` test: returns empty when `status === 'safe'` and `person_alerts` is empty; renders bold `Emma: milk allergen` badge and expands ingredient details when `person_alerts` is present even though `status === 'safe'`.
- `SettingsPage` test: creates, edits, and deletes a household person profile via `/api/v1/households/people`.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
