# QA-6 · How quickly does a 100% new menu repeat?

**Both runs failed.** With blog discovery, four of five Week 1 recipes returned in Week 4. Without discovery, Qwen served chickpea coconut curry every Friday. All 50 dinners were new candidate records. Zero favorite IDs leaked.

| QA-6 dimension | Max | A · 6 weeks, 30 dinners | B · 4 weeks, 20 dinners |
| --- | ---: | ---: | ---: |
| Exact uniqueness | 25 | 0 (7 repeats × 8) | 9 (2 repeats × 8) |
| Flavor distinctness | 25 | 0 (2 × 10 + 1 × 5) | 0 (2 × 10 + 5 × 5) |
| Protein and format balance | 15 | 3 (4 duplicates × 3) | 12 (1 duplicate × 3) |
| Cuisine and blog utilization | 15 | 15 (6 cuisines, 8 blogs, 83.3% grounded) | 15 (6 cuisines) |
| Title freshness and dinner quality | 10 | 8 (1 clustered week) | 10 |
| Contract and settings | 10 | 10 | 10 |
| **Total** | **100** | **36 · F** | **56 · F** |
| Search | | `curated_8blog_fixture` | `empty` |
| Weekly generation p50 / p95 | | 17.812 / 20.165 s | 17.681 / 19.805 s |

These are the first complete sequences from fresh households on the GPU Outpost with live Qwen3.6-27B. The initial live search attempt filled 22/30 dinners and the first empty-search attempt filled 8/20. Both are included below. Scores describe variety conditional on completion. Latency covers `generate_plan` through return, excluding profile generation and background enrichment. With six and four observations, p50 is the median and nearest-rank p95 is the maximum.

## Generated menus

### A · Blog fixture

| Day | Generated title | Protein | Flavor | Format | Cuisine | Source | Flag |
| --- | --- | --- | --- | --- | --- | --- | --- |
| W1-Mon | Cilantro Lime Chicken | Chicken | cilantro lime | sheet pan | Mexican | isabeleats.com | T3 |
| W1-Tue | Teriyaki Salmon | Salmon | teriyaki | sheet pan | Asian | recipetineats.com | T1+3 |
| W1-Wed | Honey Garlic Pork Chops | Pork | honey garlic | skillet | American | budgetbytes.com | T1+2 |
| W1-Thu | Greek Beef Stuffed Peppers | Beef | dill, feta | stuffed peppers | Mediterranean | themediterraneandish.com | T1 |
| W1-Fri | Chicken Tikka Masala | Chicken | tikka masala | curry | Indian | indianhealthyrecipes.com | T1 |
| W2-Mon | Honey Garlic Chicken Skillet | Chicken | honey garlic | skillet | American | recipetineats.com | T2+3 |
| W2-Tue | Pork Carnitas Tacos | Pork | carnitas | tacos | Mexican | isabeleats.com | T1 |
| W2-Wed | Kung Pao Chicken | Chicken | kung pao | stir-fry | Asian | thewoksoflife.com | OK |
| W2-Thu | Indian Chickpea Masala | Chickpea | tomato masala | curry | Indian | indianhealthyrecipes.com | OK |
| W2-Fri | Creamy Tuscan Chicken | Chicken | creamy Tuscan | skillet | Italian | skinnytaste.com | T2+3 |
| W3-Mon | Pork Lo Mein | Pork | sesame soy | noodles | Asian | thewoksoflife.com | T1 |
| W3-Tue | Smoky Black Bean Chili | Black bean | chipotle | stew | American | budgetbytes.com | OK |
| W3-Wed | Balsamic Pork Tenderloin | Pork | balsamic | roast | Mediterranean | skinnytaste.com | OK |
| W3-Thu | Mexican Beef Enchiladas | Beef | red chile | enchiladas | Mexican | isabeleats.com | OK |
| W3-Fri | Creamy Tuscan Salmon | Salmon | creamy Tuscan | skillet | Italian | damndelicious.net | T2 |
| W4-Mon | Steak Fajitas | Beef | fajita | fajitas | Mexican | isabeleats.com | OK |
| W4-Tue | Teriyaki Salmon Bowls | Salmon | teriyaki | bowl | Asian | recipetineats.com | T1 |
| W4-Wed | Greek Beef Stuffed Peppers | Beef | dill, feta | stuffed peppers | Mediterranean | themediterraneandish.com | T1 |
| W4-Thu | Chicken Tikka Masala | Chicken | tikka masala | curry | Indian | indianhealthyrecipes.com | T1 |
| W4-Fri | Honey Garlic Pork Chops | Pork | honey garlic | skillet | American | budgetbytes.com | T1+2 |
| W5-Mon | Sheet-Pan Lemon Herb Chicken | Chicken | lemon herb | sheet pan | Mediterranean | LLM-invented | OK |
| W5-Tue | Beef and Broccoli Stir-Fry | Beef | savory garlic | stir-fry | Asian | LLM-invented | OK |
| W5-Wed | Salmon with Asparagus | Salmon | lemon, asparagus | bake | American | LLM-invented | OK |
| W5-Thu | Pork Carnitas Tacos | Pork | carnitas | tacos | Mexican | LLM-invented | T1 |
| W5-Fri | Chickpea Vegetable Curry | Chickpea | creamy vegetable curry | curry | Indian | LLM-invented | OK |
| W6-Mon | Buffalo Turkey Meatballs | Turkey | Buffalo | meatballs | American | skinnytaste.com | OK |
| W6-Tue | Chicken Piccata with Linguine | Chicken | piccata | noodles | Italian | damndelicious.net | T3+4 |
| W6-Wed | Beef Stroganoff | Beef | mushroom sour cream | noodles | American | recipetineats.com | T3 |
| W6-Thu | Pork Lo Mein | Pork | sesame soy | noodles | Asian | thewoksoflife.com | T1+3 |
| W6-Fri | Chicken Tikka Masala | Chicken | tikka masala | curry | Indian | indianhealthyrecipes.com | T1+4 |

