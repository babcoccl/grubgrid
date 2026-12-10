# Phase 4 — Sequential Devin.ai Launch Sheet (Mobile-Friendly)

> **Repository:** `babcoccl/grubgrid`  
> **Prerequisites:** Merge **`UX3-B`** and **`UX3-C`** to `main` first (`main` at Alembic `0016`).  
> **Execution Order:** Run **sequentially** so Alembic migrations stay strictly linear (`0016` → `0017` → `0018` → `0019` [`PHASE-4B2`] → `0020`–`0022` [`ONBOARD-1`–`3`] → `0023` → `0024` → `0025`) and each PR merges cleanly to `main` before launching the next session.

| Order | Spec ID | Spec File | Branch | Model Mode | Migration |
|---|---|---|---|---|---|
| **1** | `PHASE-4A` | `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md` | `feat/phase-4a-daily-breakfast-and-school-lunch-cards` | **Lite** | `0017_daily_breakfast_and_lunch_overrides.py` |
| **2** | `PHASE-4B` | `docs/specs/phase-4b-pixabay-meal-photography.md` | `feat/phase-4b-pixabay-meal-photography` | **Lite** | `0018_meal_image_cache_fields.py` |
| **2b** | `PHASE-4B2` | `docs/specs/phase-4b2-recipe-link-photos-and-attribution.md` *(prompt in `phase-4b2-devin-prompt.md`)* | `feat/phase-4b2-recipe-link-photos` | **Lite** | `0019_meal_image_attribution.py` |
| **3** | `PHASE-4C` | `docs/specs/phase-4c-receipt-and-order-scanner.md` *(deferred to Phase 5)* | `feat/phase-4c-receipt-and-order-scanner` | **Higher** | `0023_receipt_imports_and_price_history.py` |
| **4** | `PHASE-4D` | `docs/specs/phase-4d-school-lunch-calendar-import.md` *(deferred to Phase 5)* | `feat/phase-4d-school-lunch-calendar-import` | **Higher** | `0024_school_lunch_menus.py` |
| **5** | `PHASE-4E` | `docs/specs/phase-4e-dakboard-and-open-smart-boards.md` *(deferred to Phase 5)* | `feat/phase-4e-dakboard-and-open-smart-boards` | **Lite** | `0025_household_feed_tokens.py` |

---

## Prompt 1 — Launch `PHASE-4A` (Run After `UX3-C` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-4A
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-4A` defined in:
- Spec: `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `UX3-C` is merged!) and create a new feature branch named:
   `feat/phase-4a-daily-breakfast-and-school-lunch-cards`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md`. Do not implement Phase 4B–4E.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-4a-daily-breakfast-and-school-lunch-cards.md` is satisfied and tested.
