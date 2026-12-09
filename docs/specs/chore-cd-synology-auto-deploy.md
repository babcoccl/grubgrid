# Spec: CHORE-CD — Automated Backend Image Publishing (GHCR) & Synology DS920+ Auto-Deploy

> **Spec ID:** `CHORE-CD`  
> **Status:** Ready for Devin.ai  
> **Target Branch:** `chore/cd-synology-auto-deploy`  
> **Recommended Devin Model:** Lite *(standard GitHub Actions Docker/GHCR workflow, Compose image wiring, portable Synology update script, and deployment runbook)*  
> **Prerequisites:** `PERF-1` merged (`main` at `e2df2ba`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0002-hosting-synology-cloudflare-to-aws.md`, `infra/docker-compose.synology.yml`, `infra/README.md`, `backend/Dockerfile`

---

## 1. Objective

Eliminate manual GitHub ZIP downloads, file copying, and SSH Docker rebuilds on the Synology DS920+ whenever PRs merge to `main`:
1. **Automated GHCR Publishing (`.github/workflows/publish-backend.yml`):** Automatically build `backend/Dockerfile` (`linux/amd64`) on GitHub's runners after `CI` passes on `main` (and via manual `workflow_dispatch`) and publish `ghcr.io/<owner>/suppergrid-api:main` + `:sha-<short>` to GitHub Container Registry.
2. **Pre-Built Image Support in [infra/docker-compose.synology.yml](../../infra/docker-compose.synology.yml):** Configure `suppergrid-api` to pull `${SUPPERGRID_API_IMAGE:-ghcr.io/babcoccl/suppergrid-api:main}` (retaining `build: ../backend` so explicit `--build` still works if ever needed) and add a Python-stdlib container `healthcheck` against `/api/v1/health/ready`.
3. **Zero-Socket-Container Synology Auto-Updater (`infra/synology-update.sh`):** Provide a clean, POSIX-safe shell script designed for Synology DSM's built-in **Control Panel → Task Scheduler** (every 5 minutes) that pulls ONLY `suppergrid-api`, restarts ONLY when the image digest actually changed, verifies health, and removes ONLY the superseded old `suppergrid-api` image ID (never touching any other Docker stacks or images on the shared NAS!).
4. **Clear 2-Minute Setup & Rollback Runbook (`infra/README.md`):** Document one-time Synology setup (covering both public and private GHCR packages via a read-only `read:packages` token), DSM Task Scheduler configuration, and 10-second rollback to any `:sha-<short>` tag.

### Explicit Non-Goals (Out of Scope for CHORE-CD)
- **Zero application Python/TypeScript logic changes and zero Alembic migrations.**
- Do **NOT** add a Watchtower container or mount `/var/run/docker.sock` inside any container.
- Do **NOT** store NAS SSH keys, LAN IPs, Cloudflare tokens, or personal credentials anywhere in the repository (`AGENTS.md`).
- Do **NOT** run broad `docker system prune` or `docker image prune` inside the update script (must remain 100% isolated from other stacks on the Synology NAS).

---

## 2. GitHub Actions Workflow (`.github/workflows/publish-backend.yml`)

Create `.github/workflows/publish-backend.yml`:
1. **Triggers:**
   - `workflow_run`:
     - `workflows: ["CI"]`
     - `types: [completed]`
     - `branches: [main]`
   - `workflow_dispatch`: allows manual image build/publish from GitHub UI or mobile app (including publishing the initial `:main` image immediately after merging this PR).
2. **Job Guard:**
   - Run job only when `github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'`.
   - When triggered via `workflow_run`, check out the exact verified commit (`ref: ${{ github.event.workflow_run.head_sha }}`); on `workflow_dispatch`, check out `github.sha`.
3. **Permissions & Concurrency:**
   - `permissions: { contents: read, packages: write }`
   - `concurrency: { group: publish-backend-main, cancel-in-progress: false }` *(so rapid sequential merges always finish publishing cleanly in order).*
4. **Build & Push Steps:**
   - Lowercase `github.repository_owner` into `IMAGE_NAME=ghcr.io/<owner>/suppergrid-api` and compute 7-char `SHORT_SHA`.
   - `docker/setup-buildx-action@v3`
   - `docker/login-action@v3` (`registry: ghcr.io`, `username: ${{ github.actor }}`, `password: ${{ secrets.GITHUB_TOKEN }}`)
   - `docker/build-push-action@v6`:
     - `context: ./backend`
     - `file: ./backend/Dockerfile`
     - `platforms: linux/amd64` *(Synology DS920+ architecture)*
     - `push: true`
     - `tags`:
       - `${{ env.IMAGE_NAME }}:main`
       - `${{ env.IMAGE_NAME }}:sha-${{ env.SHORT_SHA }}`
     - `labels`:
       - `org.opencontainers.image.source=https://github.com/${{ github.repository }}`
       - `org.opencontainers.image.title=suppergrid-api`
       - `org.opencontainers.image.revision=${{ env.TARGET_SHA }}`
     - `cache-from: type=gha`
     - `cache-to: type=gha,mode=max`
5. **Fast Smoke Validation in CI (`.github/workflows/ci.yml`):**
   - Add a lightweight step in `ci.yml` (or verify inside `backend` job) confirming `backend/Dockerfile` builds cleanly (`docker build -f backend/Dockerfile backend`)? Optional—only if fast (< 30s) or keep `ci.yml` lean and test `docker build` locally during verification; do NOT break existing CI checks!

---

## 3. Synology Compose & Auto-Update Script (`infra/`)

### 3.1 Update `infra/docker-compose.synology.yml`
1. On `suppergrid-api`:
   - Add `image: ${SUPPERGRID_API_IMAGE:-ghcr.io/babcoccl/suppergrid-api:main}` alongside `build: ../backend` (so `pull` + `up -d --no-deps` uses the pre-built GHCR image with zero NAS compilation, while manual `--build` still works if ever desired).
   - Add a clean `healthcheck` using Python stdlib (no `curl` required in `python:3.12-slim`):
     ```yaml
     healthcheck:
       test:
         [
           "CMD",
           "python",
           "-c",
           "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/ready', timeout=3)",
         ]
       interval: 30s
       timeout: 5s
       retries: 3
       start_period: 20s
     ```
2. Update header comments in `infra/docker-compose.synology.yml` to document the GHCR pull command alongside the local `--build` fallback.
3. Add optional commented `SUPPERGRID_API_IMAGE=ghcr.io/babcoccl/suppergrid-api:main` to `.env.example`.

### 3.2 Add `infra/synology-update.sh`
Create executable POSIX-compatible bash script `infra/synology-update.sh` (using LF line endings—verify no CRLF!):
- `set -eu`
- Explicitly prepend Synology Docker paths: `PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"`
- Resolve `REPO_DIR` from the script's parent directory (or accept `SUPPERGRID_DIR` env override).
- Prevent overlapping cron executions via atomic `mkdir` lock (`/tmp/suppergrid-update.lock` with `trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT`; exit `0` silently if already running, clearing stale locks older than 15 minutes if needed).
- Support optional `--dry-run` flag (checks/pulls image digest and prints whether an update is available without restarting containers).
- Execution flow:
  1. Inspect current running container's image ID for service `suppergrid-api` (`OLD_IMAGE_ID`, empty if not running).
  2. Run `docker compose --env-file .env -f infra/docker-compose.synology.yml pull -q suppergrid-api`.
  3. Inspect pulled target image ID for `${SUPPERGRID_API_IMAGE:-ghcr.io/babcoccl/suppergrid-api:main}` (`NEW_IMAGE_ID`).
  4. If `OLD_IMAGE_ID` equals `NEW_IMAGE_ID` (and container is running) → exit `0` silently (zero restarts, zero log spam!).
  5. If `--dry-run` → print `"Update available: ${OLD_IMAGE_ID:-none} -> ${NEW_IMAGE_ID}"` and exit `0`.
  6. Otherwise log timestamp + `"Updating suppergrid-api (${OLD_IMAGE_ID:-none} -> ${NEW_IMAGE_ID})"` and run:
     `docker compose --env-file .env -f infra/docker-compose.synology.yml up -d --no-deps suppergrid-api`
     *(Startup automatically runs `alembic upgrade head` via `backend/Dockerfile` before booting Uvicorn!)*
  7. Wait up to 30 seconds polling `docker inspect` health status until `healthy` (logging container tail on failure and exiting non-zero so DSM Task Scheduler alerts if configured!).
  8. **Safe cleanup ONLY:** If `OLD_IMAGE_ID` is non-empty and differs from `NEW_IMAGE_ID`, run `docker image rm "$OLD_IMAGE_ID" >/dev/null 2>&1 || true` so disk space stays tidy without EVER touching other NAS containers or images.

### 3.3 Update `infra/README.md`
Add a crisp **"Automated Synology DS920+ Deploys (GHCR + DSM Task Scheduler)"** section covering:
1. How CI → GHCR publishing works (automatic on `main` after CI passes; manual trigger via Actions → `Publish Backend Image` → `Run workflow`).
2. One-time Synology setup:
   - If the GitHub repository/package is **private**: create a fine-grained/classic read-only GitHub PAT with **`read:packages`** scope and run `echo "<TOKEN>" | sudo docker login ghcr.io -u <github-username> --password-stdin` once over SSH. *(If public, skip login.)*
   - Copy/sync `infra/docker-compose.synology.yml` and `infra/synology-update.sh` into `/volume1/docker/projects/suppergrid/infra/` and `chmod +x infra/synology-update.sh`.
   - Create a scheduled task in Synology **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**:
     - User: `root`
     - Schedule: Daily, repeat every **5 minutes**
     - Script: `/volume1/docker/projects/suppergrid/infra/synology-update.sh >> /volume1/docker/projects/suppergrid/deploy.log 2>&1`
3. Note on Compose/env changes: code and Alembic migrations deploy 100% automatically via the new image; you only ever need to update `docker-compose.synology.yml` or `.env` manually if a future PR adds a new required environment variable.
4. **10-Second Rollback:** Set `SUPPERGRID_API_IMAGE=ghcr.io/babcoccl/suppergrid-api:sha-<commit>` in `.env` and re-run `infra/synology-update.sh`.

---

## 4. Testing & Acceptance Criteria

1. **Workflow YAML Validation:** Validate `.github/workflows/publish-backend.yml` syntax cleanly (e.g., Python `yaml.safe_load`) and verify `workflow_run` matches the exact `name: CI` in `.github/workflows/ci.yml`.
2. **Compose & Dockerfile Validation:**
   - Verify `docker compose -f infra/docker-compose.synology.yml config` parses cleanly with dummy env vars (`POSTGRES_PASSWORD`, `JWT_SECRET_KEY`, `CORS_ORIGINS`, `CLOUDFLARE_TUNNEL_TOKEN`).
   - Verify `backend/Dockerfile` builds cleanly locally if Docker is available in the Devin sandbox.
3. **Shell Script Validation:**
   - Verify `sh -n infra/synology-update.sh` (or `bash -n`) passes with zero syntax errors, LF line endings only, and `chmod +x` executable bit committed in git.
   - Verify no broad `prune` commands exist in `infra/synology-update.sh`, and zero personal LAN IPs or secrets appear anywhere in the diff.
4. **Quality Gates (`AGENTS.md`):**
   - Run applicable backend/frontend/extension checks to confirm zero regressions.
