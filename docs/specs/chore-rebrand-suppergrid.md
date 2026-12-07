# Spec: Chore — Rebrand Codebase & Infrastructure from Grubgrid to SupperGrid (`suppergrid.com`)

> **Status:** Ready for Devin.ai  
> **Target Branch:** `chore/rebrand-suppergrid`  
> **Recommended Devin Model:** Lite  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0008-rebrand-to-suppergrid.md`

---

## 1. Objective

Cleanly refactor all application, backend, frontend, infrastructure, CI, and living documentation references from **Grubgrid** (`grubgrid`) to **SupperGrid** (`suppergrid` / `suppergrid.com`) prior to initial Synology DS920+ and Cloudflare production deployment—without breaking any features, migrations, contracts, or tests.

### Explicit Non-Goals & Preservation Rules
- **Do NOT alter historical records:** Leave `docs/adr/0001` through `docs/adr/0007` and completed specs `docs/specs/phase-0-foundation.md` through `docs/specs/phase-1e-shopping-list-feedback.md` untouched (they accurately preserve original design history under the Grubgrid codename).
- **Keep current GitHub repo slug accurate:** Retain `babcoccl/grubgrid` wherever it explicitly names the GitHub repository URL/slug (`AGENTS.md`, `docs/04-devin-execution-playbook.md`, `docs/README.md`, `infra/README.md` git clone URL) until the owner renames the repository on GitHub.
- **No behavioral or schema changes:** Do not change database table names, column names, API route paths (`/api/v1/...`), Alembic revision IDs, or application logic beyond the brand/identifier rename.

---

## 2. Exact Refactor Checklist

### 2.1 Backend (`backend/`)
1. `backend/pyproject.toml`:
   - `name = "suppergrid-backend"`
   - `description = "SupperGrid FastAPI backend"`
2. `backend/Dockerfile`:
   - Rename container OS user from `grubgrid` to `suppergrid` (`useradd --create-home suppergrid && mkdir -p /app/data && chown suppergrid /app/data`, `USER suppergrid`).
3. `backend/app/core/config.py`:
   - `app_name: str = "SupperGrid"`
   - `database_url: str = "postgresql+asyncpg://suppergrid:suppergrid@localhost:5432/suppergrid"`
   - `session_cookie_name: str = "suppergrid_session"`
4. `backend/app/core/security.py`:
   - `_DUMMY_HASH = _hasher.hash("suppergrid-dummy-password")`
5. `backend/app/adapters/recipes/http_fetcher.py`:
   - `USER_AGENT = "SupperGridRecipeFetcher/1.0"`
6. `backend/app/meals/enrichment.py`:
   - Update system prompt text from `"Grubgrid's"` to `"SupperGrid's"`.
7. `backend/app/planner/engine.py`:
   - Update system prompt text from `"Grubgrid's"` to `"SupperGrid's"`.
8. Re-export OpenAPI schema (`python scripts/export_openapi.py`) so `frontend/src/api/openapi.json` reflects `"title": "SupperGrid"`, then regenerate `frontend/src/api/schema.d.ts` via `npm run gen:api-types`.

### 2.2 Frontend (`frontend/`)
1. `frontend/package.json` & `frontend/package-lock.json`:
   - Update package name from `"grubgrid-frontend"` to `"suppergrid-frontend"` and keep `package-lock.json` cleanly synchronized (run `npm install --package-lock-only` or equivalent so `npm ci` passes cleanly).
2. `frontend/index.html`:
   - `<title>SupperGrid</title>`
   - `<meta name="description" content="SupperGrid: weekly family meal planning and shopping." />`
   - Inline no-flash theme script: `localStorage.getItem('suppergrid-theme')`
3. `frontend/public/manifest.webmanifest`:
   - `"name": "SupperGrid"`, `"short_name": "SupperGrid"`
4. `frontend/src/theme/ThemeProvider.tsx`:
   - `export const THEME_STORAGE_KEY = 'suppergrid-theme'`
5. `frontend/src/auth/AuthCard.tsx`:
   - Visible brand label: `SupperGrid`
6. `frontend/src/components/AppShell.tsx`:
   - Visible brand labels (desktop sidebar + mobile header): `SupperGrid`
7. Keep `frontend/public/favicon.svg` (the emerald 2×2 grid icon already matches SupperGrid!).
8. Verify/update any frontend tests (`theme.test.tsx`, `auth.test.tsx`, etc.) if any test asserts the old brand string or theme storage key.

### 2.3 Infrastructure, Env Template & CI (`infra/`, `.env.example`, `.github/workflows/ci.yml`)
1. `.github/workflows/ci.yml`:
   - Update Postgres service `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `pg_isready` health command, and `DATABASE_URL` from `grubgrid` to `suppergrid`.
