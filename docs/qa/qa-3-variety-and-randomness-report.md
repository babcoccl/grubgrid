# QA-3 — GPU Outpost Meal Generation Variety, Anti-Repetition & Ratio Adherence Report

**Type:** report-only. No application code under `backend/app/`, `frontend/src/`, or `extension/` was changed.
**Deliverables:** `backend/scripts/variety_bench_llm.py` (opt-in CLI) and this report.
**Sanitization:** endpoint addresses, hostnames, credentials, and private URLs are omitted on purpose.
**Production:** not contacted at any point; no production database, site, or API was used.

## 1. Executive summary

The exact production failure mode—multiple dinners in one week opening with `Classic`—was **not reproduced** in final resolved output. Baseline produced zero `Classic`-opening titles; the only one in all resolved benchmark output was `Classic Spaghetti Bolognese`, once, in the hottest sampling arm. Raw rejected drafts were not retained for title analysis. Baseline **did** reproduce the broader lead-word problem with appliance/format openings: 20% of ratio-0.6 weeks and 40% of ratio-1.0 weeks had at least two titles sharing an opening word, led by `sheet`, `slow`, and `baked`.

No single lever won every objective:

- **Best anti-cliché / lead-word lever:** P1 de-priming + anti-cliché. It cut lead-clustered weeks from 20% to 0%, raised 5-week title uniqueness from 64% to 80%, and had 0% consecutive-week Jaccard overlap.
- **Best cross-regeneration novelty and grounding lever:** the rich eight-candidate pool. Versus the sparse pool in the same ratio-1.0 combined-prompt test, it reached 96% versus 72% fixed-denominator title uniqueness (96% versus 90% when normalized only over valid slots), 52.9% versus 20.0% web grounding, and 100% versus 80% schema validity. It did **not** improve on the production baseline's ratio-1.0 uniqueness (also 96%), and it worsened within-week lead clustering to 60%.
- **Best balanced sampling arm:** Arm D (`temperature=0.85`, `presence_penalty=0.35`, `top_p=0.92`, `min_p=0.05`) was the only sampling arm with 0% lead-clustered weeks, while staying 100% schema-valid and improving uniqueness slightly (68% vs. 64%). Arm C produced the highest uniqueness (80%) but cost more latency, had worse raw ratio adherence, and did not improve lead clustering.
- **Ratio prompting alone is insufficient.** Strict 100% prompts were raw-count exact in 3/3 runs, but the production resolver/memory layer reintroduced favorites in one run. Strict 50% was exact in only 2/3 raw drafts and 1/3 resolved weeks. The corrected strict 0% arm (no discovery, matching production) was raw- and resolved-exact in 3/3 runs.

Hard-allergen violations stayed at zero in every arm. First-pass JSON schema validity was 66/67 calls (98.5%); the sole failure was a truncated JSON document in the sparse-pool ratio-1.0 arm.

## 2. Method

| Item | Value |
|---|---|
| Model | `Qwen3.6-27B-MTP-GGUF:Q4_K_XL` on a local `llama.cpp` OpenAI-compatible server |
| Measured calls | 67 live weekly-lineup calls |
| Structured output | native `json_schema`; repair disabled |
| Planner shape | Monday–Friday, five dinners |
| Household fixture | realistic family profile with preferred cuisines `american`, `italian`, `mexican`, `asian`; `American Classics` appears in the baseline profile brief |
| Favorites / safety | 8 favorites; hard household allergy `peanut` |
| Candidate pools | sparse = 2 scraped candidates; rich = 8 candidates across the 4 preferred cuisines and 5 proteins |
| Regeneration simulation | consecutive chains; each valid week's chosen IDs/titles/URLs feed the next run's avoidance memory, capped like production |
| Concurrency | two concurrent calls on the local server; reported latency starts after queue acquisition, so queueing is excluded |
| Resolution | production `_resolve_weekly_choices`; tables report both raw draft ratio adherence and final resolved ratio adherence. A raw pass requires exactly the five requested day slots and exactly one meal choice per slot |

Metric notes:

- **Lead-clustered week:** at least two of the five final planned titles share the same opening word, case-insensitive.
- **Unique titles 5/25 and 10/50:** distinct normalized titles across all five dinner slots in the first 5 or 10 chained regenerations. Experiment 3's P3 chain was extended to 10 runs solely for the 10-run novelty metric; its other comparative metrics use the first five runs.
- **Protein, format, and cuisine diversity** use deterministic title/tag heuristics documented in the benchmark script. They are directional, not nutrition-grade classification.
- **Web-grounded** means a final new-meal slot preserved one of the supplied candidate URLs.
- **Thinking comparison** is only three runs, so it is directional rather than statistically meaningful.

## 3. Experiment findings

### Experiment 1 — production baseline

Baseline clustering was appliance-led rather than `Classic`-led. The regeneration memory reduced adjacent-week repetition but pushed the resolver into favorite fallbacks: raw ratio adherence was 60%, while final resolved adherence was only 20%. This gap is one of the benchmark's most important findings.

Thinking-on was slower (33.94s vs. 21.86s median) and had no lead-clustered weeks in three runs, but the sample is too small to justify enabling thinking.

### Experiment 2 — sampling sweep

All four arms were 5/5 schema-valid and allergen-clean, so `presence_penalty`, `frequency_penalty`, `top_p`, and `min_p` did not break `llama.cpp` grammar decoding in this benchmark. Arm C maximized cross-regeneration novelty (20 unique titles/25), while Arm D was the only arm with zero lead-clustered weeks and had lower latency than C. The script's novelty-first selector chose Arm C for P3; the production recommendation below instead weights the primary lead-word objective and recommends Arm D, with `min_p` treated as llama.cpp-specific.

### Experiment 3 — prompt de-priming, anti-cliché, and palettes

P1 was the strongest prompt-only arm: zero lead-clustered weeks, 80% uniqueness, zero adjacent overlap, and the highest mean distinct-protein count (4.0). Adding the soft rotated palette in P2 slightly reduced uniqueness and reintroduced lead clustering. Adding the hottest sampling arm in P3 made ratio adherence and overlap worse. The tested final-prompt palette should therefore **not** be adopted as written.

### Experiment 4 — sparse versus rich candidate pools

The rich pool was the strongest grounding improvement: versus sparse in the same test, fixed-denominator uniqueness rose from 72% to 96%, web grounding from 20.0% to 52.9%, schema validity from 80% to 100%, and raw ratio adherence from 50% to 80%. The uniqueness gap is partly inflated by the invalid sparse week; normalized over valid slots it is 90% versus 96%. Rich retrieval did not exceed the production ratio-1.0 baseline's 96% uniqueness. Its weakness was within-week opening repetition: 60% of weeks had at least two same-opening titles, including repeated `Slow Cooker` and `Asian` openings. Rich retrieval must therefore be paired with the P1 anti-cliché rule.

### Experiment 5 — strict ratio contract

Strict prompts improved raw draft adherence substantially (100% at 0% and 100%, 66.7% at 50%). Final resolved adherence was 100%, 33.3%, and 66.7% respectively. The strict 0% arm was rerun with an empty discovery context because production omits discovery when `desired_new <= 0`; under that production-matching harness it stayed favorites-only even when regeneration memory forced fallback reuse. The remaining failures are therefore concentrated at nonzero targets and are not primarily prompt comprehension: they come from regeneration avoidance, limited fallback choices, and a resolver that is not ratio-aware.

### Experiment 1 quantitative metrics

| Arm | Lead-clustered weeks | Unique titles 5/25 | Unique titles 10/50 | Mean consecutive Jaccard | Mean distinct proteins | Mean distinct formats | Mean cuisine spread |
|---|---|---|---|---|---|---|---|
| baseline ratio 0.6, first 5 | 1/5 (20.0%) | 16 (64.0%) | — | 19.4% | 3.4 | 4.4 | 2.8 |
| baseline ratio 1.0, last 5 | 2/5 (40.0%) | 24 (96.0%) | — | 0.0% | 3.8 | 3.8 | 1.6 |
| baseline combined, 10 | 3/10 (30.0%) | 16 (64.0%) | 30 (60.0%) | 9.9% | 3.6 | 4.1 | 2.2 |
| thinking on, 3 | 0/3 (0.0%) | — | — | 0.0% | 4 | 4.67 | 3.33 |

