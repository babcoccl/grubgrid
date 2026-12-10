# AGENTS.md — SupperGrid Repository Instructions

> **Audience:** Devin.ai and any AI coding agent operating in `babcoccl/grubgrid`.  
> Keep this file concise and well under 16 KiB so critical rules are always auto-injected into context.

---

## 1. Non-Negotiable Git & PR Safety Rules
1. **Never commit or push directly to `main`.** Always branch off the latest `main` using `feat/<increment-slug>`, `fix/<slug>`, or `chore/<slug>`.
2. **Never merge a Pull Request into `main`.** Open a PR targeting `main` and stop for explicit human approval.
3. **Mandatory Self-Review Before Opening a PR:** Review your entire `git diff main...HEAD` line by line to check for:
   - Missing `household_id` tenant filters on any DB query
   - Hardcoded secrets, credentials, URLs, or personal data
   - Unscoped changes outside the assigned spec
   - Untested edge cases, dead code, or broken OpenAPI/TypeScript types
4. **Stay strictly within the assigned spec** in `docs/specs/`. Do not refactor unrelated modules or add unrequested features.

---

## 2. Architecture Invariants (Do Not Break)
- **Stack:** Python 3.12+ (`backend/`: FastAPI, Pydantic v2, async SQLAlchemy 2.0, Alembic, PostgreSQL 16) + React/TypeScript (`frontend/`: Vite static SPA, Tailwind CSS, TanStack Query).
- **Single Source of Truth for Contracts:** Backend Pydantic schemas define the API contract. Whenever backend API schemas change, regenerate frontend TypeScript types via `openapi-typescript` and verify `tsc --noEmit` passes.
- **Multi-Tenancy Always:** Every domain table (`meals`, `pantry_staples`, `store_deals`, `meal_plans`, `shopping_lists`, `meal_feedback`, `household_stores`, etc.) MUST include and filter by `household_id` derived from the authenticated user—never from an untrusted client body.
- **Adapter Boundaries:** Never call external LLMs, web search (SearXNG), weekly flyer sources, or storage directly inside route handlers or core domain services. Always code against the protocol interfaces in `backend/app/adapters/` (`LLMProvider`, `SearchProvider`, `FlyerProvider`, `CartExportAdapter`, `StorageProvider`).
- **Deterministic Tests:** Unit and integration tests MUST run offline using injected stub/fixture adapters. Never make live internet, Flipp, SearXNG, or LLM API calls inside `pytest`.
- **Operational Isolation:** Docker Compose runs a **dedicated PostgreSQL 16 container** for SupperGrid. Never assume a shared host Postgres instance.
- **Record Design Changes:** If an implementation reveals a necessary architectural change, document it in the PR description and flag whether a new ADR in `docs/adr/` is needed.

---

## 3. Repository Layout (Target Structure)
```text
AGENTS.md                 # Always-on agent guardrails (this file)
docs/                     # Approved architecture, roadmap, ADRs, Devin playbook & specs/
backend/                  # Python FastAPI modular monolith + Alembic + pytest
frontend/                 # React + TypeScript + Vite SPA + vitest
extension/                # Chromium MV3 companion extension (Chrome & Edge)
infra/                    # Docker Compose (local dev + Synology DS920+) & Cloudflare config
```

---

## 4. Required Quality Gates (Run Before Every PR)
All applicable checks must pass cleanly with zero errors before opening or updating a PR:

### Backend (`backend/`)
```bash
ruff check .
ruff format --check .
mypy app
pytest -q
```
- If models changed: verify `alembic upgrade head` and `alembic downgrade -1` (when reversible) succeed cleanly against PostgreSQL.

### Frontend (`frontend/`)
```bash
npm run gen:api-types   # Required whenever backend OpenAPI schemas change
npm run lint
npm run typecheck       # tsc --noEmit
npm run test            # vitest run
npm run build           # vite build
```
- Browser E2E (Playwright, offline stub adapters, isolated `suppergrid_e2e` database): `scripts/run_e2e.sh` from the repo root (wraps `npm run test:e2e`). Mark real app bugs `test.fixme('<Spec> Finding #N: ...')` and report them under `docs/qa/`.

### Extension (`extension/`)
```bash
npm run lint
npm run typecheck       # tsc --noEmit
npm run test            # vitest run
npm run build           # vite build into dist/
```
- Companion tokens (`sgc_...`) must stay in `chrome.storage.local` and privileged extension contexts only; never inject them into page scripts or retailer sites.
- Recipe extraction uses on-demand `chrome.scripting.executeScript` after user action—no persistent content scripts.

*(Exact script names are established in Phase 0; if any command differs after Phase 0 setup, update this section in the same PR.)*

---

## 5. Key Reference Docs
- Product Vision & Requirements: `docs/01-product-vision-and-requirements.md`
- System Architecture & Data Model: `docs/02-architecture-and-data-model.md`
- Phased Roadmap: `docs/03-phased-roadmap.md`
- Devin Execution Playbook & Prompt Template: `docs/04-devin-execution-playbook.md`
- Architecture Decision Records: `docs/adr/`