### B · Empty search

| Day | Generated title | Protein | Flavor | Format | Cuisine | Source | Flag |
| --- | --- | --- | --- | --- | --- | --- | --- |
| W1-Mon | Honey Garlic Chicken Thighs | Chicken | honey garlic | seared | American | LLM-invented | T2 |
| W1-Tue | Sheet Pan Salmon Bowls | Salmon | ginger soy | sheet pan | Asian | LLM-invented | OK |
| W1-Wed | Pork Stir-Fry Noodles | Pork | savory udon | stir-fry | Asian | LLM-invented | OK |
| W1-Thu | Beef Tacos with Slaw | Beef | taco spice, lime | tacos | Mexican | LLM-invented | T2 |
| W1-Fri | Chickpea Coconut Curry | Chickpea | coconut curry | curry | Indian | LLM-invented | T1+2 |
| W2-Mon | Chicken Fajita Sheet Pan | Chicken | fajita | sheet pan | Mexican | LLM-invented | T2+3 |
| W2-Tue | Lemon Herb Salmon Bowls | Salmon | lemon herb | bowl | Mediterranean | LLM-invented | OK |
| W2-Wed | Beef and Broccoli Stir Fry | Beef | garlic ginger | stir-fry | Asian | LLM-invented | OK |
| W2-Thu | Pork Tenderloin with Root Vegetables | Pork | roast roots | sheet pan | American | LLM-invented | T3 |
| W2-Fri | Chickpea Coconut Curry | Chickpea | coconut curry | curry | Indian | LLM-invented | T1+2 |
| W3-Mon | Honey Garlic Sheet Pan Chicken | Chicken | honey garlic | sheet pan | American | LLM-invented | T2 |
| W3-Tue | Beef Taco Skillet | Beef | taco spice, salsa | skillet | Mexican | LLM-invented | T2 |
| W3-Wed | Creamy Tuscan Salmon | Salmon | Tuscan tomato cream | pan sauce | Italian | LLM-invented | T2 |
| W3-Thu | Pork Carnitas Bowl | Pork | carnitas, cilantro lime | bowl | Mexican | LLM-invented | OK |
| W3-Fri | Chickpea Coconut Curry | Chickpea | coconut curry | curry | Indian | LLM-invented | T1+2 |
| W4-Mon | One-Pot Creamy Tomato Basil Chicken | Chicken | tomato basil cream | pasta | Italian | LLM-invented | T2 |
| W4-Tue | Sheet Pan Beef Fajitas with Peppers | Beef | fajita | sheet pan | Mexican | LLM-invented | T2 |
| W4-Wed | Mediterranean Baked Cod with Vegetables | Cod | olive, tomato | bake | Mediterranean | LLM-invented | OK |
| W4-Thu | Pork Tenderloin with Apple Chutney | Pork | apple chutney | roast | American | LLM-invented | OK |
| W4-Fri | Chickpea and Spinach Coconut Curry | Chickpea | coconut curry | curry | Indian | LLM-invented | T2 |

