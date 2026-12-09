# SupperGrid — Project Documentation Index

> **Current Project Stage:** `PHASE-4A` Merged (`9ed1668`); `PHASE-4B` In Progress; `UX4-A` & Core Hardening QA (`QA-1`–`QA-2`) Specs Ready (`4C`–`4E` Deferred to Phase 5)  
> **Repository:** `babcoccl/grubgrid`  
> **Last Updated:** 2026-12-09

This directory is the durable system of record for SupperGrid's product requirements, system architecture, phased roadmap, Devin.ai execution workflow, Architecture Decision Records (ADRs), and implementation specifications.

---

## Guardrails & Planning Documents

| Document | Purpose | Status |
|---|---|---|
| [AGENTS.md](../AGENTS.md) | Always-on repository guardrails, branch/PR safety rules, architecture invariants, and required quality gates for Devin.ai | Approved Baseline v1 |
| [01-product-vision-and-requirements.md](./01-product-vision-and-requirements.md) | Vision, target users, core/NFR/nice-to-have requirements, MVP weekly user journey | Approved Baseline v1 |
| [02-architecture-and-data-model.md](./02-architecture-and-data-model.md) | System topology (DS920+ / Cloudflare → AWS), stack, adapters, PostgreSQL data model, staged LLM pipeline, open smart-board interfaces | Approved Baseline v1 |
| [03-phased-roadmap.md](./03-phased-roadmap.md) | Phases 0–6 delivery plan, MVP vertical increments (1A–1E), and Devin.ai Max Lite/Pro execution strategy | Approved Baseline v1 |
| [04-devin-execution-playbook.md](./04-devin-execution-playbook.md) | Standardized Devin.ai prompt template (`babcoccl/grubgrid`), skill & model matrix, self-review checklist, and human PR approval gate | Approved Baseline v1 |
| [05-ux-refinement-design-brief.md](./05-ux-refinement-design-brief.md) | "Plan First, Configure Later" UX Refinement Sprint brief & consolidated live-testing feedback (#1–#12) | Completed (`UX-1` to `UX-3` Merged) |
| [06-ux-v2-feedback-log.md](./06-ux-v2-feedback-log.md) | Post-Phase-2C/3 live UX review feedback log (#1–#31) & verified bug root causes feeding `UX2-A`–`UX2-C` | Completed (`UX2-A` to `UX2-C` Merged) |

---

## Architecture Decision Records (ADRs)

| ADR | Decision | Status |
|---|---|---|
| [ADR-0001](./adr/0001-tech-stack-fastapi-react.md) | Python FastAPI backend + React TypeScript SPA + OpenAPI-generated TS client | Accepted |
| [ADR-0002](./adr/0002-hosting-synology-cloudflare-to-aws.md) | Synology DS920+ isolated Docker stack (dedicated Postgres 16 container) + Cloudflare Pages/Tunnel → AWS SaaS path | Accepted |
| [ADR-0003](./adr/0003-flexible-meal-and-kid-fork-model.md) | Composite casual/recipe meals, first-class kid forks, low-friction staples | Accepted |
| [ADR-0004](./adr/0004-grocery-flyers-and-curbside-handoff.md) | Weekly flyers (`FlyerProvider` w/ Flipp + LLM fallback) & phased Hannaford To Go handoff | Accepted |
| [ADR-0005](./adr/0005-multi-tenant-and-allergy-readiness.md) | `household_id` multi-tenancy from day one & phased allergy safety engine | Accepted |
| [ADR-0006](./adr/0006-staged-llm-pipeline-and-provider-abstraction.md) | Staged hybrid AI planner (Python + SearXNG + OpenAI-compatible Qwen 27B/cloud gateway) | Accepted |
| [ADR-0007](./adr/0007-devin-workflow-and-guardrails.md) | Devin.ai workflow: `AGENTS.md`, templated prompts, feature branches, mandatory self-review, human-gated PR merges | Accepted |
| [ADR-0008](./adr/0008-rebrand-to-suppergrid.md) | Rebrand application & infrastructure from Grubgrid to **SupperGrid** (`suppergrid.com`) prior to initial deployment | Accepted |
| [ADR-0009](./adr/0009-plan-first-ux-and-read-first-cards.md) | "Plan First, Configure Later" UX paradigm, read-first recipe cards & progressive disclosure | Accepted |
| [ADR-0010](./adr/0010-warm-kitchen-design-system-and-store-emblems.md) | Warm Kitchen Editorial design system (`stone` + `emerald` + `amber`), copyright-safe store emblems, canonical UI categories & kitchen/admin IA separation | Accepted |
| [ADR-0011](./adr/0011-companion-extension-and-safety-engine.md) | Chromium MV3 Companion Extension (`sgc_` revocable API tokens, Hannaford helper, JSON-LD recipe clipper) & Deterministic Allergen Safety Engine | Accepted |
| [ADR-0012](./adr/0012-selective-retailer-integrations-and-product-memory.md) | Selective low-friction retailer cart integrations (Instacart IDP), first-class web-app Household Product Memory (`household_product_links`), and backend-first recipe discovery resilience | Accepted |
| [ADR-0013](./adr/0013-phase-3-personalization-and-digital-cart-transparency.md) | Phase 3 Personalization: non-blocking bold per-person allergy alerts (`household_people`), lightweight breakfast/school-lunch routines (Phase 4 school lunch calendar hook), and vendor digital-cart transparency | Accepted |
| [ADR-0014](./adr/0014-fast-two-phase-meal-planning.md) | Fast Two-Phase Meal Planning (`SlimPlannedWeekDraft` + async background recipe enrichment), parallel time-boxed discovery with in-week caching, and `json_schema` LLM hardening | Accepted |
| [ADR-0015](./adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md) | Phase 4 Architecture: quiet 2-line daily Breakfast/Lunch card footer, Pixabay cached `ImageProvider`, Vision-LLM receipt & school lunch calendar imports, and DAKboard-optimized open smart boards (`sgf_` read-only tokens) | Accepted |

---

## Implementation Specs Roadmap (`docs/specs/`)

| Spec File | Scope | Status |
|---|---|---|
| [phase-0-foundation.md](./specs/phase-0-foundation.md) | Monorepo scaffold, Docker Compose (DS920+/dev), isolated Postgres, Auth, Alembic, CI, Light/Dark shell & OpenAPI codegen | Completed & Merged (`2ee49d5`) |
| [phase-1a-onboarding-stores-staples.md](./specs/phase-1a-onboarding-stores-staples.md) | Household onboarding, required allergy gate, 8 regional store presets + custom stores, low-friction staples & Quick-Pick starter pack | Completed & Merged (`2161123`) |
| [phase-1b-meal-corpus-enrichment.md](./specs/phase-1b-meal-corpus-enrichment.md) | Casual & URL meal intake, bulk seeding, composite components & kid forks, SSRF-safe `recipe-scrapers`, hardened `LLMProvider` & background auto-enrichment | Completed & Merged (`b6bf2bd`) |
| [phase-1c-weekly-flyers.md](./specs/phase-1c-weekly-flyers.md) | Cached `store_deals`, `FlippFlyerAdapter` (Southern Maine aliases), manual/LLM flyer text importer, deal starring & `/deals` UI | Completed & Merged (`8de1fff`) |
| [phase-1d-staged-ai-planner.md](./specs/phase-1d-staged-ai-planner.md) | 4-stage hybrid AI weekly meal planner, `SearXNGSearchAdapter`, 1-click night reroll, lock/unlock & "This Week" hero UI | Completed & Merged (`efe91e4`) |
| [phase-1e-shopping-list-feedback.md](./specs/phase-1e-shopping-list-feedback.md) | Merged store-grouped shopping list, unit aggregation, "Already Have It" toggle, Hannaford search deep-links, `CartExportAdapter` & 1-tap meal feedback | Completed & Merged (`7b31ae4`) |
| [chore-rebrand-suppergrid.md](./specs/chore-rebrand-suppergrid.md) | Full codebase, infra, CI & living-docs rebrand from Grubgrid to **SupperGrid** (`suppergrid.com`) | Completed & Merged (`ca6da81`) |
| [phase-1f-mvp-functional-polish.md](./specs/phase-1f-mvp-functional-polish.md) | Hannaford `/search?keyword=` fix, Flipp food photos, `<think>` stripping, "less is more" enrichment, `403` paste/title fallbacks, staples-only list & preferred food blogs | Completed & Merged (`503d68d`) |
| [ux-1-design-system-shell-and-onboarding.md](./specs/ux-1-design-system-shell-and-onboarding.md) | Warm Kitchen Editorial tokens, copyright-safe `StoreEmblem` & `CategoryBadge` primitives, wider `AppShell`, Members/Invites/API status moved to Settings & 5-step Onboarding landing on `/` | Completed & Merged (`990d322`) |
| [ux-2-this-week-and-recipe-cards.md](./specs/ux-2-this-week-and-recipe-cards.md) | Decluttered "This Week" dinner cards (split Reroll, `Edit Night` drawer, lock-gated feedback, staged shimmer loading), Read-First Recipe Card (`/meals/:mealId`) & 3-path Meals intake guidance | Completed & Merged (`8c3d5ac`) |
| [ux-3-staples-deals-and-shopping-polish.md](./specs/ux-3-staples-deals-and-shopping-polish.md) | `/staples` inline card-expand edit fix + Purpose/Store/Category grouping, `/deals` visual flyer photo gallery & `/shopping` emblems, aisle icons & mobile row polish | Completed & Merged (`b5a641f`) |
| [phase-2-devin-prompts.md](./specs/phase-2-devin-prompts.md) | Mobile-friendly sequential Devin kickoff prompt launcher for `PHASE-2A`, `PHASE-2B`, and `PHASE-2C` | Completed (`2A`–`2C` Merged) |
| [phase-2a-browser-companion-extension.md](./specs/phase-2a-browser-companion-extension.md) | `PHASE-2A`: Chrome/Edge MV3 Companion Extension (Hannaford To Go guided helper + 1-click JSON-LD Recipe Clipper) & revocable `sgc_` Companion API Tokens | Completed & Merged (PR #12) |
| [phase-2b-deterministic-allergy-safety.md](./specs/phase-2b-deterministic-allergy-safety.md) | `PHASE-2B`: Deterministic FDA Top 9 + hidden-ingredient Allergen Safety Engine, allergen-scoped negations, planner hard-blocking & `SafetyBadge` UI | Completed & Merged (`7f88b4f`) |
| [phase-2c-taste-profile-and-insights.md](./specs/phase-2c-taste-profile-and-insights.md) | `PHASE-2C`: Taste Profile & Weekly Deal Insights (`/insights`), top hits, overdue favorites (1-click Add to This Week) & store deal wins | Completed & Merged (`9086de9`) |
| [phase-2d-discovery-resilience-and-product-memory.md](./specs/phase-2d-discovery-resilience-and-product-memory.md) | `PHASE-2D`: Resilient backend-first autonomous recipe discovery (walk past `403` + 7-day domain cooldowns), Household Product Memory (`household_product_links` + `/shopping` & `/settings` UI), and Phase 2 audit cleanups | Completed & Merged (`a5119db`) |
| [phase-3-devin-prompts.md](./specs/phase-3-devin-prompts.md) | Mobile-friendly sequential Devin kickoff prompt launcher for `PHASE-3A`, `PHASE-3B`, `PHASE-3C`, and `PHASE-3D` (following `PHASE-2D`) | Completed (`3A`–`3D` Merged) |
| [phase-3a-household-people-and-allergen-alerts.md](./specs/phase-3a-household-people-and-allergen-alerts.md) | `PHASE-3A`: Non-login `household_people` (adults & kids), bold named per-person allergy alerts (non-blocking by default, opt-in hard-block), likes/dislikes & per-person meal feedback | Completed & Merged (`300387b`) |
| [phase-3b-appliances-and-weekly-schedule.md](./specs/phase-3b-appliances-and-weekly-schedule.md) | `PHASE-3B`: Kitchen appliance inventory (`households.appliances`), day-of-week time budgets & rhythm (`household_day_schedules`), schedule-aware planner & This Week Pre-Prep Reminders strip | Completed & Merged (`c18e85e`) |
| [phase-3c-rotating-breakfast-and-school-lunches.md](./specs/phase-3c-rotating-breakfast-and-school-lunches.md) | `PHASE-3C`: Lightweight rotating breakfast & per-person school-lunch templates (`routine_meal_templates`/`items`), automatic shopping list expansion & compact summary strip | Completed & Merged (`4921df7`) |
| [phase-3d-selective-instacart-idp-and-cart-badges.md](./specs/phase-3d-selective-instacart-idp-and-cart-badges.md) | `PHASE-3D`: Official `InstacartIDPAdapter` (`POST /idp/v1/products/products_link`, `line_item_measurements`, URL caching) selectively enabled for Aldi/Costco/Target/Walmart/Shaw's + explicit Digital Cart vs. Manual vendor badges | Completed & Merged (`71d1682`) |
| [ux2-devin-prompts.md](./specs/ux2-devin-prompts.md) | Mobile-friendly sequential Devin kickoff prompt launcher for Post-Phase-3 UX Sprint (`UX2-A`, `UX2-B`, `UX2-C`) | Completed (`UX2-A`–`UX2-C` Merged) |
| [ux2-a-this-week-reroll-fix-and-recipe-grounding.md](./specs/ux2-a-this-week-reroll-fix-and-recipe-grounding.md) | `UX2-A`: Fix Tuesday Reroll slot-wiping bug, novice-safe recipe steps + online grounding, remove Lock/Draft ceremony, This Week accordion & Deals checkbox, context-aware Back nav & sidebar ordering | Completed & Merged (`5f00790`, `e60738f`) |
| [ux2-b-meals-standardization-and-kid-fork-toggle.md](./specs/ux2-b-meals-standardization-and-kid-fork-toggle.md) | `UX2-B`: App-wide `Enable Kid Fork` toggle, standardized Meal cards (`recipe_summary`, no `"text casual"` pills), direct in-place Edit & unburied Delete, compact plain-text ingredients | Completed & Merged (`4b51ff6`) |
| [ux2-c-deals-shopping-and-staples-cleanup.md](./specs/ux2-c-deals-shopping-and-staples-cleanup.md) | `UX2-C`: Deals 1-click `+ Add to List` & category/store search, Shopping List calm & live filter, Staples simplification (no cadence/group/slider; `+ Add to List`) | Completed & Merged (`cb18045`) |
| [perf-1-fast-two-phase-meal-planner.md](./specs/perf-1-fast-two-phase-meal-planner.md) | `PERF-1`: Fast two-phase weekly planner (`SlimPlannedWeekDraft` + async `_enrich_meal_task`), parallel 8s-capped Stage 2 discovery + in-week cache, `json_schema` LLM hardening, and GPU Outpost benchmark CLI | Completed & Merged (`e2df2ba`) |
| [chore-cd-synology-auto-deploy.md](./specs/chore-cd-synology-auto-deploy.md) | `CHORE-CD`: Automated backend Docker image publishing to GHCR (`.github/workflows/publish-backend.yml`), pre-built image + healthcheck in `docker-compose.synology.yml`, and safe Synology DSM Task Scheduler updater (`infra/synology-update.sh`) | Completed & Merged (`ee66fd1`) |
| [ux3-a-this-week-variety-cards-and-citations.md](./specs/ux3-a-this-week-variety-cards-and-citations.md) | `UX3-A`: Strict ahead-of-time Pre-Prep, This Week shimmer/description-first cards + Kid Fork/Pre-Prep icon popovers, `Edit Night` folded into `Reroll ▾`, SearXNG Similar Recipes & Citations (`0016`), weighted variety on Regenerate Week & parallel 8s-capped Stage 2 scraping | Completed & Merged (`56b95ff`, `b06158b`) |
| [ux3-b-card-summaries-deal-overflow-and-save-favorite.md](./specs/ux3-b-card-summaries-deal-overflow-and-save-favorite.md) | `UX3-B`: True 1-sentence meal descriptions (never `"Preheat oven"`), deterministic Pre-Prep sanitizer, single-row Deal pill + `+N` overflow popover, and 1-click `Save to Favorites` for generated meals | Completed & Merged (`02a9c0a`) |
| [ux3-c-shopping-list-fuzzy-dedup.md](./specs/ux3-c-shopping-list-fuzzy-dedup.md) | `UX3-C`: Fuzzy shopping-list dedup (`grocery_merge_key`), accurate deal-vendor store routing (Shaw's/Market Basket deals stay under their vendor), and 1-click `→ Hannaford` / `Move all to Hannaford` controls (zero migrations) | Completed & Merged (`3dd38a0`) |
| [phase-4-devin-prompts.md](./specs/phase-4-devin-prompts.md) | Mobile-friendly sequential Devin kickoff prompt launcher (`4A`–`4B` active; `4C`–`4E` deferred to Phase 5) | `4A` Merged; `4B` In Progress |
| [phase-4a-daily-breakfast-and-school-lunch-cards.md](./specs/phase-4a-daily-breakfast-and-school-lunch-cards.md) | `PHASE-4A`: Quiet 2-line daily Breakfast (options or prepared meal) & per-kid School Lunch (`Pack` ↔ `School + snacks` ↔ `Off`) card footer + Shopping List scaling (`0017`) | Completed & Merged (`9ed1668`) |
| [phase-4b-pixabay-meal-photography.md](./specs/phase-4b-pixabay-meal-photography.md) | `PHASE-4B`: Commercial/SaaS-safe Pixabay `ImageProvider` cached once per meal in `StorageProvider`, plus custom photo upload (`0018`) | In Progress |
| [ux4-a-card-hierarchy-lunches-and-resilience.md](./specs/ux4-a-card-hierarchy-lunches-and-resilience.md) | `UX4-A`: Global 500 CORS safety + polling backoff, unified inline Breakfast & per-kid Lunch shopping item editors, top `+ Favorite` pill & Feedback anchored at card bottom (zero migrations) | Ready for Devin.ai |
| [qa-devin-prompts.md](./specs/qa-devin-prompts.md) | Mobile-friendly sequential Devin kickoff prompt launcher for Core Hardening QA Sprint (`QA-1` Playwright E2E + `QA-2` GPU Outpost Live LLM Audit) | Ready for Devin.ai |
| [qa-1-playwright-settings-matrix-e2e.md](./specs/qa-1-playwright-settings-matrix-e2e.md) | `QA-1` *(Report-Only)*: Permanent offline Playwright Settings-Matrix E2E suite wired into CI (`.github/workflows/ci.yml`) + structured UI findings report (`docs/qa/qa-1-ui-settings-matrix-report.md`) | Ready for Devin.ai |
| [qa-2-outpost-live-llm-and-full-app-audit.md](./specs/qa-2-outpost-live-llm-and-full-app-audit.md) | `QA-2` *(Report-Only, GPU Outpost)*: Multi-config live `llama.cpp` LLM stress harness + full-app local-DB smoke audit + sanitized hardening report (`docs/qa/qa-2-outpost-llm-and-smoke-report.md`) | Ready for Devin.ai |
| [phase-4c-receipt-and-order-scanner.md](./specs/phase-4c-receipt-and-order-scanner.md) | `PHASE-4C` *(Deferred to Phase 5)*: Vision-LLM (`complete_vision_json`) + PDF/text receipt & order confirmation scanner feeding Household Product Memory & price history (`0019`) | Deferred (Phase 5) |
| [phase-4d-school-lunch-calendar-import.md](./specs/phase-4d-school-lunch-calendar-import.md) | `PHASE-4D` *(Deferred to Phase 5)*: PDF/image school newsletter lunch calendar importer populating day-by-day `cafeteria_menus` right inside `4A`'s `Lunches` card footer (`0020`) | Deferred (Phase 5) |
| [phase-4e-dakboard-and-open-smart-boards.md](./specs/phase-4e-dakboard-and-open-smart-boards.md) | `PHASE-4E` *(Deferred to Phase 5)*: Revocable read-only `sgf_` feed tokens powering DAKboard-ready `.ics` iCal, `?format=dakboard` JSON & frameless `/kiosk` Kitchen Wall view (`0021`) | Deferred (Phase 5) |