| Arm | Web-grounded new slots | Ratio exact raw/resolved | Schema first-pass | Hard-allergen hits | p50/p95 latency s |
|---|---|---|---|---|---|
| baseline ratio 0.6, first 5 | 25.0% | 60.0%/20.0% | 5/5 (100.0%) | 0 | 23.86/28.71 |
| baseline ratio 1.0, last 5 | 15.0% | 60.0%/20.0% | 5/5 (100.0%) | 0 | 21.60/23.89 |
| baseline combined, 10 | 17.9% | 60.0%/20.0% | 10/10 (100.0%) | 0 | 21.86/28.71 |
| thinking on, 3 | 33.3% | 0.0%/33.3% | 3/3 (100.0%) | 0 | 33.94/37.28 |

Top 10 opening words:

- **baseline ratio 0.6, first 5:** `sheet`×5, `slow`×4, `baked`×4, `spaghetti`×3, `taco`×3, `chicken`×2, `beef`×2, `one-pan`×1, `air`×1
- **baseline ratio 1.0, last 5:** `slow`×4, `sheet`×3, `baked`×3, `beef`×2, `chicken`×2, `taco`×1, `pork`×1, `creamy`×1, `air`×1, `salmon`×1
- **baseline combined, 10:** `sheet`×8, `slow`×8, `baked`×7, `spaghetti`×4, `chicken`×4, `beef`×4, `taco`×4, `one-pan`×2, `air`×2, `pork`×1
- **thinking on, 3:** `sheet`×3, `taco`×2, `chicken`×2, `baked`×2, `beef`×2, `spaghetti`×1, `slow`×1, `honey`×1, `creamy`×1

### Experiment 2 quantitative metrics

| Arm | Lead-clustered weeks | Unique titles 5/25 | Unique titles 10/50 | Mean consecutive Jaccard | Mean distinct proteins | Mean distinct formats | Mean cuisine spread |
|---|---|---|---|---|---|---|---|
| A baseline temp 0.7 | 1/5 (20.0%) | 16 (64.0%) | — | 19.4% | 3.4 | 4.4 | 2.8 |
| B temp 0.85 + presence 0.35 | 2/5 (40.0%) | 15 (60.0%) | — | 19.4% | 3.6 | 3.8 | 3 |
| C temp 0.95 + presence 0.50 + frequency 0.25 | 1/5 (20.0%) | 20 (80.0%) | — | 2.8% | 3.6 | 3.8 | 2.2 |
| D temp 0.85 + presence 0.35 + top-p 0.92 + min-p 0.05 | 0/5 (0.0%) | 17 (68.0%) | — | 10.7% | 3.2 | 4 | 2.6 |

| Arm | Web-grounded new slots | Ratio exact raw/resolved | Schema first-pass | Hard-allergen hits | p50/p95 latency s |
|---|---|---|---|---|---|
| A baseline temp 0.7 | 25.0% | 60.0%/20.0% | 5/5 (100.0%) | 0 | 23.86/28.71 |
| B temp 0.85 + presence 0.35 | 28.6% | 20.0%/20.0% | 5/5 (100.0%) | 0 | 28.65/31.78 |
| C temp 0.95 + presence 0.50 + frequency 0.25 | 26.7% | 20.0%/0.0% | 5/5 (100.0%) | 0 | 31.64/35.69 |
| D temp 0.85 + presence 0.35 + top-p 0.92 + min-p 0.05 | 30.0% | 60.0%/20.0% | 5/5 (100.0%) | 0 | 27.57/32.26 |

Top 10 opening words:

- **A baseline temp 0.7:** `sheet`×5, `slow`×4, `baked`×4, `spaghetti`×3, `taco`×3, `chicken`×2, `beef`×2, `one-pan`×1, `air`×1
- **B temp 0.85 + presence 0.35:** `sheet`×5, `taco`×4, `baked`×4, `spaghetti`×3, `chicken`×2, `slow`×2, `beef`×2, `pork`×1, `one-pan`×1, `creamy`×1
- **C temp 0.95 + presence 0.50 + frequency 0.25:** `sheet`×5, `chicken`×3, `taco`×3, `beef`×3, `baked`×2, `instant`×2, `air`×2, `slow`×1, `spaghetti`×1, `one-pan`×1
- **D temp 0.85 + presence 0.35 + top-p 0.92 + min-p 0.05:** `sheet`×5, `taco`×3, `beef`×3, `baked`×3, `spaghetti`×3, `chicken`×2, `air`×1, `one-pan`×1, `slow`×1, `crispy`×1

### Experiment 3 quantitative metrics

