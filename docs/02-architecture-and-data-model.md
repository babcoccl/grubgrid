# SupperGrid — System Architecture & Core Data Model

> **Status:** Approved Baseline v1  
> **Last Updated:** 2026-12-06

---

## 1. Architectural Principles

1. **Modular Monolith First:** Clean vertical domain modules inside one Python backend service keep operational overhead near zero and maximize accuracy for Devin.ai Lite coding sessions.
2. **Typed Contract Boundary:** FastAPI + Pydantic v2 defines the single source of truth for API schemas; `openapi-typescript` generates frontend TypeScript types automatically so frontend/backend drift is caught at build time.
3. **Deterministic Code + Scoped LLM Calls:** Never ask a 27B–35B model to do web research, quantity math, allergy filtering, and JSON formatting in one mega-prompt. Use deterministic Python for filtering, unit aggregation, scheduling constraints, and safety rules; invoke the LLM for narrow, schema-validated creative and extraction tasks.
4. **Swappable External Adapters:** All volatile external dependencies—LLMs, web search, weekly flyers, and cart export—sit behind thin Python protocol interfaces.
5. **Cloud-Portable Self-Hosted MVP:** Everything running on the Synology DS920+ is packaged as standard stateless Docker containers + PostgreSQL, making a future move to AWS a configuration/infrastructure migration rather than an application rewrite.

---

## 2. High-Level System Topology

```mermaid
flowchart LR
    subgraph Client["User Devices (Desktop & Mobile PWA)"]
        UI["React + TypeScript SPA"]
    end

    subgraph Edge["Cloudflare Free Tier"]
        Pages["Cloudflare Pages (Static Assets)"]
        Tunnel["Cloudflare Tunnel (HTTPS Ingress)"]
    end

    subgraph Synology["Synology DS920+ (Docker Compose Stack)"]
        API["SupperGrid FastAPI Backend (Modular Monolith)"]
        DB[("PostgreSQL (Dedicated SupperGrid Container)")]
        SearX["SearXNG (Local Web Search)"]
    end

    subgraph AI["LLM Endpoint (OpenAI-Compatible)"]
        LocalLLM["Home LLM Server (Qwen 27B)"]
        CloudLLM["Optional Cloud API (Fallback / SaaS)"]
    end

    subgraph Ext["External Sources"]
        Flyers["Weekly Flyer Sources (Flipp / Uploaded PDF)"]
        Web["Recipe Web Pages"]
    end

    UI -->|"Static Load"| Pages
    UI -->|"HTTPS JSON API"| Tunnel
    Tunnel --> API
    API --> DB
    API --> SearX
    API -->|"Primary or Configurable"| LocalLLM
    API -.->|"Env Swap"| CloudLLM
    API --> Flyers
    API --> Web
```

### Operational Isolation Note (Synology DS920+)
Because the DS920+ already hosts a PostgreSQL instance supporting an automated low-frequency trading application, SupperGrid will run in its **own isolated Docker Compose stack** with a **dedicated PostgreSQL 16 container** (capped at modest memory/CPU limits, e.g., 256–512 MB RAM) and its own named volume/backup schedule. SupperGrid restarts, migrations, or heavy queries will never touch the trading database.

### Future AWS Multi-Tenant Migration Path (Zero App Rewrite)

| Layer | MVP (Home / Free Tier) | Future Public SaaS (AWS) |
|---|---|---|
| **Frontend Hosting** | Cloudflare Pages (Free) | AWS S3 + CloudFront (or stay on Cloudflare Pages) |
| **Ingress / TLS** | Cloudflare Tunnel (`cloudflared`) | AWS ALB / CloudFront + ACM |
| **Backend API** | Docker container on Synology DS920+ | AWS ECS Fargate or AWS App Runner |
| **Background Jobs** | In-process APScheduler / lightweight DB job table | Same worker container / SQS + ECS task |
| **Database** | Dedicated Postgres 16 container on DS920+ | Amazon RDS for PostgreSQL (or Aurora Serverless v2) |
| **LLM** | Local Qwen 27B (OpenAI-compatible) or cloud API | Cost-efficient cloud OpenAI-compatible API (tiered routing) |
| **Web Search** | Self-hosted SearXNG container | Brave Search API / Tavily (via `SearchProvider` swap) |
| **Object Storage** (Phase 4 receipts/flyers) | Local Docker volume behind `StorageProvider` | Amazon S3 |

---

## 3. Technology Stack

