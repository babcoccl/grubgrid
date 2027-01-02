# SupperGrid — Phased Delivery Roadmap & Devin.ai Execution Strategy

> **Status:** Approved Baseline v2 (Updated Post-Hardening — ADR-0017)  
> **Last Updated:** 2026-12-10

---

## 1. Roadmap Overview

SupperGrid is structured into incremental, usable phases. Each phase produces a deployable product increment that improves daily family life without over-building speculative features early.

```mermaid
flowchart LR
    P0["Phase 0<br/>Foundation &<br/>Dev Harness"] --> P1["Phase 1<br/>Core MVP<br/>(Family Daily Driver)"]
    P1 --> P2["Phase 2<br/>Allergy Safety,<br/>Insights & Product Memory"]
    P2 --> P3["Phase 3<br/>Profiles, Appliances,<br/>Schedules & Instacart IDP"]
    P3 --> P4["Phase 4<br/>Daily Cards, Photos &<br/>QA Hardening Sprint"]
    P4 --> P5["Phase 5<br/>Nice-to-Have Integrations<br/>(Receipts, Menus, DAKboard)"]
    P5 --> P6["Phase 6<br/>Clinical Picky-Eater<br/>Progression"]
    P6 --> P7["Phase 7<br/>Public Multi-Tenant<br/>SaaS on AWS"]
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
  - Fast **"Already Have It"** tap-off toggle, manual add, and **1-click Hannaford search deep-links** (`hannaford.com/search?keyword=...`) + mobile check-off mode for Aldi/TJ's/Costco.
  - 1-tap post-meal feedback (`Loved` / `OK` / `Skip Next Time` / `Never Again` + note) feeding directly back into future planning weights and cooldowns.
- **Increment 1F & UX Refinement (`UX-1`–`UX-3`) — Completed & Merged:**
  - Flipp food photography, `<think>` tag stripping, `403` paste/title fallbacks, preferred food blogs, Warm Kitchen Editorial design system (`ADR-0010`), and "Plan First, Configure Later" onboarding & read-first recipe cards (`ADR-0009`).
- **Exit Criteria:** Founding family successfully plans 2+ consecutive real weeks of dinners and Hannaford/Aldi/TJ's/Costco shopping lists faster than their old manual process. *(Completed)*

### Phase 2: Allergy Safety, Taste Insights, Companion & Backend Polish
*Goal: Harden food-allergy safety, surface household meal/deal insights, and solidify backend recipe discovery & recurring product memory.*
- **Increment 2A (`PHASE-2A` — Completed):** Optional Chrome/Edge MV3 Companion Extension & revocable `sgc_` companion tokens (`ADR-0011`; kept in maintenance-only/optional posture per `ADR-0012`—no brittle retailer DOM cart automation).
- **Increment 2B (`PHASE-2B` — Completed):** Deterministic FDA Top 9 + hidden-ingredient Allergen Safety Engine, allergen-scoped negations, planner hard-blocking, and zero-clutter `SafetyBadge` UI.
- **Increment 2C (`PHASE-2C` — Completed):** Taste Profile & Weekly Deal Insights (`/insights`) showing top family hits, overdue favorites (1-click Add to This Week), deal utilization, and protein/cuisine mix.
- **Increment 2D (`PHASE-2D` — Immediate Backend Polish):** Resilient backend-first autonomous recipe discovery (walk past `403` search hits + 7-day `recipe_domain_cooldowns` cache) and first-class web-app **Household Product Memory** (`household_product_links`) so recurring items (e.g., weekly peanut butter, baby potatoes) remember exact product URLs & labels across all future lists for gated retailers like Hannaford To Go (`ADR-0012`).

### Phase 3: Household Profiles, Appliances, Schedules & Selective Retailer Carts
*Goal: Deepen personalization for multi-person families, busy weeknight rhythms, and selectively enable low-friction official retailer cart APIs (`ADR-0012`). Followed by a dedicated post-Phase-3 UX Review.*
- **Increment 3A (`PHASE-3A`) — Household Member Profiles & Per-Person Allergy Alerts:** Non-login `household_people` (adults & kids) with individual dislikes/favorites, individual allergies surfacing **bold named per-person alert badges** (without over-blocking the whole household by default, plus optional `block_household_plan` override; `ADR-0013`), and optional per-person meal feedback tags.
- **Increment 3B (`PHASE-3B`) — Kitchen Appliances & Day-of-Week Time/Pre-Prep Schedules:** Household appliance inventory (range, oven, air fryer, Instant Pot, slow cooker, grill) and per-day cook-time budgets (e.g., 30 min max on busy weeknights + unified morning/night-before pre-prep task strip) steering meal planning and discovery.
- **Increment 3C (`PHASE-3C`) — Lightweight Rotating Breakfast & School-Lunch Planner:** Low-friction weekly breakfast & per-person school-lunch templates (e.g., *"Breakfast cereal — Frosted Flakes"*, kid lunchboxes) built primarily to populate the weekly shopping list with per-person indicators—without cluttering dinner cards.
- **Increment 3D (`PHASE-3D`) — Selective Digital Cart Integration (Instacart IDP) & Vendor Transparency:** Feature-flagged `InstacartIDPAdapter` (`POST /idp/v1/products/products_link` with `line_item_measurements`, optional `retailer_key`, and URL caching) enabled selectively for supported retailers (**Aldi, Costco, Target, Walmart, Shaw's**), paired with clear UI badges showing which stores support **Digital Cart Integration** vs. **Manual List + Saved Links** (**Hannaford To Go, Trader Joe's, Market Basket**).

### Phase 4: Daily Breakfast/Lunch Cards, Meal Photography & Core QA Hardening
*Goal: Complete the full-day family card experience, add copyright-safe meal photography, and systematically harden the core app (UI settings matrix + live GPU Outpost LLM generation) before layering on nice-to-have external integrations.*
- **Increment 4A (`PHASE-4A` — Completed):** Quiet 2-line daily Breakfast & per-kid School-Lunch card footer + Shopping List scaling.
- **Increment 4B (`PHASE-4B` & `PHASE-4B2` — Completed):** Cached meal photography via `StorageProvider` (`local` → S3 in Phase 7). `PHASE-4B2` (`ADR-0016`) removed Pixabay completely and switched to private cached preview thumbnails extracted from linked food-blog recipes (`source_url` + `reference_recipes`) with clickable source attribution, `ALLOW_RECIPE_IMAGE_IMPORT` config gate, atomic enrichment commits, and bulk legacy-photo cleanup/refresh.
- **Increment `UX4-A` (Completed):** Global 500 CORS safety + polling backoff/retry banner, unified inline `✎` editors for Breakfast & individualized kid-lunch shopping items, compact `+ Favorite` pill at top of card, and Feedback anchored at the bottommost section.
- **QA Audit & Hardening Sprint (`QA-1`, `QA-2`, `HARDEN-1`–`HARDEN-4`):**
  - `QA-1` & `QA-2` (Completed): Offline Playwright Settings-matrix E2E suite (31 scenarios) + GPU Outpost live `Qwen3.6-27B` stress harness & 36-step full-app smoke audit.
  - `HARDEN-1` (Completed): Hard-allergen slot enforcement, interactive-priority LLM coordinator + orphaned enrichment cancellation, native `json_schema` prompt trim, per-person allergy swap fallback & kid-note dedup, multi-week variety memory, `<30m` pre-prep suppression, shopping near-duplicate dedup polish, automatic blocked-URL title fallback, and dinner course filtering.
  - `HARDEN-2` (Completed): Direct new-user `/onboarding` entry, `blocked_allergen` picker filtering, `390px` mobile overflow fixes across all 7 routes, `aria-pressed` Settings chips, blocked-site notice UI, mobile touch targets, and unlocking all 31/31 Playwright E2E specs to green.
  - `HARDEN-3` (Completed): Moved internal planner auto-repair messages out of `generation_summary.warnings` to `logger.info`, added configurable `LLM_ENRICHMENT_CONCURRENCY` (with eager parallel task spawning), and added opt-in `LLM_DISABLE_THINKING`.
  - `HARDEN-4` (Completed): Stage 4 dropped-night web fallback & non-allergy warning copy fix, resilient SearXNG reference search & favorite auto-backfill on This Week + 1-click reference→photo chaining, and compact Thumbs Up / Thumbs Down weekly cards (removing per-person reaction rows from weekly cards).
- **Onboarding v2 & Household Profile Sprint (`ONBOARD-1`–`ONBOARD-5`, `ADR-0017`):**
  - `ONBOARD-1`–`ONBOARD-4` (Completed, Alembic `0020`–`0022`): Separate `always_on_hand` vs. `buy_regularly` staples (~64 pre-seeded items + pantry auto-check on shopping lists), ZIP-based Flipp local store discovery & real store logos (`ALLOW_THIRD_PARTY_STORE_LOGOS`), curated `preferred_cuisines` + Hybrid **`HouseholdProfile` JSON contract**, and reconfigured 5-step Onboarding Wizard + live animated First-Week Launch Screen.
  - `ONBOARD-5` (Completed): Live-test onboarding & generation UX polish (`Allergies and Likes` clear per-person section separation, growing `Recipe URLs` list, unmistakable attached tabbed container on Staples, removing the premature early-exit timer on the Launch Screen, and adopting the same animated step-by-step progress screen for `Plan My Week` / `Regenerate Week`).
- **Planner Variety, Health & UX Polish (`QA-3` → `PLANNER-2`, `HARDEN-5`–`HARDEN-6`):**
  - `QA-3` (Completed — GPU Outpost, Report-Only): Empirical 5-experiment variety, anti-repetition, sampling-parameter sweep (`Arm D`), multi-cuisine web-grounding, and strict `0%`/`50%`/`100%` ratio adherence benchmark (`backend/scripts/variety_bench_llm.py` + `docs/qa/qa-3-variety-and-randomness-report.md`).
  - `PLANNER-1` (Completed): Production variety engine upgrades from `QA-3` (`"American"` de-priming, `P1` anti-cliché rule, `Arm D` sampling + optional `LLM_MIN_P`, 4-query multi-cuisine Stage 2 retrieval, `1400`-token lineup budget), weighted fractional rounding + ratio-aware Stage 4 resolver, backend shopping-list `blocked_allergen` `409` guard, and `0–100%` New Meal Ratio slider in both Settings and This Week's `Customize this week` panel.
  - `UX5-A` (Completed): Warm plain-English copy sweep across the app, restoring reliable dish-specific Kid Fork notes on all generated/enriched non-favorite recipes, and unifying Breakfast & Lunches on This Week cards into a minimalist common-option chip picker with auto-remembered custom options (zero DB migrations).
  - `PLANNER-2` (Completed): Deterministic appetizer/snack/novelty-bite rejection (Schema.org `recipeCategory` + expanded non-dinner filter + `>= 4`-ingredient check), automatic vegetable/starch side pairing for standalone entrees during enrichment, and 3-level Health Focus (`Flexible` / `Balanced` / `Healthy & Whole-Food`) + optional Nutrition Focus chips in Settings and This Week's `Customize this week` (zero DB migrations).
  - `HARDEN-5` (Completed — GPU Outpost Verified): Removed ambiguous `"keep it as-is"` enrichment wording, made `components`/`ingredients` required in `MealEnrichmentResult` JSON Schema with non-empty cooking-step validation on main/from-scratch components, and prevented `MealDetailPage` from leaking raw `"AI-planned meal brief:"` strings under Kitchen Notes (with a 1-click `Write full recipe` button).
  - `HARDEN-6` (Completed): Deterministic within-week dish-similarity guard (preventing duplicate dishes like two pork taco recipes in the same week), consecutive-night protein/archetype de-clustering with weekday-request pinning from `Week notes`, removing the internal `"Candidate"` status pill from `MealDetailPage`, and clearing Step 2's meal list while Step 1 (`Picking this week's dinners`) runs in `WeekGenerationProgress`.
  - `QA-4` (Completed — Astra 6.3, Report-Only): Comprehensive mobile-first UX, input-ergonomics, touch-target, and general usability/flow audit across `375×667`, `390×844` (Light & Dark), and desktop (`docs/qa/qa-4-mobile-ux-audit-report.md` — 5 P1, 11 P2, 2 P3 findings + 6 strategic flow proposals).