| Arm | Lead-clustered weeks | Unique titles 5/25 | Unique titles 10/50 | Mean consecutive Jaccard | Mean distinct proteins | Mean distinct formats | Mean cuisine spread |
|---|---|---|---|---|---|---|---|
| control reused | 1/5 (20.0%) | 16 (64.0%) | — | 19.4% | 3.4 | 4.4 | 2.8 |
| P1 de-primed + anti-cliché | 0/5 (0.0%) | 20 (80.0%) | — | 0.0% | 4 | 4.2 | 2.6 |
| P2 P1 + rotated palette + shuffled candidates | 1/5 (20.0%) | 19 (76.0%) | — | 0.0% | 3.6 | 4.2 | 2.8 |
| P3 P2 + best sampling (first 5; 10-run novelty shown) | 1/5 (20.0%) | 17 (68.0%) | 29 (58.0%) | 15.3% | 3.6 | 4 | 2.4 |

| Arm | Web-grounded new slots | Ratio exact raw/resolved | Schema first-pass | Hard-allergen hits | p50/p95 latency s |
|---|---|---|---|---|---|
| control reused | 25.0% | 60.0%/20.0% | 5/5 (100.0%) | 0 | 23.86/28.71 |
| P1 de-primed + anti-cliché | 23.1% | 60.0%/20.0% | 5/5 (100.0%) | 0 | 31.96/33.47 |
| P2 P1 + rotated palette + shuffled candidates | 25.0% | 40.0%/0.0% | 5/5 (100.0%) | 0 | 29.37/33.38 |
| P3 P2 + best sampling (first 5; 10-run novelty shown) | 22.2% | 20.0%/20.0% | 5/5 (100.0%) | 0 | 30.14/38.60 |

Top 10 opening words:

- **control reused:** `sheet`×5, `slow`×4, `baked`×4, `spaghetti`×3, `taco`×3, `chicken`×2, `beef`×2, `one-pan`×1, `air`×1
- **P1 de-primed + anti-cliché:** `sheet`×5, `beef`×3, `baked`×3, `creamy`×3, `taco`×2, `chicken`×2, `spaghetti`×2, `slow`×2, `air`×1, `one-pot`×1
- **P2 P1 + rotated palette + shuffled candidates:** `sheet`×4, `taco`×3, `chicken`×3, `slow`×3, `baked`×3, `spaghetti`×2, `creamy`×2, `beef`×2, `one-pan`×1, `air`×1
- **P3 P2 + best sampling (first 5; 10-run novelty shown):** `taco`×4, `spaghetti`×3, `baked`×3, `sheet`×2, `slow`×2, `beef`×2, `savory`×1, `crispy`×1, `roasted`×1, `pan-seared`×1

### Experiment 4 quantitative metrics

| Arm | Lead-clustered weeks | Unique titles 5/25 | Unique titles 10/50 | Mean consecutive Jaccard | Mean distinct proteins | Mean distinct formats | Mean cuisine spread |
|---|---|---|---|---|---|---|---|
| sparse two candidates | 1/4 (25.0%) | 18 (72.0%) | — | 0.0% | 3.5 | 3.75 | 2.5 |
| rich eight candidates | 3/5 (60.0%) | 24 (96.0%) | — | 0.0% | 3.6 | 4 | 2.6 |

| Arm | Web-grounded new slots | Ratio exact raw/resolved | Schema first-pass | Hard-allergen hits | p50/p95 latency s |
|---|---|---|---|---|---|
| sparse two candidates | 20.0% | 50.0%/0.0% | 4/5 (80.0%) | 0 | 34.03/43.58 |
| rich eight candidates | 52.9% | 80.0%/0.0% | 5/5 (100.0%) | 0 | 35.01/35.75 |

Top 10 opening words:

- **sparse two candidates:** `beef`×2, `chicken`×2, `baked`×2, `taco`×2, `spaghetti`×2, `pork`×2, `creamy`×2, `honey`×2, `roasted`×1, `lemon`×1
- **rich eight candidates:** `slow`×3, `chicken`×2, `taco`×2, `cajun`×2, `creamy`×2, `baked`×2, `beef`×2, `honey`×2, `asian`×2, `pan-seared`×1

### Experiment 5 quantitative metrics