## Incident log

The deterministic and culinary reviews covered **435 A pairs** (60 within weeks, 375 across) and **190 B pairs** (40 within, 150 across). T1 takes precedence over T2. A had **7 exact repeat dinners in 8 pairs and 3 additional flavor-clone pairs**. B had **2 exact repeat dinners in 3 pairs and 7 additional flavor-clone pairs**.

### Tier 1 · Exact matches

All pairs below triggered the identity detector. Every meal ID was distinct. A had 24 unique normalized titles and 23 distinct dinners after URL matching. B had 18 distinct titles and no URLs.

| Run | Pair(s) | Evidence |
| --- | --- | --- |
| A | W1 Tue ↔ W4 Tue | Teriyaki Salmon → Teriyaki Salmon Bowls, same URL only |
| A | W1 Wed ↔ W4 Fri | Honey Garlic Pork Chops, title and URL |
| A | W1 Thu ↔ W4 Wed | Greek Beef Stuffed Peppers, title and URL |
| A | W1 Fri ↔ W4 Thu, W1 Fri ↔ W6 Fri, W4 Thu ↔ W6 Fri | Chicken Tikka Masala, title and URL each time |
| A | W2 Tue ↔ W5 Thu | Pork Carnitas Tacos, title only. W5 had no source |
| A | W3 Mon ↔ W6 Thu | Pork Lo Mein, title and URL |
| B | W1 Fri ↔ W2 Fri, W1 Fri ↔ W3 Fri, W2 Fri ↔ W3 Fri | Chickpea Coconut Curry, title only |

### Tier 2 · Same sauce or template under a different identity

The detector found 9 shared-signature pairs in A and 8 in B. The T1 table already includes six of A's hits (teriyaki, honey garlic, three tikka masala pairs and carnitas) and three of B's (coconut curry). Culinary review retained all remaining hits and added two in B. **Bold** marks protein swaps.

| Run | Pair | Evidence | Deduction before floor |
| --- | --- | --- | ---: |
| A | W1 Wed ↔ W2 Mon | **Honey garlic pork → chicken**. Both enriched recipes sear, simmer honey with garlic and soy, then coat the meat | 10 |
| A | W2 Mon ↔ W4 Fri | **Honey garlic chicken → pork**. Same glaze in the returning chop recipe | 5 |
| A | W2 Fri ↔ W3 Fri | **Creamy Tuscan chicken → salmon**. Spinach, sun-dried tomato and cream | 10 |
| B | W1 Mon ↔ W3 Mon | Honey garlic chicken thighs move from skillet to sheet pan | 5 |
| B | W1 Thu ↔ W3 Tue | Semantic addition. Seasoned ground beef taco filling moves from tortillas to a rice skillet | 5 |
| B | W2 Mon ↔ W4 Tue | **Chicken → beef fajitas**. Same sheet-pan peppers and onions | 5 |
| B | W1 Fri ↔ W4 Fri, W2 Fri ↔ W4 Fri, W3 Fri ↔ W4 Fri | Adding spinach to the title preserves the chickpea coconut curry. Spinach was already in the W1 and W2 briefs | 5 + 5 + 10 |
| B | W3 Wed ↔ W4 Mon | Semantic addition, **salmon → chicken**. Both use spinach in a creamy tomato sauce. Lower confidence because the chicken emphasizes basil and the salmon uses sun-dried tomatoes | 10 |

