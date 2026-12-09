#!/bin/sh
# SupperGrid Synology auto-updater. Designed for DSM Control Panel -> Task Scheduler
# (run as root every 5 minutes). Pulls ONLY the suppergrid-api image, restarts it
# ONLY when the image actually changed, verifies health, and removes ONLY the
# superseded suppergrid-api image. Never touches any other Docker stack or image.
set -eu

PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"
export PATH

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

# Resolve the repo root: parent directory of this script's infra/ directory,
# overridable via SUPPERGRID_DIR.
if [ -n "${SUPPERGRID_DIR:-}" ]; then
  REPO_DIR="$SUPPERGRID_DIR"
else
  SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
  REPO_DIR=$(dirname -- "$SCRIPT_DIR")
fi
cd "$REPO_DIR"

COMPOSE="docker compose --env-file .env -f infra/docker-compose.synology.yml"

# SUPPERGRID_API_IMAGE may be set in the environment or pinned in .env (rollback);
# compose reads .env via --env-file, so the script must read it too for the
# image comparison to target the same tag.
if [ -z "${SUPPERGRID_API_IMAGE:-}" ] && [ -f .env ]; then
  ENV_IMAGE=$(sed -n 's/^SUPPERGRID_API_IMAGE=//p' .env | tail -n 1 | tr -d '\r' | sed 's/^["'\'']//; s/["'\'']$//')
  if [ -n "$ENV_IMAGE" ]; then
    SUPPERGRID_API_IMAGE="$ENV_IMAGE"
  fi
fi
IMAGE="${SUPPERGRID_API_IMAGE:-ghcr.io/babcoccl/suppergrid-api:main}"

# Atomic mkdir lock prevents overlapping cron executions.
LOCK_DIR=/tmp/suppergrid-update.lock
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  # Clear stale locks older than 15 minutes, then retry once.
  if [ -d "$LOCK_DIR" ] && [ "$(find "$LOCK_DIR" -maxdepth 0 -mmin +15 2>/dev/null | wc -l)" -gt 0 ]; then
    rmdir "$LOCK_DIR" 2>/dev/null || true
    mkdir "$LOCK_DIR" 2>/dev/null || exit 0
  else
    exit 0
  fi
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT

# 1. Image ID of the currently running suppergrid-api container (empty if not running).
CONTAINER_ID=$($COMPOSE ps -q suppergrid-api 2>/dev/null || true)
if [ -n "$CONTAINER_ID" ]; then
  OLD_IMAGE_ID=$(docker inspect --format '{{.Image}}' "$CONTAINER_ID" 2>/dev/null || true)
else
  OLD_IMAGE_ID=""
fi

# 2. Pull the latest target image.
$COMPOSE pull -q suppergrid-api

# 3. Image ID of the freshly pulled target.
NEW_IMAGE_ID=$(docker image inspect --format '{{.Id}}' "$IMAGE" 2>/dev/null || true)
if [ -z "$NEW_IMAGE_ID" ]; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') ERROR: could not inspect image $IMAGE after pull" >&2
  exit 1
fi

# 4. Nothing to do if the running container already uses the pulled image.
if [ -n "$OLD_IMAGE_ID" ] && [ "$OLD_IMAGE_ID" = "$NEW_IMAGE_ID" ]; then
  exit 0
fi

# 5. Dry run: report and exit.
if [ "$DRY_RUN" -eq 1 ]; then
  echo "Update available: ${OLD_IMAGE_ID:-none} -> ${NEW_IMAGE_ID}"
  exit 0
fi

# 6. Recreate only the API service (alembic upgrade head runs on container start).
echo "$(date '+%Y-%m-%d %H:%M:%S') Updating suppergrid-api (${OLD_IMAGE_ID:-none} -> ${NEW_IMAGE_ID})"
$COMPOSE up -d --no-deps suppergrid-api

# 7. Wait for the healthcheck to report healthy. Docker runs the first probe
# `interval` (30s) after container start, so the window must exceed 30s plus
# the probe timeout; 75s covers one full probe cycle with margin.
CONTAINER_ID=$($COMPOSE ps -q suppergrid-api 2>/dev/null || true)
ELAPSED=0
STATUS="unknown"
while [ "$ELAPSED" -lt 75 ]; do
  STATUS=$(docker inspect --format '{{.State.Health.Status}}' "$CONTAINER_ID" 2>/dev/null || echo "unknown")
  if [ "$STATUS" = "healthy" ]; then
    break
  fi
  sleep 3
  ELAPSED=$((ELAPSED + 3))
done

if [ "$STATUS" != "healthy" ]; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') ERROR: suppergrid-api not healthy after 75s (status: $STATUS)" >&2
  docker logs --tail 50 "$CONTAINER_ID" >&2 2>/dev/null || true
  exit 1
fi

echo "$(date '+%Y-%m-%d %H:%M:%S') suppergrid-api healthy on $NEW_IMAGE_ID"

# 8. Remove ONLY the superseded suppergrid-api image. No broad prune, ever.
if [ -n "$OLD_IMAGE_ID" ] && [ "$OLD_IMAGE_ID" != "$NEW_IMAGE_ID" ]; then
  docker image rm "$OLD_IMAGE_ID" >/dev/null 2>&1 || true
fi

exit 0
