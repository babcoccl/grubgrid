# Spec: Phase 4D — School Lunch Calendar & Newsletter Import (PDF / Image)

> **Spec ID:** `PHASE-4D`  
> **Status:** Ready for Devin.ai *(run after `PHASE-4C` merges to `main`)*  
> **Target Branch:** `feat/phase-4d-school-lunch-calendar-import`  
> **Recommended Devin Model:** Higher *(visual monthly calendar grid OCR/date mapping via Vision-LLM, PDF/image handling, per-day hydration into Phase 4A's lunch footer, and review/edit UI)*  
> **Prerequisites:** `PHASE-4C` merged (`main` at Alembic `0020`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0013-phase-3-personalization-and-digital-cart-transparency.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`, `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md`

---

## 1. Objective

Let parents upload a school's monthly lunch calendar **PDF or image** (straight from the school newsletter email!) so SupperGrid extracts every school day's cafeteria menu and displays it right inside **`PHASE-4A`'s per-day `Lunches` footer** on This Week (`ADR-0015`):
1. **PDF & Image Calendar Importer (`POST /api/v1/school-menus/import`):**
   - Reuses `PHASE-4C`'s `complete_vision_json()` and `backend/app/core/documents.py` (`normalize_image_to_jpeg`, `render_pdf_pages_to_jpeg`, `extract_pdf_text`) to parse monthly grid calendars (where spatial column/date alignment is critical for Vision-LLM!) AND supports pasted newsletter text as a fallback.
   - Extracts day-by-day entries: `menu_date` (`YYYY-MM-DD`), `main_entree` (e.g., `"Cheese or Pepperoni Pizza"`), `alternate_entree` (optional, e.g., `"SunButter & Jelly Sandwich"`), `sides` (optional short list, e.g., `["Garden salad", "Apple slices"]`), and `is_no_school` (`bool`, e.g., `"Teacher In-Service / Holiday"`).
2. **Review & Confirm Before Saving (`school_lunch_menus`):**
   - Returns extracted days for quick 10-second parent review (catching any OCR typo or wrong month/year), then commits cleanly to `school_lunch_menus` (optionally scoped to a `school_label` like `"Elementary"` / `"Middle School"` in case kids attend different schools!).
3. **Seamless Integration on This Week (`PHASE-4A` Footer):**
   - `hydrate_plan()` joins `school_lunch_menus` by `slot_date` and attaches `cafeteria_menu` onto each weekday `MealPlanSlotOut`!
   - Right inside the quiet `🎒 Lunches` footer on This Week, parents immediately see the day's cafeteria option (e.g., `Cafeteria: Cheese Pizza` — or `No School` badge on holidays!) right next to the 1-tap `Emma: Pack ⇄` / `Leo: School + snacks ⇄` pills, making it effortless to tap kids over to `School + snacks` on Pizza Friday!

### Explicit Non-Goals (Out of Scope for Phase 4D)
- Do **NOT** scrape live external school-district websites (Nutrislice/MealViewer web scraping is out of scope here—focused specifically on **PDF/image newsletter attachments** and pasted text per user preference!).
- Do **NOT** automatically overwrite manually set `MealPlanDayLunch` modes when a menu is imported (let the parent 1-tap `Pack` ↔ `School + snacks` — though a quick `"Mark No School days as Off"` helper checkbox on import is welcome!).

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0021_school_lunch_menus.py`
- `revision = "0021"`, `down_revision = "0020"`.
- Register `SchoolLunchMenu` in `backend/alembic/env.py`.
- `upgrade()`:
  - Create table **`school_lunch_menus`** (multi-tenant `TenantMixin`, `TimestampMixin` in `backend/app/routines/models.py` or `backend/app/school_menus/models.py`):
    - `id`: `UUID`, primary key
    - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
    - `school_label`: `String(80)`, not null, server default `'School'` *(e.g., `"Elementary"`, `"Middle School"`)*
    - `menu_date`: `Date`, not null
    - `main_entree`: `String(200)`, nullable *(e.g. `"Cheese or Pepperoni Pizza"`)*
    - `alternate_entree`: `String(200)`, nullable
    - `sides`: `JSONB`, not null, server default `'[]'::jsonb` *(short list of strings)*
    - `is_no_school`: `Boolean`, not null, server default `false`
    - `notes`: `String(240)`, nullable
    - `UniqueConstraint("household_id", "school_label", "menu_date", name="uq_school_lunch_menus_household_school_date")`
    - Index `ix_school_lunch_menus_household_date` on `(household_id, menu_date)`.
- `downgrade()`:
  - Drop `school_lunch_menus`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 School Menus Module (`backend/app/school_menus/`, mounted at `/api/v1/school-menus`)
Create `backend/app/school_menus/{__init__,models,schemas,service,router}.py`:
1. **Schemas:**
   - `SchoolMenuEntryIn`: `menu_date: date`, `main_entree: str | None` (max 200), `alternate_entree: str | None` (max 200), `sides: list[str] = Field(default_factory=list, max_length=10)`, `is_no_school: bool = False`, `notes: str | None` (max 240).
   - `SchoolMenuExtractionResult` (LLM structured response): `detected_month: str | None` (`YYYY-MM`), `entries: list[SchoolMenuEntryIn]`.
   - `SchoolMenuImportPreviewOut`: `school_label: str`, `detected_month: str | None`, `entries: list[SchoolMenuEntryIn]`, `warnings: list[str] = Field(default_factory=list)`.
   - `SchoolMenuBulkUpsertRequest`: `school_label: str = Field(default="School", min_length=1, max_length=80)`, `entries: list[SchoolMenuEntryIn]`.
   - `SchoolMenuEntryOut`: all fields + `id`, `school_label`.
2. **Endpoints:**
   - **`POST /api/v1/school-menus/parse`** (multipart `file: UploadFile | None`, `raw_text: str | None`, `school_label: str = "School"`, `target_month: str | None = None` e.g. `"2026-12"`):
     - Enforces `<= 10 MB`, max 4 PDF pages.
     - For PDF / image uploads: renders via `render_pdf_pages_to_jpeg` / `normalize_image_to_jpeg` and calls `llm.complete_vision_json(...)` with a focused calendar-grid OCR prompt (*"Read the monthly school lunch calendar carefully by matching each cell's day number with its weekday column and month/year (`target_month` if provided). Return one entry per school day with `menu_date` (YYYY-MM-DD), `main_entree`, optional `alternate_entree`, `sides`, and `is_no_school=true` for holidays/in-service days."*). Falls back to `extract_pdf_text()` + text `complete_json()` if `LLM_VISION_MODEL` is not configured and PDF contains selectable text (or returns clear `503` hinting to set `LLM_VISION_MODEL` for image-only calendars).
     - Returns `SchoolMenuImportPreviewOut` (nothing saved yet until user confirms!).
   - **`PUT /api/v1/school-menus/bulk`** (`SchoolMenuBulkUpsertRequest`):
     - Upserts every entry for `(ctx.household_id, school_label, menu_date)` in one transaction and returns saved `list[SchoolMenuEntryOut]`.
   - **`GET /api/v1/school-menus`** (query `start_date: date`, `end_date: date`, optional `school_label`): returns household's school menu entries in that date window, ordered by `menu_date ASC, school_label ASC`.
   - **`DELETE /api/v1/school-menus/{entry_id}`** → tenant-scoped delete (`204 No Content`).

### 3.2 This Week Plan Hydration (`backend/app/planner/schemas.py` + `service.py`)
- Add `SlotCafeteriaMenuOut(BaseModel)`: `school_label: str`, `main_entree: str | None`, `alternate_entree: str | None`, `sides: list[str]`, `is_no_school: bool`.
- Add `cafeteria_menus: list[SlotCafeteriaMenuOut] = Field(default_factory=list)` to `MealPlanSlotOut`.
- In `hydrate_plan()`, load all `SchoolLunchMenu` rows for `ctx.household_id` between `plan.week_start_date` and `plan.week_start_date + timedelta(days=6)` in **one** batched query and attach them to each matching day's `MealPlanSlotOut.cafeteria_menus`!

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **School Menu Importer (`frontend/src/components/SchoolMenuImporter.tsx` inside `/staples` → `Breakfasts & Lunches` tab):**
   - Clean **"Import School Lunch Calendar"** card/modal inside `RoutinesManager`:
     - Inputs: `School name` (default `"School"`, e.g., `"Elementary"`), `Month` picker (`YYYY-MM`, defaults to current month), file dropzone for **PDF or Image** (plus optional `Paste menu text` toggle).
     - Clicking **`Extract Menu`** calls `POST /api/v1/school-menus/parse` and renders an editable day-by-day preview table (`Date`, `Main Entree`, `No School` checkbox, remove row).
     - Clicking **`Save Menu to Calendar`** calls `PUT /api/v1/school-menus/bulk` and invalidates `['meal-plan']` and `['school-menus']`!
     - Also shows a compact month list of currently saved school menu days below (with quick delete).
3. **Cafeteria Menu Inside This Week's `Lunches` Footer (`frontend/src/components/WeeklyPlanSection.tsx`):**
   - Inside each weekday card's quiet `🎒 Lunches` footer (from `PHASE-4A`), whenever `slot.cafeteria_menus.length > 0`:
     - If `is_no_school` is true: display a crisp muted pill **`No School`** (`text-stone-500`).
     - Otherwise display a compact single-line cafeteria hint right above or beside the kid toggle pills: **`Cafeteria: Cheese or Pepperoni Pizza`** (truncated cleanly, hover `title` shows alternate entree & sides!).

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline** (zero live Vision-LLM calls in `pytest`).

### Backend (`pytest -q`)
1. **Calendar Parse & Upsert:**
   - `POST /api/v1/school-menus/parse` parses a generated test PNG (with `StubLLMProvider` + `LLM_VISION_MODEL`), a test PDF, and pasted text into `SchoolMenuImportPreviewOut`.
   - `PUT /api/v1/school-menus/bulk` upserts idempotently on `(household_id, school_label, menu_date)` and enforces `household_id` tenant isolation (`GET` / `DELETE` never leak across households).
2. **Plan Hydration:** `GET /api/v1/meal-plans/current` hydrates `slot.cafeteria_menus` for every day of the week matching `school_lunch_menus` (and stays empty when none exist).
3. **Alembic Migration `0021`:** Upgrades and downgrades cleanly (`0020` <-> `0021`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `SchoolMenuImporter` test: uploads/parses text/file into editable preview rows and saves via `PUT /api/v1/school-menus/bulk`.
- `WeeklyPlanSection` test: displays `Cafeteria: Cheese Pizza` (and `No School` on holiday days) inside the quiet `Lunches` footer without crowding the Dinner card.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
