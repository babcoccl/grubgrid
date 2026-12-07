# SupperGrid — Product Vision & Requirements

> **Status:** Approved Baseline v1  
> **Last Updated:** 2026-12-06

---

## 1. Product Vision

**SupperGrid** is a low-friction, web-based meal planning and grocery list application built for busy families. Unlike traditional recipe managers (e.g., Paprika, Plan to Eat, Mealime, eMeals) that assume every dinner is a formal multi-step food-blog recipe, SupperGrid models how real families actually cook and shop:

- A mix of **from-scratch recipes**, **casual assemblies** (e.g., browned beef + soft taco shells + frozen Spanish rice + steamed veggie), and **meal-helper shortcuts**.
- **Shared-ingredient parallel meals for kids** (e.g., setting aside plain browned beef for the kids before seasoning the rest for adults).
- **Recurring lunch, breakfast, and pantry staples** folded directly into the weekly shopping list without tedious quantity-level pantry inventory tracking.
- **Local grocery store weekly deals** (Southern Maine initially: Hannaford, Aldi, Trader Joe's, Costco, plus occasional Target, Walmart, Market Basket, and Shaw's) influencing weekly meal ideas.
- **LLM + web-search assisted discovery** that learns from past meals and post-meal feedback to break families out of the "same five dinners every week" rut.

### Guiding Design Principle: Radical Low Friction
Whatever SupperGrid becomes, **using it must require less mental effort than planning meals and groceries manually.** The UI should aggressively infer, prefill, and assume sensible defaults (e.g., entering 10 casual meal descriptions or recipe URLs should be enough to start generating great weekly plans without filling out long configuration forms).

---

## 2. Target Users & Deployment Evolution

| Stage | Target Audience | Deployment Model |
|---|---|---|
| **MVP (Phase 1)** | Founding household — family of 5 (2 adults, 3 children) in Southern Maine, shopping primarily via **Hannaford To Go** curbside plus **Aldi, Trader Joe's, Costco** (and occasional Target/Walmart). | Private web app accessible over the public internet: Cloudflare Pages (static frontend) + Synology DS920+ Docker stack via Cloudflare Tunnel. |
| **Growth / Future (Phase 6)** | General public households seeking low-friction family meal planning. | Centrally deployed, multi-tenant SaaS on AWS (zero per-user installation). |

*Architectural mandate:* Core data structures and authentication must remain multi-tenant ready (`household_id` scoping) from Phase 1 so scaling to SaaS requires infrastructure migration and billing/onboarding layers rather than a data model rewrite.

---

## 3. Core Business Requirements

| ID | Requirement | MVP (Phase 1) Scope | Post-MVP Expansion |
|---|---|---|---|
| **CBR-1** | **Meal Corpus Ingestion:** Input past meals via casual text descriptions or recipe URLs; store in the system of record to guide future suggestions. | Text entry + recipe URL import with automatic background LLM enrichment (ingredients, effort, tags, kid-fork hints). | Bulk import (Paprika/Mealie export), photo/cookbook OCR. |
| **CBR-2** | **Pantry Staples & Weekly Shopping List:** Maintain store-tagged staples and generate a paired weekly shopping list from the meal plan. | Low-friction recurring staples (including school lunch & breakfast regulars) + store-tagged canonical items + quick "already have it" toggle + 1-click Hannaford search links. | Hannaford To Go browser companion (Phase 2), SKU/barcode/receipt catalog (Phase 4). |
| **CBR-3** | **Local Store Weekly Flyers:** Connect to user-specified local stores to scan weekly sale flyers and influence meal suggestions. | `FlyerProvider` adapter: cached weekly ZIP-code circular ingestion (e.g., Flipp for Hannaford/Aldi) + manual/LLM flyer URL or PDF/image fallback. | Commercial flyer feed licensing for multi-tenant SaaS; automated price-per-serving estimates. |
| **CBR-4** | **Allergies & Food Preferences:** Capture food allergies (required before planning) and optional dislikes/preferences. | Schema & onboarding gate baked in from Phase 1 (fast *"No known allergies"* option for founding family) + free-text dislikes/preferences passed to planner. | Full deterministic allergen taxonomy & hidden-ingredient safety verification engine (Phase 2 / Pre-Public). |
| **CBR-5** | **Post-Meal Feedback Loop:** Rate meals after making them to improve recommendations or block bad meals from returning. | Fast 1-tap rating (`Loved` / `OK` / `Skip Next Time` / `Never Again`) + optional short note (e.g., *"kids ate plain beef"*); feeds back into planning weights & cooldowns. | Per-household-member ratings (Phase 3); clinical picky-eater acceptance tracking (Phase 5). |

