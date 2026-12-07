# ADR-0007: Devin.ai Execution Workflow, Branching & Guardrails

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Grubgrid will be implemented in vertical product increments using **Devin.ai Max**, defaulting to Lite model mode with skills (`caveman`, `caveman-compress`, `rtk`, `ponytail`) and escalating to higher-capability models when complexity warrants. To maintain high code quality, prevent regressions, and keep the human owner firmly in control of `main`, Devin needs explicit repository guardrails and a standardized prompt template.

## Decision
1. **Repository Guardrails (`AGENTS.md`):** Maintain a concise root `AGENTS.md` (kept well under Devin's 16 KiB auto-injection budget) containing always-on rules, exact lint/type/test commands, multi-tenant and adapter invariants, and git/PR safety constraints.
2. **Standardized Devin Prompt Template (`docs/04-devin-execution-playbook.md`):** Every build session launches from a reusable prompt template that explicitly specifies:
   - Target repository (`babcoccl/grubgrid`)
   - Exact spec file in `docs/specs/`
   - Recommended Devin model tier (Lite vs. Higher) and skills to activate (`caveman`, `caveman-compress`, `rtk`, `ponytail`)
   - Feature branch naming (`feat/<phase-slug>`) — **never commit directly to `main`**
   - Mandatory **self-review pass** over the full git diff before opening a PR
   - Pull Request creation targeting `main` — **never merge into `main` until explicitly approved by the repository owner**
3. **Spec-Driven Vertical Increments:** Specifications live in `docs/specs/` and scope 1 cohesive, testable PR per increment with deterministic fixture-backed tests so Devin never relies on flaky live external APIs during CI.

## Alternatives Considered
- **Ad-hoc chat prompts per task:** High risk of inconsistent branching, forgotten tests, contract drift between Python and TypeScript, or unintended commits to `main`.
- **Allowing auto-merge on green CI:** Too risky when running primarily on Lite models across database migrations and LLM orchestration code.

## Consequences
- **Positive:** Predictable, reviewable PRs; consistent skill usage; human-in-the-loop quality gate before anything lands on `main`; high velocity on Lite models.
- **Negative:** Adds light upfront documentation effort for each increment spec (amortized by dramatically fewer broken PRs and rework cycles).