2. `.env.example`:
   - Update comments and defaults to `SupperGrid` / `suppergrid`:
     - `APP_NAME=SupperGrid`
     - `DATABASE_URL=postgresql+asyncpg://suppergrid:suppergrid@localhost:5432/suppergrid`
     - `SESSION_COOKIE_NAME=suppergrid_session`
     - `LLM_TIMEOUT_SECONDS=120` *(gives local 27B models comfortable headroom)*
     - Concrete domain examples using `suppergrid.com`:
       - `COOKIE_DOMAIN=.suppergrid.com` (comment example)
       - `VITE_API_BASE_URL=https://api.suppergrid.com` (comment example)
3. `infra/docker-compose.dev.yml`:
   - `name: suppergrid-dev`
   - `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB`: `suppergrid`, `DATABASE_URL`, `pg_isready`, named volume `suppergrid_dev_pgdata`.
4. `infra/docker-compose.synology.yml`:
   - `name: suppergrid`
   - Services: `suppergrid-db`, `suppergrid-api`, `suppergrid-searxng`, `cloudflared`
   - Network: `suppergrid`; named volumes: `suppergrid_pgdata`, `suppergrid_storage`
   - `POSTGRES_USER`/`POSTGRES_DB`: `suppergrid`, `DATABASE_URL` pointing to `suppergrid-db`, `SEARXNG_BASE_URL: http://suppergrid-searxng:8080`, `LLM_TIMEOUT_SECONDS: ${LLM_TIMEOUT_SECONDS:-120}`.
5. `infra/searxng/settings.yml`:
   - Update header comment to `SupperGrid`.
6. `infra/README.md`:
   - Update all container, volume, backup, and Cloudflare instructions to **SupperGrid** (`suppergrid-db`, `suppergrid-api`, `suppergrid_pgdata`, `https://suppergrid.com`, `https://api.suppergrid.com`, `COOKIE_DOMAIN=.suppergrid.com`, `CORS_ORIGINS=https://suppergrid.com`), and document setting `NODE_VERSION=22` in Cloudflare Pages environment variables.

### 2.4 Living Documentation (`AGENTS.md`, `docs/`)
Update brand references from **Grubgrid** → **SupperGrid** (while keeping the actual GitHub repository identifier `babcoccl/grubgrid` accurate!) in:
- `AGENTS.md`
- `docs/README.md`
- `docs/01-product-vision-and-requirements.md`
- `docs/02-architecture-and-data-model.md`
- `docs/03-phased-roadmap.md`
- `docs/04-devin-execution-playbook.md`

---

## 3. Acceptance Criteria

1. Running `git grep -i "grubgrid" -- backend/ frontend/ infra/ .env.example .github/` returns **zero** matches (excluding only intentional GitHub clone URL `babcoccl/grubgrid` in `infra/README.md` if present).
2. Running `docker compose -f infra/docker-compose.dev.yml config` and validating `infra/docker-compose.synology.yml` succeed with zero service/volume/network name mismatches.
3. `frontend/src/api/openapi.json` (`"title": "SupperGrid"`) and `frontend/src/api/schema.d.ts` are cleanly regenerated and pass CI drift checks.
4. `frontend/index.html` and `frontend/src/theme/ThemeProvider.tsx` both use the exact same `'suppergrid-theme'` `localStorage` key (no light/dark flash mismatch!).
5. Every backend and frontend quality gate in `AGENTS.md` passes with zero errors:
   - Backend: `ruff check .`, `ruff format --check .`, `mypy app`, Alembic `upgrade head && downgrade base && upgrade head`, `pytest -q`, OpenAPI drift check.
   - Frontend: `npm ci`, `npm run gen:api-types`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