### Backend (`backend/`)
- **Language & Runtime:** Python 3.12+
- **Web Framework:** FastAPI + Uvicorn
- **Validation & Contracts:** Pydantic v2 + `pydantic-settings`
- **Database & Migrations:** PostgreSQL 16 + SQLAlchemy 2.0 (async) + Alembic
- **HTTP & Scraping:** `httpx` + `recipe-scrapers` (covers 400+ recipe sites cleanly without LLM tokens) + BeautifulSoup/trafilatura fallback
- **LLM Client:** Official `openai` Python SDK (pointing at configurable `LLM_BASE_URL` for local Qwen 27B or any OpenAI-compatible API)
- **Testing & Quality:** `pytest`, `pytest-asyncio`, `ruff` (lint + format), `mypy` (strict typing)

### Frontend (`frontend/`)
- **Framework:** React 19 + TypeScript + Vite (static SPA build)
- **Styling & UI:** Tailwind CSS + lightweight accessible primitives (e.g., Radix/shadcn-style components) — clean, crisp, modern aesthetic with user-selectable **Light / Dark / System** theme mode, mobile-first layout, and PWA manifest enabled
- **Data Fetching & State:** TanStack Query + auto-generated TypeScript types from FastAPI OpenAPI (`openapi-typescript`)
- **Testing & Quality:** `vitest`, TypeScript `tsc --noEmit`, `eslint`

### Authentication & Multi-Tenancy
- Email + password authentication using `argon2` password hashing and short-lived JWT / secure HttpOnly session cookies.
- Every adult in a household gets their own `users` row linked via `household_members` to a shared `households` row.
- Every domain table carries `household_id` (enforced via repository query scoping / dependency injection) so multi-tenant SaaS isolation is structural from day one.

---

## 4. Modular Backend Architecture & Adapter Boundaries

```text
backend/app/
  core/           # Config, DB session, auth, security, logging
  households/     # Households, users, preferences, allergies, stores, appliances (Phase 3)
  meals/          # Meal corpus, URL/text ingestion, auto-enrichment, kid forks, feedback
  staples/        # Recurring pantry, breakfast & school-lunch staples
  deals/          # Weekly store deals, FlyerProvider adapters, weekly refresh cache
  planner/        # Staged AI + deterministic meal planning engine
  shopping/       # Shopping list synthesis, quantity merging, store grouping, export adapters
  feeds/          # Future-ready read-only endpoints (.ics iCal, JSON, kiosk embeds)
  adapters/
    llm/          # OpenAI-compatible LLMProvider (text + structured JSON + future vision slot)
    search/       # SearchProvider (SearXNGAdapter, BraveAdapter, StubAdapter for tests)
    flyers/       # FlyerProvider (FlippZipAdapter, ManualLLMFlyerAdapter)
    exports/      # CartExportAdapter (StoreSearchExportAdapter, Markdown/CSV, Phase 3D Instacart IDP)
    storage/      # StorageProvider (LocalVolumeAdapter -> S3Adapter later)
```

---

## 5. Core Relational Data Model (PostgreSQL)

Designed for **flexible non-recipe meals**, **parallel kid forks**, **low-friction staples**, **store-tagged items**, and **multi-tenant extensibility**.

```mermaid
erDiagram
    HOUSEHOLDS ||--o{ HOUSEHOLD_MEMBERS : has
    USERS ||--o{ HOUSEHOLD_MEMBERS : belongs_to
    HOUSEHOLDS ||--o{ HOUSEHOLD_STORES : shops_at
    HOUSEHOLDS ||--o{ MEALS : owns
    HOUSEHOLDS ||--o{ PANTRY_STAPLES : tracks
    HOUSEHOLDS ||--o{ MEAL_PLANS : creates
    HOUSEHOLDS ||--o{ STORE_DEALS : caches

    MEALS ||--o{ MEAL_COMPONENTS : composed_of
    MEALS ||--o{ MEAL_INGREDIENTS : requires
    MEALS ||--o{ MEAL_FEEDBACK : receives

    MEAL_PLANS ||--o{ MEAL_PLAN_SLOTS : contains
    MEAL_PLAN_SLOTS }o--o| MEALS : assigns
    MEAL_PLANS ||--o| SHOPPING_LISTS : generates
    SHOPPING_LISTS ||--o{ SHOPPING_LIST_ITEMS : includes
    HOUSEHOLD_STORES ||--o{ PANTRY_STAPLES : default_store
    HOUSEHOLD_STORES ||--o{ SHOPPING_LIST_ITEMS : assigned_to
    HOUSEHOLD_STORES ||--o{ STORE_DEALS : advertised_by
```

