# SupperGrid infrastructure runbook

All commands run from the repository root. They are the same in PowerShell and
Unix shells unless both are shown.

## 1. Local development

Requires Docker, Python 3.12+ and Node 20+.

```bash
cp .env.example .env            # PowerShell: Copy-Item .env.example .env
docker compose -f infra/docker-compose.dev.yml up -d --build
```

This starts a dedicated PostgreSQL 16 container (`localhost:5432`, named volume
`suppergrid_dev_pgdata`) and the API on <http://localhost:8000>. The API container
applies Alembic migrations on start. Add `--profile search` to also start SearXNG.

Frontend:

```bash
cd frontend
npm ci
npm run dev                     # http://localhost:5173
```

To run the API on the host instead (hot reload), start only the database:

```bash
docker compose -f infra/docker-compose.dev.yml up -d db
cd backend
python -m venv .venv
source .venv/bin/activate       # PowerShell: .venv\Scripts\Activate.ps1
pip install -e ".[dev]"
alembic upgrade head
uvicorn app.main:app --reload
```

Check: `curl http://localhost:8000/api/v1/health/ready` returns
`{"status":"ready","database":"ok"}`.

## 2. Synology DS920+ (Container Manager)

**Isolation:** the stack runs its own `suppergrid-db` PostgreSQL 16 container with
its own volume (`suppergrid_pgdata`) and its own Docker network. It publishes no
ports on the NAS and never connects to any other PostgreSQL instance on the
host. Do not point `DATABASE_URL` at a shared database.

1. Copy the repository to the NAS (for example `/volume1/docker/suppergrid`).
2. Create `.env` from `.env.example` and set at least:
   - `POSTGRES_PASSWORD` (URL-safe characters)
   - `JWT_SECRET_KEY` (`openssl rand -hex 32`)
   - `CORS_ORIGINS` (the frontend origin, e.g. `https://suppergrid.com`)
   - `COOKIE_DOMAIN` (see section 4)
   - `CLOUDFLARE_TUNNEL_TOKEN` (see section 4)
3. In Container Manager create a Project from
   `infra/docker-compose.synology.yml`, or over SSH:

   ```bash
   docker compose --env-file .env -f infra/docker-compose.synology.yml up -d --build
   ```

4. Register the first account (it becomes the household owner), then set
   `ALLOW_PUBLIC_REGISTRATION=false` and re-run the command to make the
   instance invite-only.

Add `--profile search` and set `SEARCH_PROVIDER=searxng` to run the optional
SearXNG container. Set `SEARXNG_SECRET` to a non-empty random value whenever the
`search` profile is enabled; the compose file intentionally keeps an inert empty
fallback because Docker Compose evaluates interpolation even for inactive profiles.

Backup: `docker compose -f infra/docker-compose.synology.yml exec suppergrid-db pg_dump -U suppergrid suppergrid > suppergrid.sql`

### Automated Synology DS920+ Deploys (GHCR + DSM Task Scheduler)

Every merge to `main` that passes CI automatically publishes a pre-built
`linux/amd64` backend image to GHCR — no more ZIP downloads or NAS compilation.
You can also trigger it manually via **Actions → Publish Backend Image → Run workflow**
(e.g. to publish the initial `:main` image right after the workflow first lands).

Tags published per build: `ghcr.io/babcoccl/suppergrid-api:main` and
`ghcr.io/babcoccl/suppergrid-api:sha-<short>` (7-char commit).

**One-time Synology setup:**

1. If the GitHub repository/package is **private**, create a read-only GitHub PAT
   with the `read:packages` scope and log in once over SSH:

   ```bash
   echo "<TOKEN>" | sudo docker login ghcr.io -u <github-username> --password-stdin
   ```

   If the package is public, skip this step.
2. Copy/sync `infra/docker-compose.synology.yml` and `infra/synology-update.sh` into
   `/volume1/docker/projects/suppergrid/infra/` and run
   `chmod +x infra/synology-update.sh`.
3. In Synology **Control Panel → Task Scheduler → Create → Scheduled Task →
   User-defined script**:
   - User: `root`
   - Schedule: Daily, repeat every **5 minutes**
   - Script:

     ```bash
     /volume1/docker/projects/suppergrid/infra/synology-update.sh >> /volume1/docker/projects/suppergrid/deploy.log 2>&1
     ```

The script pulls only `suppergrid-api`, restarts it only when the image digest
actually changed, verifies the container healthcheck, and removes only the
superseded `suppergrid-api` image — it never touches other Docker stacks or
images on the NAS, and never runs broad `docker prune` commands. Use
`--dry-run` to check for an update without restarting anything.

**Compose/env changes:** code and Alembic migrations deploy 100% automatically
via the new image (the container runs `alembic upgrade head` on start). You only
need to update `docker-compose.synology.yml` or `.env` on the NAS manually if a
future PR adds a new required environment variable.

**10-second rollback:** set `SUPPERGRID_API_IMAGE=ghcr.io/babcoccl/suppergrid-api:sha-<commit>`
in `.env` and re-run `infra/synology-update.sh`.

## 3. Cloudflare Pages (static frontend)

Create a Pages project connected to the repository:

| Setting | Value |
| --- | --- |
| Root directory | `frontend` |
| Build command | `npm ci && npm run build` |
| Build output directory | `dist` |
| Environment variables | `VITE_API_BASE_URL=https://api.suppergrid.com`, `NODE_VERSION=22` |

Attach the custom domain `suppergrid.com`. `VITE_API_BASE_URL` is read at
build time, so redeploy after changing it.

## 4. Cloudflare Tunnel and cookie domain

1. In Cloudflare Zero Trust create a tunnel and copy its token into
   `CLOUDFLARE_TUNNEL_TOKEN`.
2. Add a public hostname `api.suppergrid.com` with service
   `http://suppergrid-api:8000`.
3. Align cookies and CORS so the browser sends the session cookie from the
   frontend to the API:
   - `COOKIE_DOMAIN=.suppergrid.com` (parent domain shared by both hosts)
   - `CORS_ORIGINS=https://suppergrid.com` (exact frontend origin)
   - `COOKIE_SAMESITE=lax` (both hosts are the same site)
   - `COOKIE_SECURE` is forced to `true` by the Synology stack.

If the frontend stays on a `*.pages.dev` domain it is a different site from the
API: set `COOKIE_SAMESITE=none`, leave `COOKIE_DOMAIN` empty, and expect
browsers that block third-party cookies to refuse the session. A custom domain
under the same parent as the API is recommended.