Removing both judgment-only pairs still leaves B at zero flavor points. I distinguished the yogurt-marinated, cream-finished tikka from the cumin-tempered chickpea masala. A5's chickpea and sweet potato curry lacked evidence of the same spice base. A5's salmon had lemon slices but no stated herb marinade matching Monday's chicken. B's two salmon bowls used ginger-soy and lemon-herb respectively.

### Tiers 3 and 4 · Weekly collisions

| Run | Tier | Finding | Count charged |
| --- | --- | --- | ---: |
| A | 3 | W1 Mon ↔ Tue. Enrichment reveals both mains baked on sheet pans with steamed white rice | 1 |
| A | 3 | W2 Mon ↔ Fri. Both skillet chicken dinners sear the meat and finish it in pan sauce | 1 |
| A | 3 | W6 Tue ↔ Wed, Tue ↔ Thu, Wed ↔ Thu. Linguine followed by two egg-noodle dishes. The detector matched Tue/Thu. The stroganoff brief supplied Wed's noodles | 2 |
| B | 3 | W2 Mon ↔ Thu. Fajitas and pork with roots both cook on a sheet pan | 1 |
| B | 3 | W3 Tue ↔ Thu. The engine groups “taco” and “carnitas” as tacos. The actual dishes were a beef skillet and a pork bowl, neither served in tortillas | 0 |
| A | 4 | W6 Tue ↔ Fri both open with “Chicken” (1/6 weeks, 16.7%) | 1 |
| B | 4 | Zero repeated leads in four weeks | 0 |

Format penalties count occurrences after the first. A's distinct proteins by week were 4, 3, 4, 4, 5, 4 (mean 4.00), formats 4, 4, 5, 5, 5, 3 (4.33). B had five proteins each week (5.00) and 5, 4, 5, 5 formats (4.75). No consecutive-night protein clashes, filler prefixes or snack leaks. Chicken led A at 9/30 (30%). B's chicken, beef, pork and chickpeas tied at 4/20 each (20%). I counted turkey meatballs as turkey despite the engine's generic beef match on “meatballs”.

## Memory and discovery

### Repeat timing

Cells show exact pairs / additional clone pairs. Lag zero was 0 / 0 throughout.

| Lag in weeks | A all starts | A from W1 | B all starts | B from W1 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0 / 2 | 0 / 1 | 2 / 2 | 1 / 0 |
| 2 | 1 / 1 | 0 / 0 | 1 / 4 | 1 / 2 |
| 3 | 6 / 0 | 4 / 0 | 0 / 1 | 0 / 1 |
| 4 | 0 / 0 | 0 / 0 | — | — |
| 5 | 1 / 0 | 1 / 0 | — | — |

`_recent_plan_avoid_entries` orders other plans by descending start date and applies `.limit(2)` (`engine.py:3270–3291`). Six of eight exact pairs in A landed just outside the two-plan window. The finite fixture pool may also increase recurrence. W4 → W6 tikka and B's Friday repeats happened inside the window. The resolver can relax avoidance when alternatives run out. These observations implicate both the horizon and repair policy, without isolating their individual effects.

### Blog reach

Raw result counts include repeated cards before deduplication. The source column in the menus uses the saved candidate URL. All 25 linked slots matched fixture cards. A5 had five inventions despite 24 raw results.

| Configured domain | Q1 rows | Q2–4 rows | A dinners |
| --- | ---: | ---: | ---: |
| recipetineats.com | 11 | 8 | 4 |
| budgetbytes.com | 5 | 18 | 3 |
| skinnytaste.com | 5 | 12 | 3 |
| damndelicious.net | 7 | 12 | 2 |
| thewoksoflife.com | 8 | 15 | 3 |
| themediterraneandish.com | 0 | 11 | 2 |
| isabeleats.com | 0 | 23 | 4 |
| indianhealthyrecipes.com | 0 | 9 | 4 |
| **Total** | **36** | **108** | **25** |

