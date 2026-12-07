# ADR-0003: Flexible Composite Meals, Kid Forks & Low-Friction Staples

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Real family dinners frequently combine informal non-recipe assemblies, store-bought meal helpers, and shared-ingredient parallel meals for children (e.g., plain browned ground beef set aside for kids before taco seasoning is added for adults, paired with soft shells, steamed veggies, and frozen Spanish rice). Additionally, quantity-level pantry inventory tracking is notoriously high-friction and often abandoned by busy parents.

## Decision
1. **Flexible Meal Entity:** Model `meals` to support casual text descriptions, formal recipe URLs, and semi-prepared assemblies equally. Preserve `raw_input` and use background LLM enrichment to extract structured `meal_components` (main, sides, kid fork), `meal_ingredients`, prep/cook times, and tags—without forcing users through long entry forms.
2. **First-Class Kid Variations:** Include `kid_variation_notes` on meals and per-slot overrides (`custom_kid_notes`) on `meal_plan_slots` from Phase 1, even though per-person household profiles and clinical picky-eater tracking are deferred to Phases 3 and 5.
3. **Low-Friction Staples Model (No Quantity Inventory):** Track recurring pantry, school-lunch, and breakfast staples (`pantry_staples`) tagged by cadence and store. When building a weekly shopping list, auto-include active staples and provide a 1-tap **"Already Have It"** toggle rather than maintaining exact pantry quantities.

## Alternatives Considered
- **Recipe-only schema (like Paprika/Mealie):** High friction for casual dinners and awkward for parallel kid meals.
- **Full pantry inventory tracking:** High ongoing data-entry burden violates the core low-friction design principle.

## Consequences
- **Positive:** Directly reflects real-world family cooking; minimal setup and weekly maintenance friction; differentiates Grubgrid from existing recipe managers.
- **Negative:** Casual text meals have less precise ingredient quantities than structured recipes, requiring tolerant quantity display and merging logic in the shopping list aggregator.
