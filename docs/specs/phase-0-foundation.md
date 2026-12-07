# Spec: Phase 0 — Repository Foundation, Auth, Guardrails & Dev Harness

> **Status:** Ready for Devin.ai  
> **Target Branch:** `feat/phase-0-foundation`  
> **Recommended Devin Model:** Higher *(establishes core scaffolding, auth, migrations, and CI contracts for all subsequent Lite increments)*  
> **Reference Docs:** `AGENTS.md`, `docs/02-architecture-and-data-model.md`, `docs/adr/0001`–`0007`

---

## 1. Objective

Stand up the complete, working foundation of **Grubgrid** (`babcoccl/grubgrid`):
1. Clean monorepo layout (`backend/`, `frontend/`, `infra/`, `.github/workflows/`).
2. Containerized local dev and **Synology DS920+** deployment stacks with an **isolated PostgreSQL 16 container** (never sharing an existing host Postgres instance).
3. Multi-tenant-ready authentication (`users`, `households`, `household_members`, `household_invites`) with secure session cookies and reusable FastAPI `AuthContext` tenant scoping.
4. Typed external adapter protocol interfaces + offline test stubs (`LLMProvider`, `SearchProvider`, `FlyerProvider`, `CartExportAdapter`, `StorageProvider`).
5. Clean, crisp, modern React + TypeScript SPA shell with **Light / Dark / System** theme switcher, working login/register/invite flows, and OpenAPI-generated TypeScript API types.
6. Automated CI quality gates (`ruff`, `mypy`, `pytest`, Alembic round-trip, `eslint`, `tsc`, `vitest`, `vite build`, OpenAPI drift check).

### Explicit Non-Goals (Out of Scope for Phase 0)
Do **NOT** implement any of the following in this PR:
- No `meals`, `pantry_staples`, `household_stores`, `store_deals`, `meal_plans`, `shopping_lists`, or `meal_feedback` tables or endpoints (those belong to Phase 1A–1E).
- No live recipe scraping, Flipp circular fetching, SearXNG search execution, or LLM meal-planning prompts.
- No OAuth/SSO, email-sending SMTP integration, Stripe billing, or AWS Terraform.

---

## 2. Target Repository Structure

```text
.github/
  workflows/
    ci.yml
.gitignore
.env.example
AGENTS.md
docs/
infra/
  README.md
  docker-compose.dev.yml
  docker-compose.synology.yml
  searxng/
    settings.yml
backend/
  Dockerfile
  pyproject.toml
  alembic.ini
  alembic/
    env.py
    script.py.mako
    versions/
      0001_initial_auth_and_households.py
  scripts/
    export_openapi.py
  app/
    __init__.py
    main.py
    core/
      __init__.py
      config.py
      database.py
      logging.py
      security.py
      deps.py
    households/
      __init__.py
      models.py
      schemas.py
      service.py
      router.py
    adapters/
      __init__.py
      llm/
        __init__.py
        base.py
        openai_adapter.py
        stub.py
      search/
        __init__.py
        base.py
        stub.py
      flyers/
        __init__.py
        base.py
        stub.py
      exports/
        __init__.py
        base.py
        stub.py
      storage/
        __init__.py
        base.py
        local.py
        stub.py
  tests/
    conftest.py
    test_health.py
    test_auth_and_households.py
    test_adapters.py
frontend/
  index.html
  package.json
  tsconfig.json
  vite.config.ts
  eslint.config.js
  public/
    manifest.webmanifest
    favicon.svg
  src/
    main.tsx
    App.tsx
    index.css
    api/
      openapi.json          # Exported from backend; verified in CI
      schema.d.ts           # Auto-generated via openapi-typescript
      client.ts             # Typed fetch wrapper (includes credentials: 'include')
    theme/
      ThemeProvider.tsx     # Light / Dark / System theme state + localStorage persistence
      ThemeToggle.tsx
    auth/
      AuthContext.tsx
      ProtectedRoute.tsx
      LoginPage.tsx
      RegisterPage.tsx
    components/
      AppShell.tsx          # Responsive mobile-first + desktop navigation shell
    pages/
      DashboardPage.tsx     # "Hello Household" status, members list & invite generator
      PlaceholderPage.tsx   # Clean empty states for upcoming Phase 1 tabs
    tests/
      setup.ts
      theme.test.tsx
      auth.test.tsx
```