---

## 4. Non-Functional Requirements

| ID | Requirement | Design Implication |
|---|---|---|
| **NFR-1** | **Public Internet Web App:** Accessible from desktop and mobile browsers (both parents collaborating on planning and in-store check-off). | Responsive mobile-first SPA (PWA-ready) behind HTTPS with household-scoped authentication. |
| **NFR-2** | **Cost Efficiency:** Minimize recurring operating cost for MVP and maintain healthy unit economics at scale. | Free-tier Cloudflare Pages + Tunnel, existing Synology DS920+, self-hosted SearXNG (\$0), local Qwen 27B or pennies/week cloud LLM API, aggressive caching of weekly flyers and recipe parses. |
| **NFR-3** | **OpenAI-Compatible LLM Flexibility:** Support either a self-hosted 27B–35B model (currently Qwen 27B) or cost-efficient hosted OpenAI-compatible providers. | Single `LLMProvider` abstraction using OpenAI-compatible APIs, strict Pydantic JSON validation, and staged small-context prompts designed for reliable 27B-class execution. |
| **NFR-4** | **Simple, Prefilled UX:** Minimize setup friction; infer parameters wherever possible. | Smart defaults (e.g., 5 weeknight dinners, 3 favorites + 2 new/sale-inspired, 30–60 min cook time); background LLM enrichment on meal entry; one-click per-night reroll. |
| **NFR-5** | **Extensible Architecture & Decision Traceability:** Cleanly support future features and document all design decisions in-repo. | Modular monolith with adapter interfaces (`FlyerProvider`, `SearchProvider`, `LLMProvider`, `CartExportAdapter`), versioned ADRs and planning docs under `docs/`. |

---

## 5. Nice-to-Have Requirements (Planned Post-MVP Phases)

1. **NTH-1 — Household Profiles & Kitchen Appliances:** Individual household member profiles (age, likes/dislikes, allergies) and available cooking gear (range, oven, air fryer, Instant Pot, slow cooker, grill) shaping recommendations.
2. **NTH-2 — Day-of-Week Prep & Pre-Prep Schedules:** Per-day time budgets (e.g., 30–60 min weeknight active cook time + optional morning/night-before pre-prep for chopping or slow-cooker/Instant Pot setup) and rotating breakfast/school-lunch suggestions.
3. **NTH-3 — Online Cart Handoff Automation:** User-in-the-loop Chrome/Edge browser helper for **Hannaford To Go** (plus optional official Instacart Developer Platform links if needed for Aldi/Costco).
4. **NTH-4 — Receipt Scanning & SKU Catalog:** Vision/OCR import of past grocery receipts and barcode scanning to map canonical items to preferred store SKUs, brands, and prices.
5. **NTH-5 — Clinical Picky-Eater Module:** Dedicated research & development phase leveraging clinical pediatric feeding literature (e.g., food chaining, sensory/texture/flavor ladders, low-pressure exposure tracking) to progressively expand accepted foods.
6. **NTH-6 — Open Smart Planning Board Integrations:** Non-proprietary feeds and views (iCal `.ics`, read-only JSON API, embeddable kiosk display) supporting Home Assistant, MagicMirror², Home Screens, DAKboard, and standard calendars.

---

## 6. Reference Weekly User Journey (MVP Target Flow)

1. **Seed (One-Time, <5 min):** Confirm household setup (stores: Hannaford, Aldi, Trader Joe's, Costco; allergies: *"None"* or select; optional dislikes), paste/type ~10 favorite meals (mix of casual notes and URLs), and check off recurring breakfast/lunch/pantry staples.
2. **Plan (Weekend, <3 min):** Click **Plan My Week**. SupperGrid proposes 5 weeknight dinners (e.g., 3 proven favorites + 2 new or Hannaford/Aldi sale-inspired meals), each noting optional kid variations and pre-prep hints. Toggle any night to *Leftovers* / *Eat Out*, swap or 1-click reroll individual nights, then **Lock Plan**.
3. **Shop (<5 min):** View the auto-merged weekly shopping list (meal ingredients + recurring staples), grouped by store. Tap off items already on hand. For **Hannaford**, use 1-click search links (MVP) or the browser helper (Phase 2) to populate Hannaford To Go; for **Aldi / Trader Joe's / Costco**, check off on mobile in-store.
4. **Cook & Rate (<30 sec/night):** View tonight's meal card (ingredients, recipe link/notes, kid-fork instructions, pre-prep checklist). After dinner, tap **Loved / OK / Skip / Never Again** + optional note to sharpen next week's plan.