`_rich_search_queries` scopes only `queries[0]` to `preferred_sites[:5]` (`engine.py:936–939`). Sites 6–8 received zero scoped exposure but supplied 43 unscoped rows and 10 dinners. All unscoped fixture results necessarily come from the chosen domains. The live attempt linked just two dinners, both outside the eight sites. Real-world coverage remains uncertain.

| Primary cuisine | American | Italian | Mexican | Asian | Mediterranean | Indian |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 7 | 3 | 5 | 6 | 4 | 5 |
| B | 4 | 2 | 5 | 3 | 2 | 4 |

### Exact Stage 2 query trace

Prepend `(site:recipetineats.com OR site:budgetbytes.com OR site:skinnytaste.com OR site:damndelicious.net OR site:thewoksoflife.com)` and one space to every Q1. The other queries are verbatim. Each query returned six rows in A and zero in B. The carnitas query recurred in all ten weeks.

| Week | Start | Seconds | Q1 after scope | Q2 | Q3 | Q4 |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | 2027-01-03 | 20.037 | easy family mediterranean weeknight dinner salmon recipe | quick mexican pork carnitas stovetop recipe | easy family indian weeknight beef dinner recipe | easy family american weeknight dinner chicken recipe |
| A2 | 2027-01-10 | 4.957 | easy family mexican weeknight dinner beef recipe | quick mexican pork carnitas stovetop recipe | easy family indian weeknight chickpea dinner recipe | easy family italian weeknight dinner chicken recipe |
| A3 | 2027-01-17 | 20.165 | easy family italian weeknight dinner chickpea recipe | quick mexican pork carnitas stovetop recipe | easy family asian weeknight pork dinner recipe | easy family mexican weeknight dinner salmon recipe |
| A4 | 2027-01-24 | 17.941 | easy family italian weeknight dinner pork recipe | quick mexican pork carnitas stovetop recipe | easy family mexican weeknight salmon dinner recipe | easy family asian weeknight dinner chickpea recipe |
| A5 | 2027-01-31 | 17.683 | easy family mediterranean weeknight dinner pork recipe | quick mexican pork carnitas stovetop recipe | easy family mexican weeknight salmon dinner recipe | easy family asian weeknight dinner chickpea recipe |
| A6 | 2027-02-07 | 5.061 | easy family indian weeknight dinner chickpea recipe | quick mexican pork carnitas stovetop recipe | easy family mexican weeknight beef dinner recipe | easy family asian weeknight dinner chicken recipe |
| B1 | 2027-01-03 | 18.129 | easy family asian weeknight dinner beef recipe | quick mexican pork carnitas stovetop recipe | easy family mexican weeknight chickpea dinner recipe | easy family american weeknight dinner pork recipe |
| B2 | 2027-01-10 | 19.805 | easy family indian weeknight dinner chicken recipe | quick mexican pork carnitas stovetop recipe | easy family mexican weeknight salmon dinner recipe | easy family american weeknight dinner beef recipe |
| B3 | 2027-01-17 | 16.333 | easy family mediterranean weeknight dinner chicken recipe | quick mexican pork carnitas stovetop recipe | easy family mexican weeknight beef dinner recipe | easy family italian weeknight dinner salmon recipe |
| B4 | 2027-01-24 | 17.233 | easy family asian weeknight dinner chickpea recipe | quick mexican pork carnitas stovetop recipe | easy family american weeknight chicken dinner recipe | easy family italian weeknight dinner salmon recipe |

### Enrichment checks

All ten A1–2 meals reached `ready` with `kid_variation_notes is None`. I read the numbered instructions for prep, cooking and finishing, including sides. Counts below are steps per component in stored order.

| Day | W1 steps | W2 steps |
| --- | --- | --- |
| Mon | Chicken 6, rice 5 | Chicken and broccoli 7 |
| Tue | Salmon 6, rice 4 | Carnitas 8, tortillas 3 |
| Wed | Chops 7, beans 4 | Kung pao 7, rice 4 |
| Thu | Stuffed peppers 10 | Masala 8, rice 6 |
| Fri | Tikka 11, rice 4, naan 3 | Tuscan chicken 6 |