---

## 3. Detailed Backend Requirements (`backend/`)

### 3.1 Tooling & Dependencies (`pyproject.toml`)
- Python `>=3.12`.
- Runtime dependencies:
  - `fastapi`, `uvicorn[standard]`, `pydantic>=2`, `pydantic-settings`, `email-validator`
  - `sqlalchemy[asyncio]>=2.0`, `asyncpg`, `alembic`
  - `argon2-cffi` *(use Argon2id directly—do NOT use unmaintained `passlib`)*
  - `pyjwt` (HS256 signed JWTs for session tokens)
  - `httpx`, `openai` (for `OpenAILLMAdapter` skeleton)
- Dev dependencies (`[project.optional-dependencies].dev`):
  - `pytest`, `pytest-asyncio`, `ruff`, `mypy`, `types-python-dateutil` (as needed)
- Configure `ruff` (line length 100, lint + format) and `mypy` (`strict = false` or clean typed config with `disallow_untyped_defs = true`, `plugins = ["pydantic.mypy"]` if appropriate; zero errors on `mypy app`).

### 3.2 Configuration (`app/core/config.py`)
Use `pydantic-settings` (`BaseSettings`) reading environment variables with sane local-dev defaults:
- `APP_ENV`: `"development"` | `"production"` | `"test"` (default `"development"`)
- `APP_NAME`: `"Grubgrid"`
- `DATABASE_URL`: `postgresql+asyncpg://grubgrid:grubgrid@localhost:5432/grubgrid`
- `JWT_SECRET_KEY`: string (required in production; dev default allowed only when `APP_ENV != "production"`)
- `JWT_EXPIRE_MINUTES`: int (default `10080`, i.e., 7 days)
- `SESSION_COOKIE_NAME`: `"grubgrid_session"`
- `COOKIE_DOMAIN`: `str | None = None` *(supports cross-subdomain cookies like `.grubgrid.example.com` when Cloudflare Pages is `app.*` and Tunnel is `api.*`)*
- `COOKIE_SECURE`: `bool` (default `False` in development/test, `True` in production)
- `COOKIE_SAMESITE`: `"lax"` | `"strict"` | `"none"` (default `"lax"`)
- `CORS_ORIGINS`: list of origins (default `["http://localhost:5173"]`, configurable via comma-separated env var or JSON list)
- `ALLOW_PUBLIC_REGISTRATION`: `bool = True` *(in production private mode, owner can set `False` after initial setup; first-ever user bootstrap and valid invite tokens STILL work even when `False`!)*
- `LLM_BASE_URL`: `str = "http://localhost:11434/v1"`
- `LLM_API_KEY`: `str = "not-set"`
- `LLM_MODEL`: `str = "qwen2.5:27b"`
- `LLM_FAST_MODEL`: `str | None = None`
- `LLM_VISION_MODEL`: `str | None = None`
- `SEARCH_PROVIDER`: `"stub"` | `"searxng"` (default `"stub"`)
- `SEARXNG_BASE_URL`: `str = "http://searxng:8080"`
- `STORAGE_LOCAL_PATH`: `str = "./data/storage"`

### 3.3 Database & Models (`app/core/database.py`, `app/households/models.py`)
- Async SQLAlchemy 2.0 engine (`create_async_engine`) + `async_sessionmaker`.
- Base mixins:
  - `TimestampMixin`: `created_at` (`DateTime(timezone=True)`, server default `now()`), `updated_at` (`DateTime(timezone=True)`, server default `now()`, `onupdate`).
  - `TenantMixin`: reusable mixin for all future Phase 1+ domain models providing indexed `household_id: Mapped[uuid.UUID]` FK to `households.id` with `ondelete="CASCADE"`.