| Arm | Lead-clustered weeks | Unique titles 5/25 | Unique titles 10/50 | Mean consecutive Jaccard | Mean distinct proteins | Mean distinct formats | Mean cuisine spread |
|---|---|---|---|---|---|---|---|
| strict 0% new | 1/3 (33.3%) | — | — | 33.9% | 3.67 | 4.33 | 2.67 |
| strict 50% new | 0/3 (0.0%) | — | — | 0.0% | 3.67 | 4 | 2.67 |
| strict 100% new | 0/3 (0.0%) | — | — | 0.0% | 4.33 | 4 | 1.67 |

| Arm | Web-grounded new slots | Ratio exact raw/resolved | Schema first-pass | Hard-allergen hits | p50/p95 latency s |
|---|---|---|---|---|---|
| strict 0% new | — | 100.0%/100.0% | 3/3 (100.0%) | 0 | 16.94/17.62 |
| strict 50% new | 33.3% | 66.7%/33.3% | 3/3 (100.0%) | 0 | 24.06/24.32 |
| strict 100% new | 15.4% | 100.0%/66.7% | 3/3 (100.0%) | 0 | 26.55/29.23 |

Top 10 opening words:

- **strict 0% new:** `taco`×3, `sheet`×3, `baked`×3, `slow`×2, `spaghetti`×2, `chicken`×1, `beef`×1
- **strict 50% new:** `chicken`×2, `taco`×2, `beef`×2, `sheet`×2, `slow`×2, `baked`×2, `spaghetti`×1, `honey`×1, `one-pan`×1
- **strict 100% new:** `honey`×2, `slow`×2, `creamy`×2, `lemon`×2, `chicken`×1, `beef`×1, `baked`×1, `taco`×1, `spaghetti`×1, `sheet`×1

## 4. Real five-week side-by-side outputs

| Sample week | Production baseline (Experiment 1) | Rich combined arm (Experiment 4) |
|---|---|---|
| 1 | Spaghetti and Meatballs<br>Sheet Pan Chicken Fajitas<br>Chicken Broccoli Stir Fry<br>Beef Taco Skillet<br>Slow Cooker Pulled Pork | Chicken Broccoli Stir Fry<br>Taco Night<br>Cajun Pork & Peppers Skillet<br>Creamy Beef Stroganoff<br>Pan-Seared Salmon Bowls |
| 2 | One-Pan Lemon Herb Chicken & Potatoes<br>Baked Mac and Cheese<br>Slow Cooker Italian Sausage & Peppers<br>Chicken Alfredo<br>Air Fryer Pork Tenderloin Bites | Spaghetti and Meatballs<br>Sheet Pan Chicken Fajitas<br>Baked Chicken Parmesan<br>Baked Mac and Cheese<br>Beef Taco Skillet |
| 3 | Sheet Pan Honey Garlic Chicken<br>Taco Night<br>Slow Cooker Pork Chili<br>Baked Salmon with Rice<br>Beef and Mushroom Stroganoff | Slow Cooker Chicken Pozole<br>Penne Arrabbiata with Sausage<br>Honey Garlic Sheet Pan Chicken<br>Cheesy Ground Beef Enchiladas<br>Slow Cooker Pulled Pork |
| 4 | Taco Night<br>Spaghetti and Meatballs<br>Sheet Pan Chicken Fajitas<br>Baked Mac and Cheese<br>Slow Cooker Pulled Pork | Crispy Sheet Pan Chicken Fajitas<br>Slow Cooker Beef Chili<br>Creamy Tomato Pasta Primavera<br>Chicken Alfredo<br>Honey Garlic Salmon Bowl |
| 5 | Taco Night<br>Sheet Pan Lemon Herb Chicken & Potatoes<br>Spaghetti and Meatballs<br>Sheet Pan Chicken Fajitas<br>Baked Mac and Cheese | Asian Chicken Broccoli Stir Fry<br>Taco Night<br>Cajun Pork Skillet<br>Beef and Mushroom Stroganoff<br>Asian Salmon Stir Fry |

These are final resolved outputs, not hand-written examples. The rich arm is the best cross-regeneration combined arm, not an unconditional winner: its titles are visibly more varied and grounded, but repeated openings remain visible.

## 5. Exact recommendations for PLANNER-1

