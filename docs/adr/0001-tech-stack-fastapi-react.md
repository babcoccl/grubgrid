# ADR-0001: Python FastAPI Backend + React TypeScript SPA

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Grubgrid will be built incrementally using Devin.ai Max (defaulting to Lite models with caveman/rtk/ponytail skills). It requires strong recipe/web scraping, LLM orchestration, future PDF/receipt parsing, a clean mobile-first web UI deployable as static files to Cloudflare Pages, and low maintenance overhead.

## Decision
Use a **modular monolith** split into two clean packages in one repository:
- **Backend (`backend/`):** Python 3.12+, FastAPI, Pydantic v2, SQLAlchemy 2.0 (async), Alembic, PostgreSQL 16, `httpx`, `recipe-scrapers`, official `openai` SDK.
- **Frontend (`frontend/`):** React + TypeScript + Vite (static SPA build) + Tailwind CSS + TanStack Query.
- **Contract Bridge:** Auto-generate frontend TypeScript types from FastAPI's OpenAPI specification via `openapi-typescript` so API contract mismatches fail at compile time.

## Alternatives Considered
- **All-TypeScript Monorepo (React + Fastify/Hono + Drizzle):** Stronger single-language ergonomics, but weaker recipe-parsing/scraping/OCR ecosystem and less aligned with the user's preference and experience with LLM coding agents excelling in Python.
- **Next.js SSR Monolith:** Poor fit for static Cloudflare Pages free-tier hosting paired with a self-hosted Synology Docker API.

## Consequences
- **Positive:** Leverages Python's best-in-class LLM and recipe-scraping libraries (`recipe-scrapers`); static frontend deploys cleanly to Cloudflare Pages (\$0) or AWS S3/CloudFront later; Pydantic + OpenAPI generation protects Devin Lite against frontend/backend schema drift.
- **Negative:** Two language toolchains (`pytest`/`ruff`/`mypy` and `vitest`/`tsc`/`eslint`) must be configured in CI during Phase 0.