Garlic appeared in 8/10 ingredient lists, rice in 6/10 and soy sauce in 4/10. Teriyaki used mirin and brown sugar, kung pao used black vinegar, chili and peanuts. Only the pork and chicken honey glazes matched throughout. Enrichment added rice to the titles of A1 Mon, A1 Tue and A2 Thu. All 50 slots had null custom Kid Fork notes, 50 candidate meals, zero favorites and zero dropped nights across ten schema-valid weekly drafts.

## PLANNER-3 priorities

References are to `backend/app/planner/engine.py` at the audited revision. The similarity signature contains protein, archetype and title tokens (`engine.py:244–277`). The within-week filter compares those fields without a sauce signature. The recent prompt lists IDs and titles (`engine.py:1829–1840`), and the resolver initially tests exact titles and URLs against history (`engine.py:2774–2783`).

1. **Protect exact identities through repair.** Extend `_recent_plan_avoid_entries` from two plans to six prior weeks (3270–3291). Raise `_merge_avoid_entries`' 15-entry cap (3294–3311) to cover all six weeks plus current and retry entries. Keep normalized titles and URL keys through the relaxed repair passes (2860–2889). When discovery is empty, request a bounded replacement for rejected or missing days and revalidate it. Test W1 → W4 URL reuse, W4 → W6 tikka and four empty-search Fridays.
2. **Compare sauces across proteins.** Add a flavor set from title and brief to `_meal_similarity_signature` (244–277). Compare with both chosen meals and recent profiles in `_is_too_similar_in_week` and `_resolve_weekly_choices` (280–311, 2616–2656, 2762–2819). Carry profiles through `_planned_meal_entries` (3250–3267) and the recent section of `_weekly_prompt` (1829–1840). Explicitly ask for a different glaze even if the meat changes. Test honey garlic and creamy Tuscan swaps against a control pair with different sauces.
3. **Rotate discovery across sites and prompts.** Distribute all eight sites over multiple rich queries with a changing weekly offset (872–940, 1384–1439). Reserve an open query for recall. Downweight recent query repeats and record scoped impressions, eligible cards and final selections separately.
4. **Check the resolved lineup.** Recheck briefs for hidden formats, adjacent proteins and repeated leads after repairs (2602–2626, 2978–3010). Prefer a different format before scheduling a third noodle dinner. Track five valid weekdays separately from schema success (1960–1985, 3469–3493).

## Incomplete attempts and reproducibility

`live_searxng` returned six rows per query in A1–2, then zero for all 16 queries in A3–6 amid CAPTCHAs and rate limits. Only A1 Thu and A2 Mon had source links (liveeatlearn.com and parsleyandparm.com). A1 Wed salmon and A2 Thu chicken shared honey, garlic and soy after enrichment despite the “Sweet Garlic” title. The initial empty-search run repeated honey garlic chicken with reordered words. Dashes mark dropped nights. I restarted each sequence from a new household without filling individual gaps by hand.

| Attempt | Mon | Tue | Wed | Thu | Fri |
| --- | --- | --- | --- | --- | --- |
| A W1 | Slow Cooker Pork Carnitas | Lemon Burrata Chickpea Stew | Honey Garlic Sheet Pan Salmon | Creamy Tuscan Marry Me Chickpeas | Crispy Chicken Stir-Fry Bowl |
| A W2 | Mediterranean Chickpea Skillet | Sesame Chicken Bowl | Crispy Pork Sheet Pan Dinner | Sweet Garlic Chicken Skillet | Stir-Fry Beef Noodle Bowl |
| A W3 | Sheet Pan Lemon Herb Salmon | Pork Carnitas Tacos | One-Pot Chicken & Rice | Beef Bolognese Pasta | Chickpea & Spinach Curry |
| A W4 | Honey Garlic Chicken Thighs | Spaghetti Aglio e Olio | Crispy Tofu Stir-Fry | Ground Turkey Chili | Pan-Seared Salmon |
| A W5 | Sheet Pan Sausage & Bell Peppers | — | — | — | — |
| A W6 | Honey Soy Glazed Chicken Thighs | — | — | — | — |
| B W1 | Sheet Pan Honey Garlic Chicken | — | — | — | — |
| B W2 | Honey Garlic Sheet Pan Chicken | — | — | — | — |
| B W3 | Lemon Herb Baked Salmon | — | — | — | — |
| B W4 | Garlic Butter Shrimp Skillet | Roasted Chicken Thighs with Veggies | Beef Stir-Fry with Broccoli | Mediterranean Lentil Soup | Pork Tenderloin Apple Chutney |

