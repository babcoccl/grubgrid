#!/usr/bin/env bash
# Local QA-1 runner: dedicated Postgres 16 e2e database + FastAPI (APP_ENV=test, stub
# adapters) + Vite preview + Playwright. Servers are started and stopped by Playwright's
# webServer config (frontend/playwright.config.ts). Extra args go to `playwright test`.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE="docker compose -f infra/docker-compose.dev.yml"
$COMPOSE up -d --wait db
# Fresh, isolated database on every run; the dev database is never touched.
$COMPOSE exec -T db psql -U suppergrid -d postgres -q \
  -c 'DROP DATABASE IF EXISTS suppergrid_e2e WITH (FORCE)' -c 'CREATE DATABASE suppergrid_e2e'

if [ -f backend/.venv/bin/activate ]; then . backend/.venv/bin/activate; fi
cd frontend
npx playwright install chromium
npm run test:e2e -- "$@"
