# SupperGrid — Phased Delivery Roadmap & Devin.ai Execution Strategy

> **Status:** Approved Baseline v1  
> **Last Updated:** 2026-12-06

---

## 1. Roadmap Overview

SupperGrid is structured into incremental, usable phases. Each phase produces a deployable product increment that improves daily family life without over-building speculative features early.

```mermaid
flowchart LR
    P0["Phase 0<br/>Foundation &<br/>Dev Harness"] --> P1["Phase 1<br/>Core MVP<br/>(Family Daily Driver)"]
    P1 --> P2["Phase 2<br/>Hannaford Helper &<br/>Allergy Safety"]
    P2 --> P3["Phase 3<br/>Household Profiles,<br/>Appliances & Schedules"]
    P3 --> P4["Phase 4<br/>Receipts, SKUs &<br/>Smart Boards"]
    P4 --> P5["Phase 5<br/>Clinical Picky-Eater<br/>Progression"]
    P5 --> P6["Phase 6<br/>Public Multi-Tenant<br/>SaaS on AWS"]
```

---

## 2. Detailed Phase Breakdown

### Phase 0: Repository Foundation, Guardrails & Local Dev Harness
*Goal: Establish the exact scaffolding, CI checks, and contracts so Devin Lite can ship clean PRs reliably.*
- Monorepo layout (`backend/`, `frontend/`, `infra/`, `docs/`).
- Docker Compose stack for local dev and Synology DS920+ deployment (isolated Postgres 16 container, FastAPI service, optional SearXNG container, `cloudflared` template).
- Alembic migration setup, SQLAlchemy base models, multi-tenant `household_id` scoping helpers.
- OpenAPI-to-TypeScript type generation script (`openapi-typescript`), `ruff` + `mypy` + `pytest` + `vitest` CI checks.
- Minimal Auth (`register` / `login` / `me` / household invite) + Cloudflare Pages deployment pipeline.
- **Exit Criteria:** Authenticated "hello household" works end-to-end across Cloudflare Pages → Cloudflare Tunnel → DS920+ FastAPI → Postgres, with green automated tests.

