# ADR-0016: Linked Recipe Thumbnails with Attribution & Future Phase 7 AI Food Photography

- **Status:** Accepted
- **Date:** 2026-12-10
- **Refines / Partially Supersedes:** [ADR-0015](./0015-phase-4-daily-cards-imagery-vision-and-dakboard.md) *(Decision #2 — replaces Pixabay stock search)*

## Context
Live production testing of Phase 4B (`PixabayImageAdapter`) showed that generic stock-photo search produces poor dish-matching accuracy for real home-cooked weeknight meals (compound meal titles routinely match unrelated raw ingredients or generic plated stock scenes). Misleading meal photos degrade trust more than having no photo at all.

At the same time, SupperGrid already scrapes linked recipe URLs via `HttpRecipeFetcher` (`recipe-scrapers`) during URL import and Stage 2 autonomous discovery, and already discovers similar `reference_recipes` via `SearchProvider` for casual text meals. Almost every recipe page embeds an accurate dish image in Schema.org JSON-LD (`image`) and/or OpenGraph (`og:image`).

Because SupperGrid also has a future **Phase 7 Public Multi-Tenant SaaS** milestone, imagery sourcing must distinguish cleanly between:
1. **Private Self-Hosted Household Use (Phases 1–6):** Private recipe organizers (e.g., Paprika, Mela, AnyList, Plan to Eat, Mealie) routinely cache compact recipe preview thumbnails inside a user's authenticated private library alongside a clickable source link back to the recipe blog.
2. **Public Commercial Multi-Tenant SaaS (Phase 7):** Attribution alone does not grant a copyright license to redistribute third-party food-blog photography commercially. Before opening SupperGrid as a public SaaS, SupperGrid must be able to switch off linked-recipe image imports via configuration and replace them with 100% copyright-free imagery.

## Decision
1. **Remove Pixabay Completely:**
   - Remove `PixabayImageAdapter`, `PIXABAY_API_KEY`, and all Pixabay-specific configuration and tests. Never fall back to generic stock-photo search when a recipe photo is unavailable—cleanly fall back to SupperGrid's Warm Kitchen editorial icons (`ADR-0010`).
2. **Linked Recipe Preview Thumbnails with Clickable Source Attribution (`PHASE-4B2`):**
   - Extract `ScrapedRecipe.image_url` inside `HttpRecipeFetcher` (`scraper.image()` with `<meta property="og:image">` / `twitter:image` fallback).
   - Replace `PixabayImageAdapter` behind `ImageProvider` with `RecipeLinkImageAdapter`, which downloads image bytes using SSRF-safe public-IP validation (`validate_public_http_url` + `ssrf_safe_transport()`), browser `User-Agent`, validated redirect handling (max 3 hops), MIME allowlist (`JPEG`/`PNG`/`WebP`), and Pillow decoding + EXIF stripping + downscaling to a compact preview thumbnail (`max 640×420` JPEG) cached once per meal in `StorageProvider` and served **strictly behind authenticated `GET /api/v1/meals/{meal_id}/image`** (`Cache-Control: private`).
   - Source priority per meal:
     1. Direct `meal.source_url` → `image_source = "recipe_source"`, attributed in UI as clickable **`Photo · <domain>`**.
     2. Linked `meal.reference_recipes` (for casual text meals, blocked primary URLs, or cycling via *"Try another photo"*) → `image_source = "recipe_reference"`, attributed in UI as clickable **`Similar dish · <domain>`**.
     3. Explicit user uploads remain highest precedence (`image_source = "upload"`, never overwritten by automated or bulk refresh).
   - Store attribution metadata (`image_attribution_url`, `image_attribution_label`) in dedicated nullable columns on `meals` (Alembic `0019`) so editing meal tags never drops attribution and cycling/uploading/deleting clears it atomically.
   - Gate all linked-recipe photo imports behind `ALLOW_RECIPE_IMAGE_IMPORT` (default `true` for self-hosted family deployments; flipping to `false` immediately disables automated and manual recipe-link photo imports without touching user uploads).
3. **Phase 7 Public SaaS Migration Path — AI-Generated Food Photography:**
   - When preparing for public SaaS launch in Phase 7, set `ALLOW_RECIPE_IMAGE_IMPORT=false` and add an AI food-photography adapter behind the same `ImageProvider` boundary (OpenAI-compatible `/v1/images/generations` — e.g., local distilled model such as `FLUX.1-schnell` or low-cost cloud image generation, cached once per meal in S3 `StorageProvider`). This delivers accurate dish visuals even for casual family meals with 100% copyright safety and zero third-party blog dependency.

## Alternatives Considered
- **Keeping Pixabay / Switching to Pexels or Unsplash:** Rejected; general stock photo catalogs still fail to accurately represent specific multi-component family dinners and introduce third-party API/attribution overhead for subpar matches.
- **Hotlinking food-blog image URLs directly in `<img src>`:** Rejected; breaks under hotlink protection and URL rot, leaks household IP addresses to third-party blogs, and bypasses EXIF/size/SSRF controls.
- **Deploying local AI image generation immediately in Phase 4:** Deferred to Phase 7; requires extra GPU service orchestration now, whereas linked recipe thumbnails leverage existing HTML fetches with zero additional infrastructure while keeping the `ImageProvider` adapter clean for Phase 7.

## Consequences
- **Positive:** Dramatically higher dish-photo accuracy for URL-imported, AI-discovered, and casual reference-linked dinners; removes Pixabay API key setup and dead stock-search code; fixes Phase 4B's enrichment polling race by fetching photos atomically before committing `enrichment_status = "ready"`; preserves a single-env-var kill-switch and clean adapter seam for Phase 7 AI-generated photography.
- **Negative:** Adds one small reversible migration (`0019_meal_image_attribution.py`) and shifts deferred Phase 5 specs (`4C`/`4D`/`4E`) to migrations `0020`–`0022`; meals whose linked recipe blogs WAF-block both HTML and image fetches fall back to Warm Kitchen icons (which is strictly better than misleading stock photos).