- Phase 0 tables (created by `alembic/versions/0001_initial_auth_and_households.py`):
  1. **`users`**
     - `id: UUID` PK (default `uuid.uuid4`)
     - `email: String(255)` unique, indexed, normalized lowercase
     - `password_hash: String(255)` not null
     - `display_name: String(120)` not null
     - `is_active: Boolean` default `True`
     - `created_at`, `updated_at`
  2. **`households`**
     - `id: UUID` PK
     - `name: String(120)` not null
     - `zip_code: String(16)` nullable
     - `timezone: String(64)` default `"America/New_York"`
     - `default_dinners_per_week: Integer` default `5`
     - `default_new_meal_ratio: Float` default `0.35`
     - `allergies_confirmed_at: DateTime(timezone=True)` nullable
     - `allergies: JSONB` not null, server default `'[]'::jsonb`
     - `dislikes: JSONB` not null, server default `'[]'::jsonb`
     - `dietary_notes: Text` nullable
     - `settings_json: JSONB` not null, server default `'{}'::jsonb`
     - `created_at`, `updated_at`
  3. **`household_members`**
     - `id: UUID` PK
     - `household_id: UUID` FK → `households.id` (`ON DELETE CASCADE`), indexed
     - `user_id: UUID` FK → `users.id` (`ON DELETE CASCADE`), indexed
     - `role: String(32)` not null (`"owner"` | `"member"`)
     - `created_at`
     - Unique constraint: `uq_household_members_household_user (household_id, user_id)`
  4. **`household_invites`**
     - `id: UUID` PK
     - `household_id: UUID` FK → `households.id` (`ON DELETE CASCADE`), indexed
     - `invited_email: String(255)` nullable
     - `token_hash: String(64)` unique, indexed *(SHA-256 hex of opaque random token—never store plaintext invite tokens)*
     - `expires_at: DateTime(timezone=True)` not null
     - `accepted_at: DateTime(timezone=True)` nullable
     - `created_by_user_id: UUID` FK → `users.id` (`ON DELETE SET NULL`), nullable
     - `created_at`

### 3.4 Auth, Security & Multi-Tenant Dependency (`app/core/security.py`, `app/core/deps.py`)
- Password hashing using `argon2.PasswordHasher` (verify + transparent rehash if parameters change).
- JWT payload includes: `sub` (`str(user.id)`), `hid` (`str(household.id)`), `role`, `exp`, `iat`.
- Token extraction order in `get_current_context`:
  1. HttpOnly session cookie (`SESSION_COOKIE_NAME`)
  2. Fallback `Authorization: Bearer <token>` header (handy for Swagger/automated tests)
- `AuthContext` dataclass/Pydantic model returned by `get_current_context`:
  - `user_id: UUID`, `household_id: UUID`, `role: Literal["owner", "member"]`, `email: str`, `display_name: str`.
- Verify user still exists and is active AND membership in `household_id` still exists before returning `AuthContext`; otherwise raise `401 Unauthorized`.

### 3.5 API Endpoints (`app/main.py`, `app/households/router.py`)
All routes live under `/api/v1` and return clean typed Pydantic v2 models:

| Method | Path | Auth | Behavior |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Returns `{"status": "ok", "version": "0.1.0"}` |
| `GET` | `/api/v1/health/ready` | Public | Executes `SELECT 1` against Postgres; returns `200 {"status": "ready", "database": "ok"}` or `503` on failure |
| `POST` | `/api/v1/auth/register` | Public | Accepts `{email, password (min 8 chars), display_name, household_name?, invite_token?}`. **Rules:** (a) If `invite_token` is supplied, validate hash exists, unexpired, unaccepted, and (if `invited_email` was set) matches email → create user, attach to invited household as `"member"`, mark invite accepted. (b) Otherwise, allow only if `ALLOW_PUBLIC_REGISTRATION=True` OR `users` table is currently empty (first-user bootstrap) → create user + new household (default name `f"{display_name}'s Household"` if omitted) as `"owner"`. Otherwise return `403`. Sets HttpOnly session cookie and returns `AuthSessionResponse`. |
| `POST` | `/api/v1/auth/login` | Public | Accepts `{email, password}`. Constant-behavior invalid-credential error (`401`). Sets HttpOnly session cookie and returns `AuthSessionResponse`. |
| `POST` | `/api/v1/auth/logout` | Public | Clears HttpOnly session cookie, returns `204 No Content`. |
| `GET` | `/api/v1/auth/me` | Required | Returns `AuthSessionResponse` (`user`, `household`, `members` scoped strictly to `AuthContext.household_id`). |
| `POST` | `/api/v1/households/invites` | Owner only | Accepts `{invited_email?: str, expires_in_hours?: int = 168}`. Generates cryptographically random token (`secrets.token_urlsafe(32)`), stores SHA-256 hash scoped to `AuthContext.household_id`, returns `{invite_id, invite_token, expires_at, invited_email}` (plaintext token returned once on creation). |
| `GET` | `/api/v1/households/invites` | Required | Lists active (unaccepted, unexpired) invites for `AuthContext.household_id` ONLY (never returns `token_hash`). |
| `DELETE` | `/api/v1/households/invites/{invite_id}` | Owner only | Revokes/deletes an invite belonging strictly to `AuthContext.household_id` (`404` if not found in that household). |

### 3.6 Adapter Protocol Interfaces (`backend/app/adapters/`)
Define lightweight, well-typed `typing.Protocol` interfaces + deterministic offline `Stub*` implementations (plus `OpenAILLMAdapter` and `LocalStorageAdapter` basic implementations):
- **`LLMProvider`**: `async def complete_json(self, *, system_prompt: str, user_prompt: str, response_model: type[T], model: str | None = None) -> T` and `async def complete_text(...) -> str`. Include `OpenAILLMAdapter` (using `openai.AsyncOpenAI(base_url=..., api_key=...)`) and `StubLLMProvider` (returns canned/validated fixture responses for tests).
- **`SearchProvider`**: `async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]`. Include `StubSearchProvider`.
- **`FlyerProvider`**: `async def fetch_weekly_deals(self, *, zip_code: str, store_slugs: list[str]) -> list[RawStoreDeal]`. Include `StubFlyerProvider`.
- **`CartExportAdapter`**: `def export_items(self, *, store_name: str, items: list[ExportItem], search_url_template: str | None = None) -> CartExportResult`. Include `StubCartExportAdapter`.
- **`StorageProvider`**: `async def put_bytes(self, key: str, data: bytes, content_type: str) -> str`, `async def get_bytes(self, key: str) -> bytes`, `async def delete(self, key: str) -> None`. Include `LocalStorageAdapter` and `StubStorageProvider`.

### 3.7 OpenAPI Export Script (`backend/scripts/export_openapi.py`)
- Imports `app` from `app.main` and writes `json.dumps(app.openapi(), indent=2, sort_keys=True)` to a target path (default `../frontend/src/api/openapi.json`).
- Must succeed **without** a live PostgreSQL connection so it can run seamlessly in CI and frontend typegen.

---

## 4. Detailed Frontend Requirements (`frontend/`)

### 4.1 Stack & Scripts (`package.json`)
- React 19, TypeScript (strict mode), Vite, Tailwind CSS (v4 or v3 with class-based dark mode), React Router v7 (or v6), TanStack Query v5, `lucide-react` icons, `openapi-typescript` + `openapi-fetch`.
- Required `package.json` scripts (matching `AGENTS.md`):
  - `"dev"`: `vite`
  - `"gen:api-types"`: `openapi-typescript src/api/openapi.json -o src/api/schema.d.ts`
  - `"lint"`: `eslint .`
  - `"typecheck"`: `tsc --noEmit`
  - `"test"`: `vitest run`
  - `"build"`: `vite build`
