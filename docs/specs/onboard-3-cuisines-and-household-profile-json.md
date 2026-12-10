# Spec: ONBOARD-3 — Preferred Cuisines & Hybrid LLM `HouseholdProfile` JSON Contract

> **Spec ID:** `ONBOARD-3`  
> **Status:** Ready for Devin.ai *(run after `ONBOARD-2` merges to `main`)*  
> **Target Branch:** `feat/onboard-3-cuisines-and-household-profile-json`  
> **Recommended Devin Model:** Higher *(cross-cutting Pydantic `HouseholdProfile` contract, LLM synthesis + fallback, Stage 2/3 planner integration, Settings viewer)*  
> **Prerequisites:** `ONBOARD-2` merged (`main` at Alembic `0021`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`, `docs/adr/0014-fast-two-phase-meal-planning.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Introduce **preferred cuisine types** and a **standardized, versioned `HouseholdProfile` JSON contract** (`households.profile_json`) that captures deterministic household facts alongside an LLM-synthesized culinary planning brief—giving SupperGrid's meal planner a clean, consistent, inspectable contract for every future weekly generation (`ADR-0017`):

1. **Predefined Ethnic / Culinary Cuisines Catalog:**
   - Expose a curated `CUISINE_CATALOG` (`GET /api/v1/households/cuisines`) and persist `preferred_cuisines: list[str]` in `households.settings_json` (validated and editable via `PATCH /api/v1/households/current`).
2. **Hybrid `HouseholdProfile` JSON Contract (`0022` + `backend/app/households/profile.py`):**
   - Strict Pydantic contract (`schema_version = 1`) split cleanly into:
     - **`deterministic` (code-compiled directly from DB tables — 100% allergy-safe!):** household size (`adults`, `kids`), `people` (names, roles, individual allergies, `block_household_plan`, likes, dislikes), `hard_allergies`, `household_dislikes`, `dietary_notes`, `appliances`, `dinner_nights` (scheduled days + time budgets), `preferred_cuisines`, `preferred_recipe_sites`, `pantry_on_hand` (from active `stock_mode == "always_on_hand"` staples), `stores`, and `favorite_meal_titles` (top active favorites).
     - **`llm_brief` (synthesized via `llm.complete_json(..., response_model=HouseholdProfileBrief)` with deterministic fallback if LLM fails):** `cooking_persona` (1–2 sentences), `weeknight_strategy`, `flavor_directions` (short list), `kid_friendly_strategy`, `protein_rotation_hints` (short list), and `search_query_themes` (3–6 short recipe-discovery themes combining cuisines, appliances, and family preferences!).
   - Endpoints:
     - `GET /api/v1/households/profile` — returns current stored profile (auto-refreshing `deterministic` facts in place if missing or stale!).
     - `POST /api/v1/households/profile/generate` — compiles `deterministic` facts, synthesizes `llm_brief` via `LLMProvider` (falling back gracefully to a deterministic brief if the LLM times out or fails so onboarding never breaks!), persists `households.profile_json` + `households.profile_updated_at`, and returns `HouseholdProfileOut`.
   - Automatic deterministic sync: whenever household settings, people, appliances, schedules, or pantry-on-hand change, keep `deterministic` synchronized (or mark stale so `GET /profile` and the planner always see up-to-date canonical facts!).
3. **Planner Engine Integration (`backend/app/planner/engine.py`):**
   - **Stage 2 Discovery (`discover_recipes`):** Incorporate `preferred_cuisines` and `profile.llm_brief.search_query_themes` (when present) into recipe search queries alongside weekly deals and `preferred_recipe_sites`.
   - **Stage 3 Weekly Prompt (`_weekly_prompt`):** Include a compact `[HOUSEHOLD PROFILE JSON]` contract section (serializing the canonical `HouseholdProfile` JSON cleanly—while preserving explicit `[HARD ALLERGY EXCLUSIONS]` and all Stage 1 / Stage 4 deterministic safety/allergen/appliance/variety guards untouched!).
4. **Settings UI — Preferred Cuisines & Household Profile Card (`frontend/src/pages/SettingsPage.tsx`):**
   - Add a **Preferred Cuisines** chip selector to Settings.
   - Add a **Household Profile** card on Settings displaying the human-readable synthesized brief (`cooking_persona`, `weeknight_strategy`, `flavor_directions`, `search_query_themes`), timestamp, a **"Rebuild Profile"** button (`POST /api/v1/households/profile/generate`), and a collapsible **"View JSON contract"** `<details>` viewer!

### Explicit Non-Goals (Out of Scope for ONBOARD-3)
- Do **NOT** rebuild `OnboardingPage.tsx` yet (`ONBOARD-4` wires the new 5-step wizard + animated launch screen onto this API!).
- Do **NOT** weaken or bypass any deterministic allergy, appliance, or variety checks in `backend/app/safety/allergens.py` or `backend/app/planner/engine.py` (`AGENTS.md` invariant!).
- Do **NOT** make live LLM calls in `pytest`, `vitest`, or Playwright E2E.

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0022_household_profile_json.py`
- `revision = "0022"`, `down_revision = "0021"`.
- `upgrade()`:
  - Add columns to **`households`** (`backend/app/households/models.py`):
    - `profile_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)`
    - `profile_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)`
- `downgrade()`:
  - Drop `profile_updated_at` and `profile_json` from `households`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Curated Cuisines Catalog (`backend/app/households/presets.py`, `models.py`, `schemas.py`, `service.py`, `router.py`)
1. **`CUISINE_CATALOG` (`backend/app/households/presets.py`):**
   - List of `CuisinePresetOut(slug, label)`:
     - `american` (*American Classics*), `italian` (*Italian*), `mexican` (*Mexican / Tex-Mex*), `asian` (*Asian / Stir-Fry*), `mediterranean` (*Mediterranean / Greek*), `indian` (*Indian*), `thai` (*Thai*), `japanese` (*Japanese*), `middle_eastern` (*Middle Eastern*), `bbq_southern` (*BBQ / Southern*), `comfort` (*Comfort Food*), `healthy_bowls` (*Healthy Bowls & Salads*), `seafood` (*Seafood*), `soups_stews` (*Soups & Chili*).
2. **Model & Schema Wiring:**
   - Add `@property def preferred_cuisines(self) -> list[str]` on `Household` reading `(self.settings_json or {}).get("preferred_cuisines", [])`.
   - Expose `preferred_cuisines: list[str] = Field(default_factory=list, max_length=20)` on `HouseholdOut` and optional `preferred_cuisines: list[str] | None = None` on `HouseholdUpdateRequest` (normalized lowercase slugs/names, deduplicated, max 20).
   - Add `GET /api/v1/households/cuisines` returning `list[CuisinePresetOut]`.

### 3.2 Hybrid `HouseholdProfile` Contract & Synthesis Service (`backend/app/households/profile.py`)
1. **Pydantic Schemas (`backend/app/households/profile.py` & `schemas.py`):**
   - `ProfilePersonFact(BaseModel)`: `name: str`, `role: str`, `allergies: list[str]`, `block_household_plan: bool`, `likes: list[str]`, `dislikes: list[str]`.
   - `ProfileDinnerNightFact(BaseModel)`: `day_of_week: int`, `day_name: str`, `max_active_minutes: int | None`, `schedule_label: str | None`.
   - `HouseholdProfileFacts(BaseModel)`:
     - `household_name: str`
     - `adults_count: int`
     - `kids_count: int`
     - `people: list[ProfilePersonFact]`
     - `hard_allergies: list[str]` *(union of `household.allergies` and any person with `block_household_plan=True`)*
     - `household_dislikes: list[str]`
     - `dietary_notes: str | None`
     - `appliances: list[str]`
     - `dinner_nights: list[ProfileDinnerNightFact]`
     - `preferred_cuisines: list[str]`
     - `preferred_recipe_sites: list[str]`
     - `pantry_on_hand: list[str]` *(capped cleanly at top 60 display names)*
     - `stores: list[str]`
     - `favorite_meal_titles: list[str]` *(capped at top 20 active favorites)*
   - `HouseholdProfileBrief(BaseModel)` (`ConfigDict(extra="forbid")`):
     - `cooking_persona: str = Field(max_length=320)`
     - `weeknight_strategy: str = Field(max_length=280)`
     - `flavor_directions: list[str] = Field(default_factory=list, max_length=8)`
     - `kid_friendly_strategy: str | None = Field(default=None, max_length=240)`
     - `protein_rotation_hints: list[str] = Field(default_factory=list, max_length=6)`
     - `search_query_themes: list[str] = Field(default_factory=list, max_length=6)`
   - `HouseholdProfile(BaseModel)`:
     - `schema_version: Literal[1] = 1`
     - `deterministic: HouseholdProfileFacts`
     - `llm_brief: HouseholdProfileBrief`
     - `brief_source: Literal["llm", "fallback"] = "llm"`
     - `updated_at: datetime | None = None`
2. **Deterministic Builder & LLM Synthesizer (`backend/app/households/profile.py`):**
   - `async def compile_deterministic_facts(db: AsyncSession, household_id: uuid.UUID) -> HouseholdProfileFacts` — loads `Household`, `HouseholdPerson` (active), `HouseholdDaySchedule`, `HouseholdStore`, active `PantryStaple` (`stock_mode == "always_on_hand"`), and active `Meal` titles—every single query strictly scoped to `household_id`!
   - `def fallback_profile_brief(facts: HouseholdProfileFacts) -> HouseholdProfileBrief` — builds a clean, sensible brief deterministically if the LLM call fails or times out.
   - `async def generate_household_profile(db: AsyncSession, household_id: uuid.UUID, llm: LLMProvider) -> HouseholdProfile`:
     - Compiles `facts` first (outside any row lock).
     - Runs 1 focused `llm.complete_json(...)` call (`max_tokens=700`, `repair=False`, using `LLM_FAST_MODEL` if configured, wrapped in `try/except Exception` falling back to `fallback_profile_brief(facts)` with `brief_source="fallback"` so generation NEVER returns 500!).
     - Acquires row lock on `Household`, saves `household.profile_json = profile.model_dump(mode="json")` and `household.profile_updated_at = now`, commits, and returns `HouseholdProfile`.
   - `async def load_fresh_household_profile(db: AsyncSession, household_id: uuid.UUID) -> HouseholdProfile`:
     - Compiles current `deterministic` facts from DB and merges them with the stored `llm_brief` (or `fallback_profile_brief` if never generated yet!) so the planner and `GET /profile` NEVER serve stale allergies, people, or appliances even if the user edited Settings without clicking "Rebuild Profile"!
3. **Endpoints (`backend/app/households/router.py`):**
   - `GET /api/v1/households/profile` → `HouseholdProfile` (scoped to `ctx.household_id`).
   - `POST /api/v1/households/profile/generate` → `HouseholdProfile` (uses `LLMProviderDep`, scoped to `ctx.household_id`, wrapped in `interactive_llm_priority(ctx.household_id)` so background enrichments yield immediately!).
4. **Offline Stub Fixture (`backend/app/core/deps.py` & `backend/tests/conftest.py`):**
   - Register `"HouseholdProfileBrief"` in BOTH `default_llm_fixtures()` in `backend/app/core/deps.py` AND `llm_provider` in `backend/tests/conftest.py` so offline tests and Playwright E2E (`LLM_PROVIDER=stub`) always produce a valid deterministic profile!

### 3.3 Planner Engine Integration (`backend/app/planner/engine.py`)
1. **Load Fresh Profile in `load_planner_context()`:**
   - Attach `profile: HouseholdProfile` onto `PlannerContext` (via `load_fresh_household_profile(db, ctx.household_id)`).
2. **Stage 2 Discovery (`discover_recipes`):**
   - Incorporate `preferred_cuisines` and `context.profile.llm_brief.search_query_themes` when building search queries (rotating themes cleanly across regenerations while keeping weekly deals & `preferred_recipe_sites` respected!).
3. **Stage 3 Weekly Prompt (`_weekly_prompt`):**
   - Include a compact `[HOUSEHOLD PROFILE CONTRACT]` JSON block containing `preferred_cuisines`, `pantry_on_hand` (capped cleanly), and `llm_brief` (`cooking_persona`, `weeknight_strategy`, `flavor_directions`, `kid_friendly_strategy`, `protein_rotation_hints`) alongside the explicit `[HARD ALLERGY EXCLUSIONS]`, `[HOUSEHOLD PEOPLE & INDIVIDUAL NEEDS]`, `[KITCHEN APPLIANCES OWNED]`, and `[DAY-OF-WEEK TIME BUDGETS & RHYTHM]` sections—keeping total prompt tokens tight and keeping all Stage 1 / Stage 4 deterministic checks 100% unchanged!

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:**
   - Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Settings Page — Preferred Cuisines & Household Profile Card (`frontend/src/pages/SettingsPage.tsx`):**
   - Add a **Preferred Cuisines** multi-select chip section (using `GET /api/v1/households/cuisines` with `aria-pressed` chips matching Settings' accessibility pattern!) saved via `PATCH /api/v1/households/current`.
   - Add a **Household Profile** card on `SettingsPage.tsx`:
     - Loads `GET /api/v1/households/profile`.
     - Displays `cooking_persona`, `weeknight_strategy`, `flavor_directions` pills, `kid_friendly_strategy` (when present), `search_query_themes` pills, and last-updated timestamp.
     - Includes a **`Rebuild Profile`** button calling `POST /api/v1/households/profile/generate` (invalidating `['household-profile']`).
     - Includes a collapsible `<details>` block labeled **`View JSON contract`** rendering formatted `<pre>` JSON (`overflow-x-auto max-w-full` so mobile `390px` never overflows!).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Alembic `0022`:** Upgrades and downgrades cleanly (`0021` <-> `0022`).
2. **Preferred Cuisines:** `GET /api/v1/households/cuisines` returns catalog; `PATCH /api/v1/households/current` persists and normalizes `preferred_cuisines`.
3. **HouseholdProfile Generation, Freshness, Fallback & Tenant Isolation:**
   - `POST /api/v1/households/profile/generate` compiles exact `deterministic` facts (people, hard allergies, appliances, dinner nights, cuisines, preferred blogs, `always_on_hand` pantry items, stores, favorites), synthesizes `llm_brief` via `StubLLMProvider`, persists `profile_json`, and returns `schema_version == 1`.
   - When `LLMProvider` raises an exception, `POST /profile/generate` still succeeds with `brief_source == "fallback"` and valid structured JSON (never 500!).
   - After editing household allergies/people in Settings, `GET /api/v1/households/profile` immediately reflects the updated `deterministic` facts (zero stale allergy data!).
   - Household B cannot read or overwrite Household A's profile.
4. **Planner Integration:**
   - `_weekly_prompt()` includes the `HouseholdProfile` JSON context and preferred cuisines; Stage 2 discovery incorporates cuisine/theme hints; hard allergen exclusions remain 100% enforced.

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`) & Playwright E2E
- `SettingsPage` tests verify toggling Preferred Cuisines (`aria-pressed`), viewing the Household Profile card + JSON drawer, and clicking `Rebuild Profile`.
- `scripts/run_e2e.sh` passes all **31/31** Playwright E2E tests cleanly (including mobile `390px` zero horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (31/31 green).
