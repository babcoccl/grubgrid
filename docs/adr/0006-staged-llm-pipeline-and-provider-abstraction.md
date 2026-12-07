# ADR-0006: Staged LLM Pipeline & OpenAI-Compatible Provider Abstraction

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Grubgrid must connect to an OpenAI-compatible endpoint supporting either the user's self-hosted 27B–35B LLM (currently Qwen 27B) or a cost-efficient cloud LLM API, while also supporting internet search for new meal discovery at minimal operating cost. Smaller 27B-class models degrade when asked to combine web search, constraint enforcement, quantity arithmetic, and complex JSON generation inside a single prompt.

## Decision
1. **OpenAI-Compatible `LLMProvider` Adapter:**
   - Use the official `openai` Python SDK configured via environment variables (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, plus optional `LLM_FAST_MODEL` and `LLM_VISION_MODEL` for Phase 4 receipt/flyer vision).
   - Switching between local Qwen 27B and a cloud API (e.g., OpenRouter, Gemini, OpenAI mini, DeepSeek) requires zero code changes.
2. **Staged Hybrid Pipeline (Deterministic Python + Narrow LLM Calls):**
   - **Stage 1 (Python):** Load household dislikes/allergies, blocked meals, repeat cooldowns, meal ratings, and cached weekly deals.
   - **Stage 2 (Python + `SearchProvider`):** Select proven favorites from the meal corpus; query `SearchProvider` (default: self-hosted **SearXNG** in Docker at \$0/mo; swappable to Brave/Tavily) for 1–2 new or sale-aligned recipes when needed, extracting pages via `recipe-scrapers` first to save tokens.
   - **Stage 3 (LLM → Pydantic):** Generate structured JSON output (meal plan draft, kid-fork suggestions, pre-prep notes, deal reasoning) validated by Pydantic v2 with 1 automated JSON-repair retry.
   - **Stage 4 (Python):** Deterministic post-checks (dislikes/allergies), ingredient aggregation, quantity merging, and store grouping.
3. **Deterministic Test Fixtures:** Inject mock/recorded `LLMProvider` and `SearchProvider` adapters in `pytest` so Devin Lite can verify the entire pipeline offline without live model or internet dependencies.

## Alternatives Considered
- **Single mega-prompt / autonomous agent loop:** Higher latency, fragile JSON formatting on 27B models, harder to test deterministically, higher token spend on cloud APIs.
- **Paid search API from day one:** Unnecessary cost while running self-hosted Docker on the Synology DS920+.

## Consequences
- **Positive:** Reliable structured output on Qwen 27B; fast 1-night rerolls; pennies-per-week cost if routed to a cloud API; fully unit-testable for Devin Lite.
- **Negative:** Requires careful Pydantic schema design and clear prompt templates for each narrow stage (good fit for targeted higher-model Devin assistance during Increment 1D).