- Configure `VITE_API_BASE_URL` env var (default `http://localhost:8000` in dev, `""` or `https://api.grubgrid.<domain>` in Cloudflare Pages).

### 4.2 Visual Design System (Clean, Crisp, Modern + Light / Dark Mode)
- Aesthetic: Clean, crisp, modern utility interface—high readability, subtle borders, refined spacing, calm neutral surfaces (e.g., zinc/slate neutrals) with a fresh, appetizing accent color (e.g., emerald/forest green) that works harmoniously in both light and dark modes.
- **Theme Switcher (`ThemeProvider` + `ThemeToggle`):**
  - Supports `"light"`, `"dark"`, and `"system"` modes.
  - Persists choice to `localStorage` under `grubgrid-theme`.
  - Include a tiny inline `<script>` in `index.html` to apply the `dark` class on `<html>` before React hydrates (prevents flash of light mode when dark mode is selected).
  - Accessible toggle button visible in the top header (and on Login/Register screens).
- **Responsive App Shell (`AppShell.tsx`):**
  - Desktop (`md+`): clean left sidebar or compact top navbar with navigation items: **Home / This Week**, **Meals**, **Shopping**, **Staples**, **Settings**, plus theme toggle and sign-out control.
  - Mobile (`<md`): clean top bar (brand + theme toggle) and fixed bottom navigation bar so thumb navigation works naturally on phones in the kitchen or grocery store.
- **PWA Basics:** `public/manifest.webmanifest` + crisp minimal `public/favicon.svg` + appropriate viewport/theme-color meta tags in `index.html`.

### 4.3 Working Phase 0 Pages
1. **Login Page (`/login`):** Clean centered card with email + password, clear inline validation/error banner, link to Register, theme toggle.
2. **Register Page (`/register`):**
   - Reads optional `?invite=<token>` from URL query string.
   - When `invite` is present, shows a clear banner (*"You've been invited to join a household"*) and hides the Household Name field.
   - When no `invite` is present, asks for Display Name, Household Name (optional), Email, and Password (min 8 chars).
3. **Dashboard / Home Page (`/` — protected):**
   - Displays **"Welcome to {household.name}"**, current user badge, live API health indicator (`/api/v1/health/ready`), and current **Household Members** list.
   - If current user role is `"owner"`, includes a clean **"Invite Household Member"** card: click Generate Invite Link (optional email filter) → displays copyable `/register?invite=<token>` link + active invites list with Revoke button.
4. **Placeholder Routes (`/meals`, `/shopping`, `/staples`, `/settings`):** Clean empty-state cards indicating *"Coming in Phase 1"* so navigation works with zero 404s or console warnings.

---

## 5. Infrastructure & Deployment Files (`infra/`)

1. **`infra/docker-compose.dev.yml`:**
   - `db`: `postgres:16-alpine` with healthcheck, named volume `grubgrid_dev_pgdata`, port `5432` exposed locally.
   - `api`: builds `../backend`, runs `alembic upgrade head` on start (or via entrypoint) then `uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload`.
   - `searxng`: `searxng/searxng:latest` under `profiles: ["search"]`, mounted `infra/searxng/settings.yml` with JSON format enabled.
2. **`infra/docker-compose.synology.yml`:**
   - Dedicated isolated stack (`name: grubgrid`) designed for **Synology DiskStation DS920+ Container Manager**:
     - `grubgrid-db`: `postgres:16-alpine`, **memory limit `512m`**, healthcheck, isolated named volume `grubgrid_pgdata` (zero shared host port required—communicates solely over internal Docker network!).
     - `grubgrid-api`: builds/runs `backend/Dockerfile`, `restart: unless-stopped`, memory limit `512m`, connects to `grubgrid-db`, passes env vars from `.env` (including `LLM_BASE_URL` pointing to LAN Qwen 27B server or cloud API, `COOKIE_DOMAIN`, `COOKIE_SECURE=true`, `ALLOW_PUBLIC_REGISTRATION`).
     - `grubgrid-searxng`: optional profile `["search"]`, memory limit `256m`, internal network only.
     - `cloudflared`: `cloudflare/cloudflared:latest`, `command: tunnel --no-autoupdate run`, uses `CLOUDFLARE_TUNNEL_TOKEN` env var, `restart: unless-stopped` (routes `api.grubgrid.<domain>` → `http://grubgrid-api:8000`).
