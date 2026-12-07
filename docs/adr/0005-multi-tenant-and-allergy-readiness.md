# ADR-0005: Multi-Tenant Data Scoping & Phased Allergy Safety Architecture

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
The MVP serves a single private household with no current food allergies, but Grubgrid must remain cleanly extensible to a publicly hosted multi-tenant SaaS where food allergies are a required, safety-critical gate before meal planning.

## Decision
1. **Multi-Tenant Scoping from Day One:**
   - Model `households`, `users`, and `household_members` in Phase 0/1.
   - Require `household_id` foreign keys on all domain tables (`meals`, `pantry_staples`, `store_deals`, `meal_plans`, `shopping_lists`, `meal_feedback`, `household_stores`) and enforce tenant scoping in the backend service/repository layer.
   - Defer public self-serve signup, billing, quotas, and tenant admin tooling to Phase 6.
2. **Allergies Built Into Schema Now, Safety Engine in Phase 2:**
   - **Phase 1 (MVP):** Include `allergies_confirmed_at`, `allergies` (`jsonb`), and `dislikes` (`jsonb`) on `households`, plus `allergen_flags` on `meals`. Onboarding includes a required allergy confirmation step with a 1-click **"No known allergies"** button (zero friction for the founding family while honoring the core requirement). Any configured allergies/dislikes are injected into planner prompts and filters.
   - **Phase 2 (Pre-Public Safety Sprint):** Add a **deterministic server-side Allergen Safety Engine** (FDA Top 9 allergens + custom allergens + hidden-source lookup rules such as soy sauce → wheat/soy, pesto → tree nuts) that verifies and badges/blocks candidate meals independently of LLM judgment.

## Alternatives Considered
- **Single-user / no-tenant MVP schema:** Faster by ~1 hour initially, but requires touching every table, query, and test when expanding to SaaS.
- **Relying solely on LLM prompts for allergy safety:** Unsafe for public users due to LLM hallucination and missed hidden allergens.

## Consequences
- **Positive:** Negligible Phase 1 overhead; clean upgrade path to public SaaS and high-trust allergy safety.
- **Negative:** Requires discipline in Phase 0–1 to ensure every repository query filters by `household_id` (mitigated via shared FastAPI auth dependency and pytest tenant-isolation tests).
