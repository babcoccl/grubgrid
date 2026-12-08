# Phase 2 — Sequential Devin.ai Launch Sheet (Mobile-Friendly)

> **Repository:** `babcoccl/grubgrid`  
> **Execution Order:** Run **sequentially** so Alembic migrations stay linear (`0008` → `0009` → `0010`) and each PR merges cleanly to `main` before launching the next session.

| Order | Spec ID | Spec File | Branch | Model Mode | Migration |
|---|---|---|---|---|---|
| **1** | `PHASE-2A` | `docs/specs/phase-2a-browser-companion-extension.md` | `feat/phase-2a-browser-companion-extension` | **Higher** | `0009_companion_tokens.py` |
| **2** | `PHASE-2B` | `docs/specs/phase-2b-deterministic-allergy-safety.md` | `feat/phase-2b-deterministic-allergy-safety` | **Higher** | `0010_allergen_safety_engine.py` |
| **3** | `PHASE-2C` | `docs/specs/phase-2c-taste-profile-and-insights.md` | `feat/phase-2c-taste-profile-and-insights` | **Lite** | None |

---

## Standardized Reusable Launch Template (by Spec ID)

For any future increment, swap `<SPEC_ID>`, `<SPEC_FILENAME>`, `<BRANCH_SLUG>`, and `<MODEL_MODE>`:

```markdown
Repository: babcoccl/grubgrid
Spec ID: <SPEC_ID>
Model Mode: <MODEL_MODE>
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `<SPEC_ID>` defined in:
- Spec: `docs/specs/<SPEC_FILENAME>.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/<SPEC_FILENAME>.md` (authoritative scope and acceptance criteria)
3. Relevant architecture sections in `docs/02-architecture-and-data-model.md` and referenced ADRs in `docs/adr/`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch and create a new feature branch named:
   `feat/<BRANCH_SLUG>`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/<SPEC_FILENAME>.md`. Do not refactor unrelated files or add unrequested features.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run fully offline using stub/fixture adapters (no live LLM, HTTP, Flipp, SearXNG, or Hannaford network calls in tests).
6. Run every applicable quality gate in `AGENTS.md` (backend, frontend, and extension if present) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/<SPEC_FILENAME>.md` is satisfied and tested.
- [ ] Every new/modified database query enforces `household_id` tenant scoping.
- [ ] New SQLAlchemy models are imported in `backend/alembic/env.py` and `Base.metadata` (if DB changed).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/<BRANCH_SLUG>` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results, and self-review notes.
```

---

## Prompt 1 — Launch `PHASE-2A` (Run First)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-2A
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-2A` defined in:
- Spec: `docs/specs/phase-2a-browser-companion-extension.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-2a-browser-companion-extension.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0004-grocery-flyers-and-curbside-handoff.md` and `docs/adr/0011-companion-extension-and-safety-engine.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch and create a new feature branch named:
   `feat/phase-2a-browser-companion-extension`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-2a-browser-companion-extension.md`. Do not implement Phase 2B or 2C.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests in `backend/`, `frontend/`, and `extension/` run 100% offline with zero live network calls.
6. Run every quality gate in `AGENTS.md` plus `extension/` (`npm ci`, `npm run typecheck`, `npm run test`, `npm run build`), add the `extension` job to `.github/workflows/ci.yml`, and update `AGENTS.md` with the extension check commands.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-2a-browser-companion-extension.md` is satisfied and tested.
- [ ] Companion tokens (`sgc_...`) store only SHA-256 hashes, revoke immediately, enforce `household_id` scoping, and NEVER leak into untrusted web page DOM scripts.
- [ ] `POST /api/v1/meals/clip` sets `enrichment_skip_url_fetch=True` and never calls `RecipeFetcher`.
- [ ] `POST /api/v1/shopping-lists/{list_id}/items/{item_id}/product-link` validates `https://`, enforces tenant scoping on both shopping items and matched `PantryStaple` updates.
- [ ] Alembic `0009_companion_tokens.py` upgrades and downgrades cleanly (`0008` <-> `0009`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-2a-browser-companion-extension` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results across backend/frontend/extension, and self-review notes.
```

---

## Prompt 2 — Launch `PHASE-2B` (Run After `PHASE-2A` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-2B
Model Mode: Higher
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-2B` defined in:
- Spec: `docs/specs/phase-2b-deterministic-allergy-safety.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-2b-deterministic-allergy-safety.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0005-multi-tenant-and-allergy-readiness.md` and `docs/adr/0011-companion-extension-and-safety-engine.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-2A` is merged!) and create a new feature branch named:
   `feat/phase-2b-deterministic-allergy-safety`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-2b-deterministic-allergy-safety.md`. Do not implement Phase 2C.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all unit and integration tests run 100% offline with zero live LLM or network calls.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-2b-deterministic-allergy-safety.md` is satisfied and tested.
- [ ] Hidden-source rules (`soy sauce` -> wheat+soy, `pesto` -> tree nuts+milk, `worcestershire` -> fish, `hummus`/`tahini` -> sesame, `mayo` -> eggs), false-positive guards (`butternut squash`, `peanut butter`, `oat milk`, `almond flour`), and allergen-scoped negations (`gluten-free soy sauce` clears wheat while STILL flagging soy) are all explicitly unit-tested.
- [ ] Planner Stage 1 and Stage 4 hard-block `blocked_allergen` meals deterministically without relying on LLM judgment.
- [ ] UI `SafetyBadge` renders ZERO visual clutter when `household.allergies` is empty (`status === 'safe'`).
- [ ] Alembic `0010_allergen_safety_engine.py` upgrades and downgrades cleanly (`0009` <-> `0010`).
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-2b-deterministic-allergy-safety` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results, and self-review notes.
```

---

## Prompt 3 — Launch `PHASE-2C` (Run After `PHASE-2B` Is Merged to `main`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-2C
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-2C` defined in:
- Spec: `docs/specs/phase-2c-taste-profile-and-insights.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails and required quality gates)
2. `docs/specs/phase-2c-taste-profile-and-insights.md` (authoritative scope and acceptance criteria)
3. `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`

## Strict Git & Delivery Rules
1. Start from the latest `main` branch (AFTER `PHASE-2B` is merged!) and create a new feature branch named:
   `feat/phase-2c-taste-profile-and-insights`
2. NEVER commit directly to `main`.
3. Implement ONLY what is specified in `docs/specs/phase-2c-taste-profile-and-insights.md`. Zero new DB migrations and zero external charting libraries.
4. Keep backend (`backend/`) and frontend (`frontend/`) types strictly in sync—export `frontend/src/api/openapi.json` via `python scripts/export_openapi.py` and run `npm run gen:api-types`.
5. Ensure all tests run 100% offline.
6. Run every quality gate in `AGENTS.md` (backend, frontend, and extension) and fix all failures.

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every acceptance criterion in `docs/specs/phase-2c-taste-profile-and-insights.md` is satisfied and tested.
- [ ] Every SQL query in `backend/app/insights/` strictly filters by `ctx.household_id` (verified by multi-tenant isolation test).
- [ ] Empty households return clean `200 OK` zeroed metrics (no division-by-zero errors).
- [ ] Mobile bottom navigation remains strictly 5 tabs; `/insights` works cleanly in both Light and Dark mode using Warm Kitchen tokens and `StoreEmblem`.
- [ ] No secrets, hardcoded credentials, personal data, or leftover debug artifacts exist in the diff.

## Pull Request Output
1. Push branch `feat/phase-2c-taste-profile-and-insights` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: acceptance criteria mapping, quality gate results, and self-review notes.
```
