# Spec: Phase 4E — DAKboard & Open Smart Planning Boards (`.ics`, JSON & Kiosk View)

> **Spec ID:** `PHASE-4E`  
> **Status:** Ready for Devin.ai *(run after `PHASE-4D` merges to `main`)*  
> **Target Branch:** `feat/phase-4e-dakboard-and-open-smart-boards`  
> **Recommended Devin Model:** Lite *(revocable read-only feed tokens mirroring Phase 2A's `companion_tokens`, pure RFC 5545 `.ics` serializer, DAKboard JSON formatter, and frameless Kiosk route)*  
> **Prerequisites:** `PHASE-4D` merged (`main` at Alembic `0024`)  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0011-companion-extension-and-safety-engine.md`, `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

---

## 1. Objective

Put SupperGrid's weekly family plan onto the kitchen wall—optimized first for **DAKboard**, while remaining 100% open-standards compatible with **Home Assistant**, **Apple/Google Calendar**, and **MagicMirror²** (`ADR-0015`):
1. **Revocable Read-Only Feed Tokens (`household_feed_tokens`, prefix `sgf_`):**
   - Separate security boundary from `sgc_` Companion tokens: `sgf_` tokens are **strictly read-only** (can ONLY read the household's meal/menu/kiosk feeds—NEVER mutate meals, plans, shopping lists, or settings!), SHA-256 hashed in Postgres, shown once on creation, and revocable/rotatable anytime in Settings.
2. **Three DAKboard-Ready Open Feed Formats (`backend/app/feeds/`):**
   - **iCal (`.ics`) Subscription (`GET /api/v1/feeds/{token}/meals.ics`):** Valid RFC 5545 `text/calendar; charset=utf-8` emitting clean all-day events across current + next week for Dinners (with pre-prep & kid fork in `DESCRIPTION`), optional Breakfasts, and Kids' Lunches + Cafeteria menu—pasteable directly into **DAKboard Calendar blocks** and Apple/Google Calendar!
   - **Read-Only JSON Endpoint (`GET /api/v1/feeds/{token}/week.json` & `GET /api/v1/feeds/week.json` with `Authorization: Bearer sgf_...`):**
     - Default (`format=full`): rich structured JSON of current week (plus today/tomorrow spotlight, pre-prep reminders, breakfasts, kid lunches, cafeteria menus) ideal for **Home Assistant** REST sensors & **MagicMirror²**.
     - DAKboard Fetch mode (`?format=dakboard`): clean flat JSON array of `[{"title": "Tue · Dinner", "value": "Roasted Chicken Thighs", "subtitle": "Breakfast: Cereal · Emma: Pack · Leo: School+"}]` designed specifically for **DAKboard External Data / Fetch JSON** blocks!
3. **Frameless DAKboard Kiosk Embed View (`https://suppergrid.com/kiosk?token=sgf_...`):**
   - Public-route passive React view (no login cookie required—fetches ONLY via the read-only `sgf_` token!) designed to drop straight into a **DAKboard Custom Embed / iFrame block** or a kitchen tablet:
     - Query options: `?token=sgf_...&theme=dark|light|transparent&days=5|7` (default `theme=dark`, `days=5` or `7`).
     - Full-bleed `h-dvh w-full` zero-scroll responsive layout, crisp large TV-legible typography, **Tonight's Dinner** spotlight + upcoming week cards (showing dinner, pre-prep cue, breakfast, kids' pack-vs-school badges, and cafeteria menu!), quietly auto-refreshing every **15 minutes**.
4. **Copy-Paste DAKboard Setup Card in Settings (`SettingsPage.tsx`):**
   - Manage `sgf_` Smart Board Tokens (Create / Revoke) and display 1-click **Copy URL** buttons for all three DAKboard integration modes (iCal `.ics`, DAKboard Embed iFrame URL with theme picker, and DAKboard JSON Fetch URL).

### Explicit Non-Goals (Out of Scope for Phase 4E)
- Do **NOT** allow `sgf_` feed tokens to authenticate against ANY non-feed `/api/v1/*` route (strict privilege separation verified by test!).
- Do **NOT** expose private household email addresses, invite links, shopping list prices, or user passwords in any feed response.
- Do **NOT** add third-party iCal libraries if a clean, strict ~80-line RFC 5545 formatter (CRLF line endings, proper escaping of `,`/`;`/`\`/`\n`, deterministic `UID`, `DTSTAMP`, `VALUE=DATE` all-day spans) handles it with zero extra dependencies!

---

## 2. Database Migration (`backend/`)

### Alembic Migration `0025_household_feed_tokens.py`
- `revision = "0025"`, `down_revision = "0024"`.
- Register `HouseholdFeedToken` in `backend/alembic/env.py`.
- `upgrade()`:
  - Create table **`household_feed_tokens`** (multi-tenant `TenantMixin`, `Base` in `backend/app/feeds/models.py`):
    - `id`: `UUID`, primary key
    - `household_id`: `UUID`, FK → `households.id` (`ON DELETE CASCADE`), not null, indexed
    - `created_by_user_id`: `UUID`, FK → `users.id` (`ON DELETE SET NULL`), nullable
    - `label`: `String(120)`, not null *(e.g. `"Kitchen DAKboard"`)*
    - `token_prefix`: `String(16)`, not null *(e.g. `"sgf_Ab12Cd34"`)*
    - `token_hash`: `String(64)`, unique, not null, indexed *(SHA-256 hex digest)*
    - `include_breakfast_lunch`: `Boolean`, not null, server default `true`
    - `last_used_at`: `DateTime(timezone=True)`, nullable
    - `revoked_at`: `DateTime(timezone=True)`, nullable
    - `created_at`: `DateTime(timezone=True)`, not null, server default `now()`
- `downgrade()`:
  - Drop `household_feed_tokens`.
  - Verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` succeed cleanly against PostgreSQL.

---

## 3. Backend Specification (`backend/`)

### 3.1 Token Generation & Strict Read-Only Guard (`backend/app/core/security.py`, `backend/app/feeds/`)
1. In `backend/app/core/security.py`, add:
   - `FEED_TOKEN_PREFIX = "sgf_"`
   - `generate_feed_token() -> tuple[str, str, str]` (`plaintext`, `prefix[:12]`, `sha256_hex`) and `hash_feed_token(token: str) -> str`.
2. **CRITICAL SECURITY INVARIANT:** `get_current_context()` in `backend/app/core/deps.py` MUST NEVER accept `sgf_` tokens — `sgf_` tokens are resolved **exclusively** inside `backend/app/feeds/router.py` via `_resolve_feed_token(db, token)` (checking `token_hash == hash_feed_token(token)` and `revoked_at IS NULL`, throttling `last_used_at` updates to every 15 minutes).
   - Never log raw `sgf_` tokens!

### 3.2 Token Management Endpoints (Authenticated `InteractiveContext`, under `/api/v1/households/feed-tokens`)
- `GET /api/v1/households/feed-tokens` → lists active/revoked feed tokens for `ctx.household_id` (prefix, label, `include_breakfast_lunch`, `last_used_at`, `revoked_at` — NEVER plaintext or hash!).
- `POST /api/v1/households/feed-tokens` (`201 Created`, `{ label: str, include_breakfast_lunch: bool = True }`) → returns plaintext `token` **once** along with ready-to-use `ics_path`, `json_path`, `dakboard_json_path`, and `kiosk_path`.
- `DELETE /api/v1/households/feed-tokens/{token_id}` (`204 No Content`) → sets `revoked_at = now()`, immediately invalidating all feed URLs using that token!

### 3.3 Public Tokenized Read-Only Feed Endpoints (`backend/app/feeds/`, mounted at `/api/v1/feeds`)
All return `Cache-Control: private, max-age=300` (5-minute safe caching) and `404` / `401` on invalid or revoked tokens:
1. **`GET /api/v1/feeds/{token}/meals.ics`:**
   - Queries current week AND next week `MealPlan`s (plus `SchoolLunchMenu`s) for the token's `household_id`.
   - Emits RFC 5545 `VCALENDAR` (`PRODID:-//SupperGrid//Weekly Meal Plan//EN`, `X-WR-CALNAME:<Household> Meal Plan`, `REFRESH-INTERVAL;VALUE=DURATION:PT1H`):
     - For every planned dinner: all-day `VEVENT` (`DTSTART;VALUE=DATE:YYYYMMDD`, `DTEND;VALUE=DATE:YYYYMMDD+1`), `SUMMARY:Dinner: <Meal Title>`, `DESCRIPTION` including concise summary, cook time, pre-prep note (if present), and kid fork (if enabled & present).
     - For `leftovers` / `eat_out`: `SUMMARY:Dinner: Leftovers` / `Dinner: Eat Out`.
     - When `token.include_breakfast_lunch` is `True`: adds concise all-day summary lines (either inside the day's description or a compact `Meals: Breakfast & Lunches` all-day event listing `Breakfast: ...`, `Emma: Pack`, `Leo: School + snacks`, `Cafeteria: ...`).
   - Properly escapes RFC 5545 special chars (`\`, `,`, `;`, newlines as `\n`) and uses `\r\n` CRLF line endings!
2. **`GET /api/v1/feeds/{token}/week.json`** (and Bearer header variant **`GET /api/v1/feeds/week.json`** reading `Authorization: Bearer sgf_...` for DAKboard's Bearer Auth JSON block!):
   - Query param: `format: Literal["full", "dakboard"] = "full"`, `days: int = Query(default=7, ge=1, le=14)`.
   - `format="full"`: returns `SmartBoardWeekOut` (`household_name`, `week_start_date`, `today_date`, `generated_at`, `pre_prep_reminders`, `days: list[SmartBoardDayOut]` with `date`, `day_name`, `is_today`, `dinner_title`, `dinner_summary`, `slot_type`, `total_minutes`, `pre_prep_note`, `kid_fork_note`, `breakfast_text`, `lunches`, `cafeteria_menus` — zero PII/emails!).
   - `format="dakboard"`: returns a clean flat JSON list of `{ "title": "Tue Dec 8 — Dinner", "value": "Roasted Chicken Thighs", "subtitle": "35 min · Breakfast: Cereal · Emma: Pack · Leo: School+" }` items ready for DAKboard's External Data / JSON Fetch block!

---

## 4. Frontend Specification (`frontend/`)

1. **OpenAPI & Type Sync:** Export `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
2. **Frameless DAKboard Kiosk Wall Route (`frontend/src/pages/KioskPage.tsx`, registered at `/kiosk` OUTSIDE `RequireAuth` & `AppShell`!):**
   - Reads query params: `token` (`sgf_...`), `theme` (`"dark"` default | `"light"` | `"transparent"`), `days` (`5` or `7`, default `7`).
   - Fetches `GET /api/v1/feeds/{token}/week.json?format=full&days={days}` via React Query with **`refetchInterval: 15 * 60 * 1000`** (quiet 15-min auto-refresh).
   - **Layout optimized for DAKboard Custom Embed / iFrame & Wall Tablets:**
     - Zero navigation chrome, zero interactive buttons/scrollbars (`min-h-dvh w-full p-4 md:p-6`), high-contrast large typography legible from across the kitchen!
     - **Top Spotlight:** **"Tonight's Dinner"** hero banner (meal title, concise description, cook time, Pre-Prep callout if present, plus Tomorrow's Pre-Prep cue if present!).
     - **Compact Multi-Day Grid (`days` columns on wide screens):** Each day shows Day/Date, Dinner title (or Leftovers / Eat Out), plus quiet Breakfast & Per-Kid Lunch pills (`Emma: Pack`, `Leo: School+`) and Cafeteria menu line when present!
     - Clean friendly error state if `token` is missing or revoked (*"Invalid or revoked SupperGrid Smart Board link. Generate a new link in Settings → Smart Boards."*).
3. **Smart Boards & DAKboard Card (`frontend/src/pages/SettingsPage.tsx`):**
   - Add a **"Smart Boards & DAKboard"** card (mirroring the clean `Browser Companion` token UI):
     - Create labeled `sgf_` read-only token (`e.g. "Kitchen DAKboard"`, checkbox `Include Breakfast & School Lunches`), revoke existing tokens.
     - On creation, shows one-time copy boxes for:
       1. **DAKboard iFrame / Kiosk URL** (with Dark / Light / Transparent theme toggle right in the copy helper!)
       2. **DAKboard / Apple / Google Calendar (`.ics`) URL**
       3. **DAKboard Fetch JSON (`?format=dakboard`) & Home Assistant JSON URL**

---

## 5. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Backend (`pytest -q`)
1. **Strict Security Separation:**
   - `sgf_` feed token works on `GET /api/v1/feeds/{token}/meals.ics`, `GET /api/v1/feeds/{token}/week.json`, and Bearer `GET /api/v1/feeds/week.json`.
   - `sgf_` token is **strictly rejected (`401`)** on normal authenticated routes (`GET /api/v1/auth/me`, `GET /api/v1/meals`, `POST /api/v1/shopping-lists/generate`, `GET /api/v1/households/feed-tokens`)!
   - Revoking a feed token immediately returns `401`/`404` on all feed endpoints.
   - Multi-tenant isolation: Household A's feed token returns ONLY Household A's meals/lunches/cafeteria menus and zero emails/PII.
2. **RFC 5545 `.ics` & DAKboard JSON Validation:**
   - `.ics` output contains `BEGIN:VCALENDAR`, `END:VCALENDAR`, CRLF `\r\n` line endings, valid `DTSTART;VALUE=DATE:` / `DTEND;VALUE=DATE:`, properly escaped commas/semicolons/newlines, and dinner/breakfast/lunch events.
   - `?format=dakboard` returns a valid JSON array of objects with `title`, `value`, and `subtitle` keys.
3. **Alembic Migration `0025`:** Upgrades and downgrades cleanly (`0024` <-> `0025`).

### Frontend (`vitest`, `tsc --noEmit`, `lint`, `build`)
- `KioskPage` test: renders frameless Tonight's Dinner spotlight + weekly grid using `token` query param without requiring an authenticated session, supports `theme=dark|light|transparent`, and shows friendly error state on missing/invalid token.
- `SettingsPage` test: creates and revokes a Smart Board `sgf_` token and displays copyable DAKboard iFrame, `.ics`, and JSON URLs.

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q`, Alembic round-trip, OpenAPI sync.
- Frontend: `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