### Phase 1: Core MVP — Family Weekly Planning Daily Driver
*Goal: Deliver a genuinely lower-friction weekly planning + shopping experience for the founding family of 5.*
- **Increment 1A — Onboarding, Stores & Staples:**
  - Lightweight onboarding: set ZIP code, pick stores (Hannaford, Aldi, Trader Joe's, Costco, Target, Walmart), confirm allergies gate (quick *"No known allergies"* button), optional dislikes.
  - Pantry / school-lunch / breakfast staples manager (grouped by cadence & store, low-friction add/edit/toggle).
- **Increment 1B — Meal Corpus & Auto-Enrichment:**
  - Add meals via casual text (*"tacos: plain beef for kids, seasoned for adults, frozen spanish rice"*) OR recipe URL (`recipe-scrapers` + LLM fallback).
  - Background LLM enrichment (`LLMProvider` → local Qwen 27B or cloud OpenAI-compatible API) extracting canonical ingredients, prep/cook times, tags, and kid-fork hints.
  - Clean meal library with search, quick edit, and status controls.
- **Increment 1C — Weekly Flyer Ingestion:**
  - `FlyerProvider` interface + cached weekly ZIP-code circular adapter (Flipp) targeting Hannaford & Aldi.
  - Fallback **Manual/LLM Deal Importer** (paste weekly ad text/URL or upload flyer extract) so weekly deals never break if an upstream endpoint changes.
- **Increment 1D — Staged AI Weekly Planner:**
  - One-click **"Plan My Week"** (prefilled defaults: 5 weeknight dinners, mix of familiar favorites + 1–2 new/sale-inspired meals discovered via `SearchProvider`/SearXNG).
  - Per-night controls: 1-click reroll, pick specific meal from corpus, toggle *Leftovers / Eat Out / Skip*, edit kid variation or pre-prep note, and lock plan.
- **Increment 1E — Shopping List & Feedback Loop:**
  - Auto-generated shopping list merging locked meal ingredients + active recurring staples, normalized & grouped by store.
  - Fast **"Already Have It"** tap-off toggle, manual add, and **1-click Hannaford search deep-links** (`hannaford.com/search/product?keyword=...`) + mobile check-off mode for Aldi/TJ's/Costco.
  - 1-tap post-meal feedback (`Loved` / `OK` / `Skip Next Time` / `Never Again` + note) feeding directly back into future planning weights and cooldowns.
- **Exit Criteria:** Founding family successfully plans 2+ consecutive real weeks of dinners and Hannaford/Aldi/TJ's/Costco shopping lists faster than their old manual process.

### Phase 2: Curbside Automation & Allergy Safety Engine
*Goal: Eliminate the biggest remaining manual friction (keying items into Hannaford To Go) and harden food safety.*
- **Hannaford To Go User-in-the-Loop Browser Companion:** Lightweight Chrome/Edge extension that reads the locked Hannaford items from SupperGrid inside the user's already-authenticated Hannaford tab, steps through items with guided search/add, and saves the user's chosen product URL back to SupperGrid so repeat orders become nearly 1-click (no credential storage, no anti-bot fragility).
- **Deterministic Allergy & Ingredient Safety Engine:** FDA Top 9 allergen taxonomy + custom household allergens + hidden-ingredient rulebook (e.g., soy sauce → wheat/soy, pesto → tree nuts) running deterministically over all candidate meals before presentation, with explicit warning/unverified badges.
- **Taste Profile Insights:** Lightweight dashboard showing meal rotation frequency, top family hits, and sale savings leveraged.

### Phase 3: Household Profiles, Cooking Appliances & Time Schedules
*Goal: Deepen personalization for multi-person families and busy weeknight rhythms.*
- Individual household member profiles (adults & kids, per-person likes/dislikes, individual allergies, per-person meal ratings).
- Kitchen appliance inventory (range, oven, air fryer, Instant Pot, slow cooker, grill) guiding meal & recipe discovery.
- Day-of-week time budgets (e.g., 30 min active cook on soccer nights + morning/night-before pre-prep tasks and reminders).
- Optional standardized rotating breakfast & school-lunch planner.

### Phase 4: Receipt Scanning, SKU Catalog & Open Smart Planning Boards
*Goal: Automate pantry/grocery memory and put the weekly plan on the kitchen wall.*
- Vision-LLM receipt scanning (photo/PDF upload → extract purchased items, store, price, SKU/brand) and optional barcode scanning to map canonical staples to exact store products.
- Open smart-board interfaces: tokenized `.ics` iCal calendar feed, read-only JSON endpoint, and clean kiosk embed view compatible with **Home Assistant**, **MagicMirror²**, **Home Screens**, and **DAKboard**.
- Optional Instacart Developer Platform (IDP) 1-click cart link adapter for Aldi/Costco/Target/Walmart.

### Phase 5: Clinical Picky-Eater Progressive Reintroduction (Dedicated R&D Phase)
*Goal: Evidence-based support for gradually expanding children's accepted foods.*
- Research & domain modeling grounded in pediatric feeding therapy literature (e.g., food chaining, sensory profiles across texture/temperature/flavor/color, low-pressure exposure logs).
- Track each child's "safe foods", "bridge foods", and "stretch foods" and generate gentle, parent-friendly parallel meal micro-steps rather than stressful mealtime battles.

### Phase 6: Public Multi-Tenant SaaS Readiness (AWS)
*Goal: Open SupperGrid to external families cleanly, reliably, and sustainably.*
- Infrastructure-as-Code (Terraform/CDK) deployment to AWS (S3/CloudFront, ECS Fargate or App Runner, RDS PostgreSQL, S3 object storage).
- Self-serve signup, email verification, password reset, legal/allergy disclaimers, usage quotas/rate limiting, and optional subscription billing (Stripe).
- Commercial/compliant weekly flyer data sourcing strategy & multi-region store catalog.

---

## 3. Devin.ai Max Execution Strategy

SupperGrid will be built in small product increments by **Devin.ai Max**, defaulting to **Lite model mode** (with `caveman`, `caveman-compress`, `rtk`, and `ponytail` skills where helpful), escalating to higher-capability models only for high-ambiguity or cross-cutting tasks.

### Spec & PR Design Rules for Devin Lite Success
1. **Small Vertical Slices (1–3 days of scope / ~1 PR per increment):** Never hand Devin Lite an entire phase at once. Each development spec covers one crisp slice with explicit inputs, outputs, DB migration, API endpoints, UI views, and acceptance tests.
2. **Schema-First Contracts:** Every backend increment defines Pydantic models + SQLAlchemy models + Alembic migration + unit/integration tests first, then regenerates frontend TypeScript types via `openapi-typescript` so UI work has compiler-checked contracts.
3. **Deterministic Test Harnesses (No Live External Flakiness):** All LLM, SearXNG, and Flyer calls use injectable adapters with recorded JSON fixtures/stubs in `pytest` so Devin can run fast, 100% deterministic tests locally before opening a PR.
4. **Strict Automated Gates:** Every PR must pass `ruff check`, `mypy`, `pytest`, `tsc --noEmit`, and `vite build` cleanly.
5. **Model Escalation Guide:**
   - **Devin Lite (Default — ~80% of work):** CRUD endpoints, Alembic migrations, React UI components/pages, unit & integration tests, fixture-backed adapters, styling & responsive polish.
   - **Higher Model (Targeted — ~20% of work):** Initial Phase 0 repo/auth/CI scaffolding, staged AI meal-planner prompt engineering & JSON repair logic, Flipp/flyer parsing edge cases, Phase 2 browser extension & deterministic allergen engine.
