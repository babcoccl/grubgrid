# ADR-0015: Phase 4 Architecture — Daily Breakfast/Lunch Cards, Pixabay Imagery, Vision-LLM Imports & DAKboard Smart Boards

- **Status:** Accepted
- **Date:** 2026-12-09
- **Extends:** [ADR-0002](./0002-hosting-synology-cloudflare-to-aws.md), [ADR-0012](./0012-selective-retailer-integrations-and-product-memory.md), [ADR-0013](./0013-phase-3-personalization-and-digital-cart-transparency.md)

## Context
With core weekly dinner planning, multi-person allergy alerts, appliances/schedules, selective Instacart IDP, automated GHCR→Synology deploys, and two-phase fast LLM planning live in production, Phase 4 targets five high-value daily-life upgrades:
1. **Per-Day Breakfast & Kid School-Lunch Visibility on This Week:** Repeating templates (Phase 3C) populate the shopping list well, but parents plan day-by-day on This Week (knowing whether each kid is packing lunch vs. buying hot school lunch + snacks, or preparing a special weekend breakfast like Breakfast Casserole).
2. **Real Food Photography Without Copyright Risk:** Generic icons don't always match dishes; scraped food-blog photos carry copyright/hotlink risk for public SaaS, and Unsplash mandates visible clickable photographer links on every card.
3. **Passive Household Product Memory via Receipts & Order Confirmations:** Manually pasting product URLs works for core staples, but scanning paper grocery receipts (photo/PDF) or pasting digital order confirmations lets SupperGrid automatically learn household brands, pack sizes, stores, and price history.
4. **School Lunch Calendar Newsletter Import:** Schools distribute monthly cafeteria menus primarily as PDFs or images inside email newsletters. Parsing those grids directly into SupperGrid's per-day lunch footer eliminates flipping back and forth between emails and the meal planner.
5. **Kitchen Wall Visibility (DAKboard Primary Target):** Putting the weekly family plan (dinners, pre-prep, breakfasts, kids' pack-vs-school lunches) onto a passive kitchen wall display via **DAKboard** (and keeping standards open for Home Assistant, Apple/Google Calendar, and MagicMirror²).

## Decision
1. **Quiet 2-Line Daily Footer (`PHASE-4A`):**
   - Add per-day breakfast overrides (`meal_plan_day_breakfasts`: either quick text options OR a linked prepared `meal_id`) and per-day per-kid lunch overrides (`meal_plan_day_lunches`: `"pack"` | `"school_plus_snacks"` | `"off"`), plus `routine_meal_items.item_role` (`"main"` | `"snack"`).
   - Render as a compact 2-line secondary footer at the bottom of each day's card on This Week (keeping Dinner front and center), automatically merging prepared breakfast ingredients and scaling packed-lunch main vs. snack quantities on the Shopping List.
2. **Pixabay-First `ImageProvider` Cached via `StorageProvider` (`PHASE-4B`):**
   - Introduce `backend/app/adapters/images/` (`ImageProvider` protocol + `PixabayImageAdapter` + `StubImageProvider`).
   - Use **Pixabay** first (commercial/SaaS-friendly free tier, zero mandatory per-card attribution clutter). Download and cache matched thumbnails **once per meal** inside SupperGrid's existing `StorageProvider` (`/volume1` Docker volume on DS920+ → S3 in Phase 6) and serve via `/api/v1/meals/{meal_id}/image` so external hotlinking is avoided and API usage stays minimal.
3. **Dual-Mode Vision-LLM + Text-LLM Document Extraction (`PHASE-4C` & `PHASE-4D`):**
   - Extend `LLMProvider` with `complete_vision_json(system_prompt, user_prompt, images, response_model, model=...)` using standard OpenAI-compatible multimodal `image_url` data URIs (`data:image/jpeg;base64,...`), targeting **`LLM_VISION_MODEL`** (recommended lightweight local GGUF for `llama.cpp`: **`Qwen3-VL-8B-Instruct`** + `mmproj` file — ~6–9 GB VRAM, best-in-class receipt/table/calendar-grid OCR).
   - For **Receipts (`4C`)** and **School Lunch Calendars (`4D`)**: support **image uploads** (JPEG/PNG/WebP), **PDF uploads** (rendering pages to JPEG via `pypdfium2` for Vision-LLM, with `pypdf` text extraction fallback when `LLM_VISION_MODEL` is not configured!), and **pasted text** (e.g., Hannaford To Go email confirmations).
   - Enforce strict upload size/page limits (`<= 10 MB`, max 4 PDF pages, SSRF-free direct uploads only), strip EXIF/metadata on receipt images, and require explicit user confirmation before committing extracted receipt items into `household_product_links`.
4. **DAKboard-Optimized Open Smart Boards (`PHASE-4E`):**
   - Introduce revocable, read-only household feed tokens (`household_feed_tokens`, prefixed `sgf_`, SHA-256 hashed in Postgres, strictly scoped to read-only feed endpoints — never granting interactive/write API access!).
   - Expose three open formats tailored to **DAKboard** first:
     1. **iCal (`.ics`) Subscription:** `GET /api/v1/feeds/{token}/meals.ics` (`text/calendar; charset=utf-8`, RFC 5545 all-day events for Dinners, Pre-Prep, Breakfasts, and Kid Lunches) for DAKboard Calendar blocks & Apple/Google Calendar.
     2. **Read-Only JSON Endpoint:** `GET /api/v1/feeds/{token}/week.json` (plus `?format=dakboard` flat `{title, value, subtitle}` array for DAKboard External JSON/Fetch blocks, also supporting `Authorization: Bearer sgf_...`).
     3. **Passive Full-Screen Kiosk View:** `https://suppergrid.com/kiosk?token=sgf_...&theme=dark|light|transparent&days=5|7` — frameless, zero-scroll responsive layout sized to fill a DAKboard Custom Embed/iFrame block cleanly with 15-minute quiet auto-refresh.

## Consequences
- **Positive:** Completes full-day family planning without cluttering dinner cards; replaces mismatched icons with copyright-safe cached food photography; turns paper receipts and school newsletter PDFs into zero-friction structured data using local Vision-LLM inference; brings SupperGrid onto the kitchen wall via DAKboard while remaining cleanly extensible to AWS SaaS.
- **Negative:** Adds lightweight PDF/image dependencies (`pypdf`, `pypdfium2`, `Pillow`) to `backend/pyproject.toml` and five linear Alembic migrations (`0017`–`0021`); requires optional `PIXABAY_API_KEY` (for `4B`) and `LLM_VISION_MODEL` (for image-based `4C`/`4D`, with graceful text-only fallback when unset).