3. **`infra/searxng/settings.yml`:** Minimal valid SearXNG config enabling `formats: [html, json]` and setting `use_default_settings: true` + env-injected secret key placeholder.
4. **`infra/README.md`:** Concise, step-by-step runbook covering:
   - Local development startup
   - Synology DS920+ Container Manager deployment (emphasizing Postgres isolation from other workloads)
   - Cloudflare Pages static frontend deploy (`frontend/` build dir `dist`, `VITE_API_BASE_URL`)
   - Cloudflare Tunnel setup (`api.grubgrid.<domain>`) and cookie domain alignment.
5. **`.env.example`:** Complete documented template with safe dummy values (zero real secrets).

---

## 6. CI Pipeline (`.github/workflows/ci.yml`)

Runs on `push` to `main` and all `pull_request` events targeting `main`:
1. **`backend` job:**
   - Service container: `postgres:16-alpine` with healthcheck.
   - Python 3.12 setup + install `backend[dev]`.
   - Run:
     - `ruff check .`
     - `ruff format --check .`
     - `mypy app`
     - `alembic upgrade head && alembic downgrade base && alembic upgrade head`
     - `pytest -q`
     - OpenAPI drift check: run `python scripts/export_openapi.py --output /tmp/openapi.json` and `diff -u /tmp/openapi.json ../frontend/src/api/openapi.json` (fails CI if backend schemas changed without regenerating frontend OpenAPI/types!).
2. **`frontend` job:**
   - Node 22 setup + `npm ci`.
   - Run:
     - `npm run lint`
     - `npm run typecheck`
     - `npm run test`
     - `npm run build`

---

## 7. Acceptance Criteria

Phase 0 is complete when ALL of the following are true and verified:

1. **Migrations & Schema:** `alembic upgrade head`, `alembic downgrade base`, and re-`upgrade head` succeed cleanly against PostgreSQL 16; `users`, `households`, `household_members`, and `household_invites` exist with all constraints and indexes.
2. **Auth & Household Isolation:**
   - First-user registration succeeds even when `ALLOW_PUBLIC_REGISTRATION=false`.
   - Subsequent uninvited registration fails with `403` when `ALLOW_PUBLIC_REGISTRATION=false`.
   - Owner can generate an invite token; a second adult registers with that token and joins the **same** household as `"member"`.
   - Two distinct households cannot read or revoke each other's invites (verified by automated `pytest` tenant-isolation test).
   - Login sets an HttpOnly cookie; `/api/v1/auth/me` authenticates via cookie and via Bearer token; logout clears the cookie.
3. **Adapters Ready & Offline:** All 5 adapter protocols (`LLMProvider`, `SearchProvider`, `FlyerProvider`, `CartExportAdapter`, `StorageProvider`) have clean interfaces and offline `Stub*` implementations covered by unit tests (zero live network calls).
4. **Frontend UX & Contract Sync:**
   - `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` match backend `app.openapi()` with zero drift.
   - Light / Dark / System theme toggle switches theme cleanly and persists across reloads (verified by `vitest`).
   - Login, Register (standard + `?invite=` flow), Dashboard (showing household, members, health badge, and owner invite generator), and responsive mobile/desktop navigation work cleanly with zero console or TypeScript errors.
5. **Docker & Docs:** `infra/docker-compose.dev.yml`, `infra/docker-compose.synology.yml`, `infra/README.md`, and `.env.example` validate cleanly (`docker compose -f ... config` passes if Docker is available) and enforce an isolated Postgres 16 container.
6. **All Quality Gates Green:** Every backend and frontend command in `AGENTS.md` passes with zero errors, and `AGENTS.md` is updated if any exact script command changed.