| Area | Recommended production value / design | Evidence |
|---|---|---|
| Cuisine label | Rename `American Classics` → `American` | P1 de-priming + anti-cliché reached 0% lead clustering and 80% uniqueness; label removal was bundled with the wording rule, not independently isolated |
| Anti-cliché prompt | Adopt the tested rule verbatim: `Never start two dinner titles in the same week with the same opening word; avoid filler adjectives like Classic, Easy, Quick, Simple, Homemade; vary formats across the week—skillet, bowl/stir-fry, roasted/sheet-pan, soup/stew, pasta/noodle, tacos/wraps.` | Best within-week anti-repetition result |
| Sampling for local `llama.cpp` | `temperature=0.85`, `presence_penalty=0.35`, `frequency_penalty=0` / omitted, `top_p=0.92`, optional `min_p=0.05` | Arm D: 0% lead clustering, 68% uniqueness, 100% schema valid, 27.57s median |
| Sampling portability | Treat `min_p` as a `llama.cpp`-only `extra_body` option behind capability/configuration detection. `temperature`, `presence_penalty`, and `top_p` are standard OpenAI-compatible chat controls; cloud compatibility was not live-tested in QA-3. If `min_p` cannot be optional, use Arm C (`temperature=0.95`, `presence_penalty=0.50`, `frequency_penalty=0.25`) only after accepting its higher latency and weaker ratio adherence. | All 15 nonbaseline sampling calls were schema-valid locally; no cloud endpoint was contacted |
| Rotated palette | Do **not** adopt the tested soft final-prompt palette as written. Use rotating cuisine/format lanes only to diversify Stage 2 retrieval queries or candidate interleaving. | P2/P3 were worse than P1 on lead clustering, uniqueness, and/or overlap |
| Stage 2 discovery | When `desired_new >= 3`, run 4 concurrent cuisine/protein/deal-split queries and target roughly 8 scraped candidates, while preserving the existing 5s search / 8s total ceiling. | Rich vs. sparse pool: 52.9% vs. 20.0% grounding, 80% vs. 50% raw ratio adherence, 100% vs. 80% schema validity; valid-slot title uniqueness 96% vs. 90% |
| Candidate ordering | Shuffle/interleave candidates per regeneration. This remains plausible but is not independently proven because it was bundled into P2/P3. | P2 alone did not beat P1 |
| Ratio rounding | Replace Python banker's rounding with weighted probabilistic rounding for fractional targets, then state the exact integer split in the prompt (e.g. exactly 2 favorites + 3 new or exactly 3 favorites + 2 new). | 50% raw exactness was only 66.7% even with explicit strict wording |
| Ratio enforcement | Make the resolver ratio-aware. Keep the production behavior of skipping discovery at 0%; at 100%, do not fall back to favorites unless allergen/safety exhaustion truly leaves no valid new meal. Rebalance or revalidate counts after duplicate/avoidance rejection. | Raw vs. resolved exactness gaps: 66.7%→33.3% at strict 50% and 100%→66.7% at strict 100%; corrected strict 0% stayed 100%→100% |
| Truncation reliability | Trim weekly prompt bulk or increase the lineup token budget modestly, and record finish/truncation state when available. | One sparse-pool call ended mid-JSON (`EOF while parsing a list`) |
| Thinking mode | Keep thinking disabled for production parity. Thinking-on was slower and only three runs. | 33.94s vs. 21.86s median; insufficient evidence of benefit |

## 6. Quality gates

| Gate | Result |
|---|---|
| Backend `ruff check .` / `ruff format --check .` / `mypy app` | pass |
| Backend offline `pytest -q` | 435 passed |
| Frontend `gen:api-types` / `lint` / `typecheck` / `test` / `build` | pass; 155 vitest tests passed |
| Extension `lint` / `typecheck` / `test` / `build` | pass; 14 vitest tests passed |
| Offline `scripts/run_e2e.sh` | 31/31 Playwright tests passed with `--workers=2` |

E2E environment note: unrelated preexisting local services occupied the default API and database ports, so the same offline stack was run on nonstandard local ports. An initial unconstrained local run used 24 browser workers and exhausted the default SQLAlchemy pool; rerunning through `scripts/run_e2e.sh --workers=2`, matching CI shape, passed cleanly. No test or application file was changed to produce the final result.

## 7. Reproduction

From `backend/`, with endpoint variables set externally:

```bash
python -m scripts.variety_bench_llm --output /tmp/qa3-variety-bench.json
```

The script is opt-in only. It is not collected by pytest, not wired into CI, and writes no repository files. Temporary JSON output from this run was not committed.