### Key Table Highlights

1. **`households`**
   - `id`, `name`, `zip_code` (e.g., Southern Maine ZIP for flyers), `timezone`
   - `default_dinners_per_week` (default `5`), `default_new_meal_ratio` (default `0.35`, e.g., ~2 of 5)
   - `allergies_confirmed_at` (nullable timestamp — required gate before planning), `allergies` (`jsonb` list, e.g., `[]` when none), `dislikes` (`jsonb` list, e.g., `["onions"]`), `dietary_notes` (`text`)
   - `settings_json` (`jsonb` — extensible bucket for Phase 3 appliances, prep-time schedules, etc., before promoting to normalized tables)

2. **`household_stores`**
   - `id`, `household_id`, `name` (e.g., `"Hannaford"`, `"Aldi"`, `"Trader Joe's"`, `"Costco"`), `chain_slug`, `is_primary_curbside` (`bool`), `supports_flyers` (`bool`), `search_url_template` (e.g., `https://www.hannaford.com/search?keyword={query}`), `sort_order`

3. **`meals`** *(The heart of SupperGrid — supports both formal recipes and casual assemblies)*
   - `id`, `household_id`, `title`, `source_type` (`text_casual` | `recipe_url` | `ai_discovered` | `meal_helper`), `source_url` (nullable)
   - `raw_input` (`text` — preserves user's exact words, e.g., *"tacos: ground beef plain for kids, seasoned for adults, soft shells, frozen spanish rice, veggie"*)
   - `prep_minutes`, `cook_minutes`, `pre_prep_notes` (`text` — e.g., *"chop veggies in morning"* or *"load Instant Pot"*)
   - `kid_variation_notes` (`text` — explicit shared-ingredient parallel meal instructions)
   - `tags` (`jsonb` — proteins, cuisines, cooking_methods, effort_level)
   - `allergen_flags` (`jsonb` — populated during enrichment; verified deterministically in Phase 2)
   - `status` (`active` | `candidate` | `archived` | `blocked`)
   - `enrichment_status` (`pending` | `ready` | `failed`)
   - `last_planned_at`, `times_planned`, `avg_rating`

4. **`meal_components`** *(Optional breakdown of a composite meal: Main + Sides + Kid Fork)*
   - `id`, `meal_id`, `role` (`main` | `side` | `kid_fork` | `sauce_topping`), `name`, `prep_style` (`from_scratch` | `semi_prepared` | `store_bought`), `instructions` (`text`), `recipe_url` (nullable)

5. **`meal_ingredients`** *(Canonical ingredient rows for clean shopping list synthesis)*
   - `id`, `meal_id`, `canonical_name`, `display_name`, `quantity` (`numeric`, nullable), `unit` (nullable), `category` (`produce` | `meat` | `dairy` | `pantry` | `frozen` | `bakery` | `other`), `is_optional` (`bool`), `for_kid_variation` (`bool`), `default_store_id` (nullable FK)

6. **`pantry_staples`** *(Low-friction recurring items: school lunches, breakfasts, household basics)*
   - `id`, `household_id`, `canonical_name`, `display_name`, `default_quantity`, `default_unit`, `category`, `staple_group` (`school_lunch` | `breakfast` | `pantry_core` | `household`), `cadence` (`weekly` | `biweekly` | `as_needed`), `default_store_id`, `is_active`, `preferred_product_url` *(nullable — kept in sync with `household_product_links`)*

6b. **`household_product_links`** *(Household Product Memory — `ADR-0012`)*
   - `id`, `household_id`, `canonical_name`, `store_id` (nullable FK → `household_stores.id` for store-specific vs. household-default link), `product_url`, `product_label` (nullable human-friendly product name/size), `notes`
   - Automatically applied across future shopping lists for both meal ingredients and staples, lowering friction for gated retailers (like Hannaford To Go) without brittle store scrapers.

6c. **`recipe_domain_cooldowns`** *(Global operational scrape-health cache — zero tenant/PII data)*
   - `domain` (PK — bare lowercase hostname), `last_status_code`, `failure_count`, `blocked_until`, `updated_at`
   - Prevents autonomous Stage 2 planner discovery from repeatedly hitting WAF-blocked (`403`/`429`) domains; never blocks explicitly pasted user recipe URLs.

7. **`store_deals`** *(Cached weekly circular deals — refreshed once/week per ZIP/store)*
   - `id`, `household_id`, `store_id`, `week_start_date`, `valid_through`, `item_name`, `normalized_ingredient`, `sale_price_text` (e.g., `"$3.99/lb"`), `category`, `source_adapter` (`flipp` | `manual_llm`), `raw_payload` (`jsonb`)

8. **`meal_plans` & `meal_plan_slots`**
   - `meal_plans`: `id`, `household_id`, `week_start_date`, `status` (`draft` | `locked` | `completed`), `generation_summary` (`jsonb` — tracks which deals & preferences drove the plan)
   - `meal_plan_slots`: `id`, `meal_plan_id`, `day_of_week` (`0–6`), `meal_period` (`dinner` in MVP; extensible to `breakfast`/`lunch` in Phase 3), `slot_type` (`planned_meal` | `leftovers` | `eat_out` | `skip`), `meal_id` (nullable), `custom_kid_notes`, `custom_pre_prep_notes`, `reasoning_badge` (e.g., *"Family favorite"* or *"Hannaford ground beef on sale"*)

9. **`shopping_lists` & `shopping_list_items`**
   - `shopping_lists`: `id`, `household_id`, `meal_plan_id`, `status` (`draft` | `ready` | `completed`)
   - `shopping_list_items`: `id`, `shopping_list_id`, `store_id`, `canonical_name`, `display_name`, `quantity`, `unit`, `category`, `source_type` (`meal` | `staple` | `manual`), `source_meal_ids` (`jsonb`), `deal_badge` (nullable), `status` (`needed` | `have_at_home` | `in_cart` | `purchased`), `preferred_product_url` (nullable)

10. **`meal_feedback`**
    - `id`, `household_id`, `meal_id`, `meal_plan_slot_id` (nullable), `user_id`, `rating` (`loved` | `ok` | `skip_for_now` | `never_again`), `notes` (`text`), `created_at`
    - *Phase 3 extensibility:* Nullable `household_member_profile_id` column allows per-child/adult ratings later without schema breakage.

---

## 6. Staged AI Meal Planning Pipeline (Tuned for Qwen 27B)

To keep latency low, token cost minimal, and output accuracy high on 27B–35B models, weekly planning runs as a **4-stage pipeline** rather than one monolithic prompt:

```mermaid
flowchart TD
    S1["Stage 1: Deterministic Context Assembly (Python)<br/>Filter blocked meals, apply repeat cooldown, load ratings, dislikes, allergies, & active weekly store deals"]
    S2["Stage 2: Candidate Discovery (Python + SearXNG + LLM)<br/>Pick favorite slots from corpus; query SearXNG for 1–2 new/sale-aligned recipe ideas if needed"]
    S3["Stage 3: Structured Draft Synthesis (LLM -> Pydantic JSON)<br/>Compose 5-night draft with variety balance, kid-fork notes, pre-prep hints, & deal reasoning"]
    S4["Stage 4: Deterministic Post-Checks & Shopping Merge (Python)<br/>Validate schema, check dislikes/allergies, aggregate ingredients + recurring staples by store"]

    S1 --> S2 --> S3 --> S4
```

### Why This Works Especially Well
- **Meal Intake Auto-Enrichment:** When a user pastes a URL, `recipe-scrapers` extracts structured title/ingredients/times deterministically first (0 tokens if clean); Qwen 27B only fills gaps (canonical names, categories, suggested kid fork, casual-text parsing).
- **Single-Night Reroll:** Swapping Tuesday doesn't regenerate the whole week—just passes the other 4 locked meals + deals + history to a tiny focused prompt (~2–3 seconds!).
- **Strict JSON Validation + Retry:** Every LLM call enforces a Pydantic schema with 1 automatic repair retry on malformed output, plus deterministic fallbacks so the UI never crashes.

---

## 7. Open Smart-Board & Future Extension Surfaces

To avoid proprietary lock-in (e.g., Skylight's closed ecosystem) while making future integration effortless with **Home Assistant**, **MagicMirror²**, **Home Screens**, **DAKboard**, and **Google/Apple Calendar**, we reserve a clean read-only `feeds/` namespace authenticated by revocable household feed tokens:

- `GET /api/v1/feeds/{token}/meals.ics` — Standard iCalendar feed of this week's dinners (with kid variations & pre-prep notes in the event description).
- `GET /api/v1/feeds/{token}/week.json` — Clean JSON payload for Home Assistant REST sensors / MagicMirror modules.
- `/embed/week?token=...` *(Phase 4)* — Distraction-free kiosk view for wall tablets or DAKboard custom URL blocks.
