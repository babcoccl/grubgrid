# `PHASE-4B2` — Devin.ai Launch Prompt

> **Repository:** `babcoccl/grubgrid`  
> **Spec File:** `docs/specs/phase-4b2-recipe-link-photos-and-attribution.md`  
> **Prerequisites:** `HARDEN-3` (`7f17713`) merged on `main` (Alembic `0018`).  
> **Branch:** `feat/phase-4b2-recipe-link-photos`  
> **Model Mode:** Lite *(100% offline tests; no GPU Outpost needed)*  
> **Migration:** `0019_meal_image_attribution.py` (`0018` → `0019`)

```markdown
Repository: babcoccl/grubgrid
Spec ID: PHASE-4B2
Model Mode: Lite
Skills to use when appropriate: caveman, caveman-compress, rtk, ponytail

## Task
Implement Spec ID `PHASE-4B2` defined in:
- Spec: `docs/specs/phase-4b2-recipe-link-photos-and-attribution.md`

Before writing any code, read:
1. `AGENTS.md` (repository guardrails, multi-tenancy invariants, adapter boundaries, and required quality gates)
2. `docs/adr/0016-linked-recipe-thumbnails-and-future-ai-imagery.md` (architectural decision and copyright/privacy invariants)
3. `docs/specs/phase-4b2-recipe-link-photos-and-attribution.md` (authoritative scope, migration, endpoints, UI, and acceptance criteria)

## Strict Execution & Delivery Rules
1. Start from the latest `main` branch (at Alembic `0018`, after `HARDEN-3`) and create a new branch named:
   `feat/phase-4b2-recipe-link-photos`
2. NEVER commit or push directly to `main`.
3. **Remove Pixabay completely:** Delete `backend/app/adapters/images/pixabay.py`, `PIXABAY_API_KEY`, `pixabay_configured`, and all Pixabay references from config, `.env.example`, `infra/docker-compose.synology.yml`, logging comments, and tests.
4. **Alembic `0019_meal_image_attribution.py`:** Add `image_attribution_url` (`String(1000)`) and `image_attribution_label` (`String(160)`) to `meals` (`down_revision = "0018"`), and verify `alembic upgrade head`, `alembic downgrade -1`, and `alembic upgrade head` cleanly against PostgreSQL.
5. **Security & Architecture Invariants:**
   - Never hotlink external food-blog images directly in `<img src>`; always download via SSRF-safe `RecipeLinkImageAdapter` (`validate_public_http_url` + `ssrf_safe_transport()`, browser `User-Agent`, validated redirects <= 3 hops, `<= 3 MB`, MIME allowlist), strip EXIF & downscale via Pillow to `<= 640x420` JPEG, store in `StorageProvider`, and serve strictly via authenticated `GET /api/v1/meals/{meal_id}/image`.
   - Perform all external recipe/image HTTP fetches and Pillow processing BEFORE acquiring the final `FOR UPDATE` DB lock in `_enrich_meal_task()`, then commit `enrichment_status = "ready"` and cached `image_*` fields atomically together (preserving concurrent `"upload"` photos).
   - Gate linked-recipe imports behind `ALLOW_RECIPE_IMAGE_IMPORT` (default `true`, forwarded in `infra/docker-compose.synology.yml` and documented in `.env.example`).
   - Enforce strict `household_id == ctx.household_id` scoping on all meal photo endpoints (`GET /image`, `POST /refresh-image`, `POST /upload-image`, `DELETE /image`, `POST /photos/clear-stock`, `POST /photos/refresh`) and never overwrite `"upload"` photos during enrichment or bulk refresh.
6. **Frontend & OpenAPI Sync:**
   - Export updated `frontend/src/api/openapi.json` and run `npm run gen:api-types`.
   - Strip trailing slashes from `VITE_API_BASE_URL` in `MealPhoto.tsx` and `MealDetailPage.tsx`.
   - Render clickable bottom-right attribution pill (`Photo · <domain>` for `recipe_source`, `Similar dish · <domain>` for `recipe_reference`, validating `https?://` URLs; omitted for `upload`) across `WeeklyPlanSection.tsx`, `MealsPage.tsx`, and `MealDetailPage.tsx` with zero `390px` horizontal overflow.
   - Add legacy stock-photo notice banner (`Replace with recipe photos` / `Clear stock photos`, shown only when `image_source === 'pixabay'` rows exist) and quiet `Refresh photos` toolbar action on `MealsPage.tsx`.
7. Keep all tests 100% offline and run every quality gate in `AGENTS.md` (backend, frontend, extension, and `scripts/run_e2e.sh`).

## Mandatory Self-Review Before Opening PR
Inspect `git diff main...HEAD` line by line and verify:
- [ ] Every DB query and background task filters strictly by `household_id` from `AuthContext`; user `"upload"` photos are never overwritten.
- [ ] `backend/app/adapters/images/pixabay.py` and `PIXABAY_API_KEY` are completely removed (`git grep -i pixabay` only matches legacy `"pixabay"` cleanup/compat checks and docs/ADRs).
- [ ] `RecipeLinkImageAdapter` validates redirects against SSRF, enforces MIME/size limits, and Pillow downscales recipe thumbnails to `<= 640x420` JPEG stripping EXIF.
- [ ] Enrichment fetches recipe photos outside DB locks and commits `enrichment_status = "ready"` atomically with cached image fields; Stage 2 `scraped.image_url` passes through without re-fetching HTML.
- [ ] Alembic `0019_meal_image_attribution.py` upgrades and downgrades cleanly (`0018` <-> `0019`).
- [ ] `frontend/src/api/openapi.json` and `frontend/src/api/schema.d.ts` are up to date; `tsc --noEmit`, `vitest`, `vite build`, and all 31/31 Playwright E2E tests (`scripts/run_e2e.sh`, including mobile `390px`) pass cleanly.
- [ ] Zero secrets, personal LAN IPs, hostnames, or temp artifacts committed.

## Pull Request Output
1. Push branch `feat/phase-4b2-recipe-link-photos` and open a Pull Request targeting `main`.
2. **DO NOT merge the Pull Request into `main`.** Leave it open for human review and approval.
3. Include in the PR description: summary of Pixabay removal, linked-recipe thumbnail & attribution pipeline, bulk refresh/clear endpoints, migration `0019` verification, and all quality gate results.
```
