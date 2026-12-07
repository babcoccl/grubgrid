# ADR-0009: "Plan First, Configure Later" UX Paradigm & Read-First Meal Cards

- **Status:** Accepted
- **Date:** 2026-12-07

## Context
Live dogfooding of the Phase 1 MVP (`suppergrid.com`) revealed that while all core AI, flyer, planning, and shopping mechanics work reliably end-to-end, the initial slice-by-slice UI feels overly configuration-heavy:
1. Completing onboarding dropped new users onto `/staples` (a long management list), forcing them to navigate backwards across multiple tabs to reach the core value—generating a weekly meal plan and shopping list.
2. Weekly dinner cards on `/` exposed ~21 permanent dropdowns and ~42 buttons across 7 days (including rating controls before a plan is even locked or cooked), alongside admin cards (household members, invite generator, API health) that compete with the weekly menu.
3. Opening a generated or casual meal (`/meals/:mealId`) presented a raw multi-section edit form instead of a clean, scannable recipe card.

## Decision
1. **Plan First, Configure Later:** Onboarding must lead directly to immediate value—generating a first weekly meal plan and shopping list as soon as onboarding completes. Deeper configuration (fine-tuning staples, trusted food blogs, advanced slot swaps, household member/invite administration) stays cleanly tucked into dedicated tabs/drawers as progressive enhancements rather than upfront clutter.
2. **Read-First Recipe Cards:** Viewing any meal (`/meals/:mealId`)—whether imported from a URL, casually described, or AI-generated—must default to a **clean, appetizing read-only recipe/assembly card** (title, cook time, clickable source link if present, Kid Fork & Pre-Prep highlights, ingredients list, and simple steps/components), with editing cleanly behind an explicit **"Edit Meal"** toggle.
3. **Progressive Disclosure on "This Week" (`/`):** Keep the default weekly menu visually calm and scannable (clear typography, food/category visuals, deal savings badges, Kid Fork / Pre-Prep callouts, and 1-click Reroll), hiding swap/type/note dropdowns inside an on-demand **"Edit Night"** disclosure and showing post-meal rating controls only once a plan is locked.
4. **Separate Functional Polish from Visual Redesign:** Ship concrete backend/functional fixes first (`phase-1f-mvp-functional-polish.md`) so flyer photos, `403` recipe fallbacks, `<think>` stripping, Hannaford search URLs, staples-only shopping lists, and preferred food blogs are live in OpenAPI before executing the dedicated **UX Refinement Sprint** (`docs/05-ux-refinement-design-brief.md`).

## Consequences
- **Positive:** Aligns SupperGrid directly with NFR-4 (radical low friction and elegance); makes the app immediately understandable to busy parents within minutes of signup; ensures backend APIs support the sleek visual design before UI polish begins.
- **Negative:** Requires one focused frontend-heavy UX Refinement Sprint prior to Phase 2 feature expansion (high leverage, prevents carrying UI debt into Phase 2+).