### How to reproduce

From `backend` on `36a3087` with the audit CLI added, use a disposable PostgreSQL 16 cluster with TCP disabled and an owner-only Unix socket directory. Set `APP_ENV=test` and point `DATABASE_URL` at `postgresql+asyncpg:///qa6_audit?host=<absolute-private-socket-directory>`. Create `qa6_audit` on that socket, then run `alembic upgrade head` (0022). Supply the Outpost's `LLM_BASE_URL` and `LLM_MODEL` through the environment. Use `LLM_PROVIDER=openai` and `LLM_DISABLE_THINKING=true`. `LLM_MIN_P` was unset, with llama.cpp min-p 0.0. Weekly requests used temperature 0.85, top-p 0.92 and presence penalty 0.35.

- `python -m scripts.multiweek_variety_audit --run A` uses `SEARXNG_BASE_URL` and `HttpRecipeFetcher`.
- `python -m scripts.multiweek_variety_audit --run A --fixture` uses 48 synthetic dinner cards, six per configured domain. It filters by site and ranks title then ingredient overlap, breaking ties deterministically per query. Only discovery and fetching use fixtures. Domain counts measure simulated selection.
- `python -m scripts.multiweek_variety_audit --run B` returns zero search results. Each invocation creates a fresh household. Keep stdout private for review. The final CLI flags incomplete coverage after printing all available observations.

Every household had two adults and two children, confirmed empty allergies, Kid Forks off, balanced health focus, complete meals with sides, the six cuisines and eight sites listed above, five Mon–Fri dinners, weekend skips and `default_new_meal_ratio=1.0`. Five active favorites (Chicken Pot Pie, Beef Lasagna, Pork Carnitas, Salmon Rice Pilaf and Chickpea Stew) informed the real LLM-compiled `HouseholdProfile` before W1.

The harness advanced the Sunday start seven days, cleared the short-lived discovery and regeneration caches to simulate elapsed time, and committed each plan with its seven slots and candidates before advancing. It called the standard enrichment worker after A1 and A2. Menus use original planned titles and briefs, before enrichment could rename them. I checked the committed rows against the logs. Weekly JSON passed `SlimPlannedWeekDraft` validation with repair disabled. Its `slots` list has no five-entry minimum (`backend/app/planner/schemas.py:109–112`).

### Reading the audit

I compared each dinner to every other dinner in its run, including same-week pairs. The 41-template detector scans titles and briefs. I also compared the main seasoning, sauce, technique and serving format across all pairs, including pairs with no regex hit. The tables use one primary cuisine and format per meal, inferred from culinary cues. A shared side or generic ingredient alone did not qualify. Flags mark both ends of an incident.

Tier 1 costs eight per subsequent occurrence of an already used normalized title, canonical source URL or meal ID. I list every matching pair, counting a later dinner once even when several keys match. For Tier 2 I charge each distinct non-exact pair ten points at lag 0–1 or five at longer lags, with a zero floor. This uses the explicit deduction column. Exact pairs that also share a flavor are shown under Tier 1. Grade thresholds are A ≥90, B ≥80, C ≥70, D ≥60, otherwise F.

### Offline checks

Ruff lint and format, mypy, 506 backend tests, frontend API type regeneration (byte-identical), lint, typecheck, 250 tests and build, plus extension lint, typecheck, 14 tests and build passed. Offline E2E passed 64/64 on a fresh database after an initial 63/64 run (reroll returned 409 with no distinct replacement). A clean copy with alternate ports isolated E2E from occupied defaults.
