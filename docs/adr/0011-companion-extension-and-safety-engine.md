# ADR-0011: Chromium Companion Extension (`sgc_` Tokens) & Deterministic Allergen Safety Engine

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
Two high-leverage gaps remain after Phase 1 MVP + UX Refinement:
1. **Curbside & Recipe-Import Friction:** Manually keying weekly groceries into Hannaford To Go is the largest remaining weekly chore, and several popular food blogs return `403` to automated server-side fetches (`HttpRecipeFetcher`). Storing retailer passwords or running headless server-side scraping bots is brittle, insecure, and incompatible with future multi-tenant SaaS.
2. **Allergy Safety Rigor:** Even though the founding family currently has no food allergies, SupperGrid is designed for public family use (ADR-0005), and relying solely on LLM judgment or simple string matching misses hidden allergen sources (e.g., *soy sauce* → wheat & soy; *pesto* → tree nuts & milk; *worcestershire* → fish).

## Decision
1. **Unified Chromium Manifest V3 Companion Extension (`extension/`):**
   - Build one TypeScript + Vite Manifest V3 extension compatible with both **Google Chrome** and **Microsoft Edge** (sideloadable locally via `Load unpacked` during MVP; publishable to Chrome Web Store / Edge Add-ons for SaaS).
   - **Auth via Revocable Companion Tokens (`companion_tokens`):** Household members generate labeled opaque tokens prefixed with `sgc_` in Settings (SHA-256 hashed in Postgres, plaintext shown once, revocable anytime). Only the extension's background service worker holds the token and sends `Authorization: Bearer sgc_...` to `api.suppergrid.com`—never exposing tokens to third-party web pages and avoiding cross-site cookie issues.
   - **Two User-in-the-Loop Capabilities:**
     - *Hannaford To Go Helper:* Steps through needed Hannaford items in the side panel, navigates the user's already-authenticated Hannaford tab to saved `preferred_product_url` or `/search?keyword=`, saves newly chosen product pages back to SupperGrid (`shopping_list_items` + matching `pantry_staples`), and toggles `in_cart`.
     - *1-Click Recipe Clipper:* Extracts public Schema.org `Recipe` JSON-LD (or visible page text) from the active food-blog tab the user already opened and sends it to `POST /api/v1/meals/clip`, bypassing server-side `403` limitations cleanly without defeating anti-bot gates.
2. **Deterministic Server-Side Allergen Safety Engine (`backend/app/safety/`):**
   - Implement a pure Python rule engine covering the FDA Top 9 allergens, hidden-ingredient sources, negation scoping (e.g., *"gluten-free soy sauce"* clears `wheat` while still flagging `soy`), ambiguous prepared-food warnings (*"verify label"*), and custom household allergens.
   - Evaluate meals deterministically on intake/edit/enrichment and enforce hard-blocking inside Stage 1 and Stage 4 of the weekly meal planner, independently of LLM output.

## Consequences
- **Positive:** Eliminates food-blog `403` dead ends and cuts Hannaford To Go ordering friction dramatically with zero retailer credential storage; provides production-grade deterministic food-allergy guardrails before Phase 3+ expansion.
- **Negative:** Adds a third workspace package (`extension/`) to CI (`typecheck`, `test`, `build`); Chrome/Edge sideloading requires a 1-time 10-second `Load unpacked` step per desktop browser until store publication in Phase 6.