- **Mobile Usability & Flow Sprint (`UX6-A`–`UX6-F` — Zero Migrations):**
  - `UX6-A` (Completed): Bounded `IntegerStepper` + schedule-preserving dinner-count reconciliation (`UX-F01`) and strict non-null numeric validation across `MealEditor`, `StaplesPage`, `ShoppingPage`, `RoutinesManager`, and Settings ZIP (`UX-F03`).
  - `UX6-B` (Completed): `16px` mobile editing typography (`UX-F05`), WCAG AA `>= 4.5:1` primary button contrast (`UX-F16`), cleaner mobile header moving `Theme` & confirmed `Sign out` into `Settings → Account & Appearance` (`UX-F07`, Strategic #2), destructive action confirmations (`People Delete`, existing-week `Regenerate Week`), Onboarding Step 3 URL grid containment (`UX-F04`), and full-width mobile ingredient names in `MealEditor` (`UX-F13`).
  - `UX6-C` (Completed): One-handed 2-row mobile shopping list (`>= 48px` full-row check-off, zero off-screen clipping, reachable floating `Undo` bar; `UX-F02`, `UX-F06`, Strategic #3), enlarged Deals targets, `[overflow-wrap:anywhere]` long-label wrapping (`UX-F14`), and in-flow failed recipe photo fallback (`UX-F15`).
  - `UX6-D` (Completed): Compact This Week mobile top bar, `Tonight` highlight + `Jump to Tonight` pill, auto-scrolled `WeekGenerationProgress`, separated `Reroll` / menu buttons, larger ratio slider + presets & child lunch tabs (`UX-F10`, `UX-F11`, Strategic #5), hands-busy tap-to-check ingredients & steps on `MealDetailPage` (`UX-F12`, Strategic #4), and returning-family Meals Library & Insights polish (`UX-F17`, `UX-F18`).
  - `UX6-E` (Completed): Sticky 6-section jump bar + per-section dirty tracking + `<BrowserRouter>`-safe unsaved-changes navigation guard on `/settings` (`UX-F08`, Strategic #1), plus sticky mobile Back/Continue footer and `sessionStorage` tab-session draft recovery on `/onboarding` (`UX-F09`, Strategic #6).
  - `UX6-F` (Completed): Env-driven evergreen warm-kitchen animated welcome easter egg overlay (`WELCOME_EASTER_EGG_*` in private `.env`, zero personal data in Git, one-time first-login reveal flowing smoothly into `/onboarding`).
- **Visual Craft & Motion Elevation (`QA-5` → `POLISH-1`–`POLISH-6`, Frontend-Only, Zero Migrations):**
  - `QA-5` (Completed — Astra 6.3, Report-Only): Live 216-frame mobile + desktop visual craft, editorial typography, surface depth, de-forming, and 14-interaction pure-CSS motion audit (`docs/qa/qa-5-visual-craft-and-motion-report.md`).
  - `POLISH-1` (Completed): Self-hosted **Source Serif 4 + DM Sans** editorial typography, layered warm surface elevation (flattening nested borders, unified sage Pre-Prep), pure-CSS motion/reduced-motion tokens, and directional warm shimmer skeletons.
  - `POLISH-2` (Completed): Deterministic protein-tinted **Illustrated Plate Fallback** inside reserved media frames across This Week / Meals / Detail, warm cream **Tonight** hero band, compact sage prep disclosure, editorial recipe masthead, staggered week reveal, and Reroll / Favorite / Thumbs micro-interactions.
  - `POLISH-3` (Completed): Shared SVG `TactileCheckmark` + GPU `scaleX` `ProgressTrack`, promoted Shopping trip totals & collapsible Add form, per-store progress bars + `"Store complete"` pulse, pinned two-track Cooking progress bar, and Deals quiet category wash + tactile `Add → ✓`.
  - `POLISH-4` (Completed): Accessible slide-up `MobileSheet` pilot for mobile Reroll & in-place Pick Saved Meal, reusable tactile 7-day `DayScheduleStrip` (in `Customize this week` and `Settings` Weekly Schedule), and smooth CSS Grid `0fr → 1fr` `SmoothDisclosure` accordions.
  - `POLISH-5` (Completed): `GlidingTabs` sliding indicators & mobile bottom-nav active lozenge + `120ms` route fade, warm cream Auth masthead & directional Onboarding step slides, Insights top-rated spotlight + `36px` SVG Kid-Fork progress ring + Deal Adoption bar, composed `EmptyStateCard` across all routes, and clean grouped Staples aisles.
  - `POLISH-6` (Completed — Claude Opus 5.6): Live art-director visual inspection across `375px`, `390px` (Light & Dark), and `1440px` (Light & Dark) + direct surgical polish PR tightening remaining typography, Light/Dark surface contrast, sticky-bar stacking, alignment, and micro-interaction seams.
  - `POLISH-7` (Completed): Unified modern sans typography (`DM Sans` everywhere, removing `Source Serif 4`) and tuned, visibly fluid motion pacing (`150`/`260`/`340ms`, `±36px` Onboarding step glides with scroll-to-top, smoother route fades, card reveals, accordions, icon pops, and mobile sheets).
  - `ONBOARD-6` (Completed): Conversational ~60–90s interview onboarding wizard (progressive disclosure across all 5 steps: assumed standard kitchen appliances, 1-tap `No known food allergies` gate without onboarding Likes/Dislikes clutter, two-tier Step 3 with descriptive Meal Style + multi-select Weeknight Priorities & guided Cuisine bias with collapsed recipe/blog imports, and 1-tap Pantry Basics/Weekly Regulars presets on Step 4; frontend-only, zero DB migrations).
  - `HARDEN-7` (Completed — GPU Outpost Verified): Visible `Trash2` skip-night button + Undo snackbar on planned dinner cards & 1-tap `+ Plan dinner` on skipped cards, deterministic embedded-quantity extractor (`"1 large Yellow onion"` + `"Yellow onions"` → merged 1 row with combined quantity) + compatible unit unification + honest unquantified fallbacks, and tightened enrichment prompt verified live on GPU Outpost.
  - `ONBOARD-7` (Completed): Curated 25-blog food directory (`GET /api/v1/households/recipe-sites` across 6 themes with 1-sentence descriptions, preserving all 6 prior blogs + 19 additions) surfaced via a shared `<RecipeSitePicker />` directly below Cuisines on Onboarding Step 3 (6 smart-matched cards + theme browser) and in Settings → `Favorite Food Blogs`.
  - `QA-6` (Completed — Astra 6.3, GPU Outpost, Report-Only): Multi-week 100%-new variety, food-blog seeding, and protein-swap flavor-profile clone audit (Run A 6-week blog-seeded `36 · F`, Run B 4-week empty-search `56 · F`; `backend/scripts/multiweek_variety_audit.py` + `docs/qa/qa-6-multiweek-variety-audit-report.md`), pinpointing 5 root causes for `PLANNER-3`.
  - `PLANNER-3` (Completed — Astra 6.3, GPU Outpost Verified): Extended multi-week avoid horizon to 6 prior weeks (45-entry cap) + Stage 2 pre-filtering, added shared 47-template cross-protein flavor-profile deduplication (`backend/app/planner/similarity.py`), guarded full weekday draft coverage + bounded replacement for empty-search collisions, and rotated all configured `preferred_recipe_sites` across `Q1`/`Q2` + rotated `search_query_themes`.
  - `ONBOARD-8` (Completed): Pruned non-existent discovered and previously hydrated stores from `selected` and visible chips when changing ZIP codes in `StoresStep.tsx` (plus `explicitCustomStores` draft key migration eliminating legacy `sessionStorage` stale chips).
  - `ONBOARD-9` (In Flight — Devin Lite): Converts Onboarding Step 2 (`AllergiesStep.tsx`) No/Yes buttons into consistent toggle selections with a persistent lower-right `Next: Dinner Tastes` footer button preserving the explicit allergy gate.
  - `ONBOARD-10` (Ready — Claude Opus 5.6): Refactors Onboarding Step 3 (`FavoriteMealsStep.tsx`) into a 4-pane horizontal mini-wizard carousel (`1. Meal Style` auto-advancing cleanly on tap → `2. Weeknight Priorities` → `3. Cuisines` → `4. Smart-Matched Blogs & Recipes`) and adds global `401` stale-session recovery redirecting smoothly to `/login` with a friendly notice (frontend-only, zero DB migrations).

### Phase 5: Nice-to-Have External Integrations & Smart Boards *(Deferred Until Core Is Hardened — Specs Already Drafted)*
*Goal: Layer high-convenience passive inputs and wall displays onto the hardened core app.*
- **Receipt & Order-Confirmation Scanner (`PHASE-4C`, drafted):** Upload receipt photos/PDFs (Vision-LLM) or paste grocery order confirmations to enrich `household_product_links` & price history.
- **School Lunch Calendar & Newsletter Import (`PHASE-4D`, drafted):** Parse school newsletter PDFs/images into day-by-day cafeteria menus displayed inside the per-day `Lunches` footer.
- **DAKboard & Open Smart Planning Boards (`PHASE-4E`, drafted):** Revocable read-only `sgf_` feed tokens powering `.ics` iCal subscriptions, `?format=dakboard` JSON Fetch, and a frameless `/kiosk` Kitchen Wall view.

### Phase 6: Clinical Picky-Eater Progressive Reintroduction (Dedicated R&D Phase)
*Goal: Evidence-based support for gradually expanding children's accepted foods.*
- Research & domain modeling grounded in pediatric feeding therapy literature (e.g., food chaining, sensory profiles across texture/temperature/flavor/color, low-pressure exposure logs).
- Track each child's "safe foods", "bridge foods", and "stretch foods" and generate gentle, parent-friendly parallel meal micro-steps rather than stressful mealtime battles.

### Phase 7: Public Multi-Tenant SaaS Readiness (AWS)
*Goal: Open SupperGrid to external families cleanly, reliably, and sustainably.*
- Infrastructure-as-Code (Terraform/CDK) deployment to AWS (S3/CloudFront, ECS Fargate or App Runner, RDS PostgreSQL, S3 object storage).
- Self-serve signup, email verification, password reset, legal/allergy disclaimers, usage quotas/rate limiting, and optional subscription billing (Stripe).
- Commercial/compliant weekly flyer data sourcing strategy & multi-region store catalog.
- **Copyright-Safe SaaS Meal Imagery & Store Logos (`ADR-0016`, `ADR-0017`):** Set `ALLOW_RECIPE_IMAGE_IMPORT=false` (plugging an AI food-photography adapter behind `ImageProvider`) and `ALLOW_THIRD_PARTY_STORE_LOGOS=false` (switching to clean neutral monogram store badges) before opening public multi-tenant SaaS.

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