- [ ] `meal_plan_day_breakfasts` and `meal_plan_day_lunches` strictly enforce `household_id` scoping and validate cross-tenant `meal_id` / `person_id`.
- [ ] Prepared breakfasts merge ingredients into `POST /api/v1/shopping-lists/generate`, and flipping kids between `pack` / `school_plus_snacks` / `off` scales `item_role="main"` vs `item_role="snack"` quantities accurately.
- [ ] This Week renders a quiet 2-line Breakfast + per-kid Lunch footer at the bottom of weekday cards without displacing Dinner, and respects `show_breakfast_lunch_on_week`.
- [ ] Alembic `0017_daily_breakfast_and_lunch_overrides.py` upgrades and downgrades cleanly (`0016` <-> `0017`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-4a-daily-breakfast-and-school-lunch-cards` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 2 — Launch `PHASE-4B` (Run After `PHASE-4A` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-4B
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-4B` defined in:
- Spec: `docs/specs/phase-4b-pixabay-meal-photography.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-4b-pixabay-meal-photography.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-4A` is merged!) and create a new feature branch named:
   `feat/phase-4b-pixabay-meal-photography`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-4b-pixabay-meal-photography.md`. Do not implement Phase 4C–4E.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline using `StubImageProvider` / `httpx.MockTransport` (zero live Pixabay requests in tests!).
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-4b-pixabay-meal-photography.md` is satisfied and tested.
- [ ] `GET /api/v1/meals/{id}/image`, `POST /refresh-image`, `POST /upload-image`, and `DELETE /image` enforce strict `household_id` scoping; downloads enforce SSRF public-IP checks, size cap, and image MIME validation; uploads strip EXIF via Pillow.
- [ ] `PIXABAY_API_KEY` is never logged or exposed; when unset, cards fall back cleanly to Warm Kitchen icons.
- [ ] `delete_meal()` cleans up cached storage keys via `StorageProvider`.
- [ ] Alembic `0018_meal_image_cache_fields.py` upgrades and downgrades cleanly (`0017` <-> `0018`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-4b-pixabay-meal-photography` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 3 — Launch `PHASE-4C` (Run After `PHASE-4B` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-4C
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-4C` defined in:
- Spec: `docs/specs/phase-4c-receipt-and-order-scanner.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-4c-receipt-and-order-scanner.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0012-selective-retailer-integrations-and-product-memory.md` and `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `ONBOARD-4` is merged!) and create a new feature branch named:
   `feat/phase-4c-receipt-and-order-scanner`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-4c-receipt-and-order-scanner.md`. Do not implement Phase 4D or 4E.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline using `StubLLMProvider` (zero live Vision-LLM requests in tests!).
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-4c-receipt-and-order-scanner.md` is satisfied and tested.
- [ ] `OpenAILLMAdapter.complete_vision_json()` sends standard OpenAI multimodal `image_url` data URIs, sets `max_retries=0`, and falls back from `json_schema` to `json_object` cleanly.
- [ ] Uploads strictly enforce `<= 10 MB`, max 4 PDF pages, Pillow EXIF stripping, and clean `400`/`413` errors on malformed/oversized inputs.
- [ ] `POST /api/v1/receipts/{id}/apply` enforces `household_id` scoping and enriches `household_product_links.product_label` & `last_seen_price` WITHOUT wiping any existing `product_url`.
- [ ] Alembic `0023_receipt_imports_and_price_history.py` upgrades and downgrades cleanly (`0022` <-> `0023`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-4c-receipt-and-order-scanner` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 4 — Launch `PHASE-4D` (Run After `PHASE-4C` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-4D
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-4D` defined in:
- Spec: `docs/specs/phase-4d-school-lunch-calendar-import.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-4d-school-lunch-calendar-import.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-4C` is merged!) and create a new feature branch named:
   `feat/phase-4d-school-lunch-calendar-import`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-4d-school-lunch-calendar-import.md`. Focus on PDF/image newsletter uploads + pasted text (do not build external school website scrapers).
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-4d-school-lunch-calendar-import.md` is satisfied and tested.
- [ ] `school_lunch_menus` queries strictly enforce `household_id` scoping; `PUT /bulk` upserts idempotently on `(household_id, school_label, menu_date)`.
- [ ] `hydrate_plan()` loads the week's `cafeteria_menus` in one batched query and surfaces them cleanly inside `PHASE-4A`'s quiet `Lunches` footer (including `No School` badges) without overcrowding Dinner cards.
- [ ] Alembic `0024_school_lunch_menus.py` upgrades and downgrades cleanly (`0023` <-> `0024`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-4d-school-lunch-calendar-import` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 5 — Launch `PHASE-4E` (Run After `PHASE-4D` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-4E
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-4E` defined in:
- Spec: `docs/specs/phase-4e-dakboard-and-open-smart-boards.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-4e-dakboard-and-open-smart-boards.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0015-phase-4-daily-cards-imagery-vision-and-dakboard.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-4D` is merged!) and create a new feature branch named:
   `feat/phase-4e-dakboard-and-open-smart-boards`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-4e-dakboard-and-open-smart-boards.md`.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-4e-dakboard-and-open-smart-boards.md` is satisfied and tested.
- [ ] `sgf_` feed tokens store ONLY SHA-256 hashes, revoke immediately, NEVER authenticate against any non-feed `/api/v1/*` endpoint (`401`), and expose zero emails/PII.
- [ ] `/api/v1/feeds/{token}/meals.ics` produces valid RFC 5545 iCal with CRLF `\r\n` line endings and escaped text; `?format=dakboard` returns clean flat `{title, value, subtitle}` JSON array; `/kiosk` works framelessly in `dark`/`light`/`transparent` themes for DAKboard iFrame blocks.
- [ ] Alembic `0025_household_feed_tokens.py` upgrades and downgrades cleanly (`0024` <-> `0025`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-4e-dakboard-and-open-smart-boards` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```
