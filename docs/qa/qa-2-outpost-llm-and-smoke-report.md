# QA-2 — Outpost Live LLM & Full-App Smoke Audit Report

**Type:** report-only. No application code under `backend/app/` or `frontend/src/` was changed.
**Deliverables:** `backend/scripts/stress_test_llm.py` (opt-in CLI) and this report.
**Sanitization:** endpoints, hostnames, credentials and private URLs are omitted on purpose.

## 1. Environment

| Item | Value |
|---|---|
| Model | `Qwen3.6-27B-MTP-GGUF:Q4_K_XL` served by a local `llama.cpp` OpenAI-compatible server |
| Structured output | native `json_schema` on every call (no `json_object` fallback was triggered) |
| Database | throwaway PostgreSQL 16 container, migrated to Alembic head, destroyed after the audit |
| Backend | FastAPI with `LLM_PROVIDER=openai`; stub flyer, image and cart providers; throwaway local SearXNG |
| Frontend | local Vite dev server |
| Browser | Playwright-driven Chromium, 1366×900 desktop and 390×844 mobile |
| Production | not contacted at any point (no production database, site or API) |

### Gate status

| Gate | Result |
|---|---|
| Backend `ruff check .` / `ruff format --check .` / `mypy app` | pass |
| Backend `pytest -q` (offline, stub adapters) | 326 passed |
| Frontend `lint` / `typecheck` / `test` / `build` | pass (126 tests) |
| Extension `lint` / `typecheck` / `test` / `build` | pass (14 tests) |
| Frontend `gen:api-types` | not run: no backend schema changed |
| Offline Playwright `e2e` | **skipped: QA-1 is not merged, so no `e2e` suite exists on `main`** |

`stress_test_llm.py` is not collected by pytest and is not wired into CI.

## 2. Live LLM stress results (Scenarios A–F)

The harness was run twice end to end (14 calls each). All calls use first-pass validation with
`repair=False`. Targets are the planner's own: 15 s for a weekly lineup, 10 s for a reroll.

| Scenario | Calls per run | Run 1 min / median / max (s) | Run 2 min / median / max (s) | First-pass valid | Within target |
|---|---|---|---|---|---|
| A — standard family, 3 consecutive weeks | 3 | 21.86 / 22.88 / 25.41 | 21.16 / 22.17 / 23.42 | 6/6 | 0/6 |
| B — peanut (hard) + milk (soft) allergies | 1 | 26.13 | 22.65 | 2/2 | 0/2 |
| C — kid forks off, 3 dinners, 60% new | 1 | 18.86 | 16.52 | 2/2 | 0/2 |
| D — limited appliances + schedule | 1 | 20.98 | 20.11 | 2/2 | 0/2 |
| E — rerolls (`any`, `favorite`, `new`, `deal_focused`) | 4 | 3.62 / 6.46 / 8.29 | 4.40 / 5.90 / 8.34 | 8/8 | 8/8 |
| F — enrichment, 4 inputs | 4 | 23.19 / 27.73 / 38.96 | 22.44 / 27.97 / 40.87 | 8/8 | n/a |

**First-pass JSON success rate: 28/28 (100%).** No repair, retry or format fallback was needed.

### Three-regeneration variety (Scenario A)

Each run feeds the previous week in as the plan to avoid.

| Metric | Run 1 | Run 2 |
|---|---|---|
| Distinct titles across 15 slots | 10 | 12 |
| Overlap week 1 vs week 2 | 0 | 0 |
| Overlap week 2 vs week 3 | 0 | 0 |
| Overlap week 1 vs week 3 | 5 of 5 | 3 of 5 |

Adjacent weeks never repeat, but the model swings back to the week before last. In run 1, week 3
was the same five meals as week 1.

### Scenario checks

| Scenario | Check | Result |
|---|---|---|
| A–D | Exact requested days returned, no invalid meal ids, descriptions ≤ 120 chars, none start with a cooking verb | pass in all 12 weekly calls |
| A | Kid notes with kid forks enabled | absent in 5 of 6 weeks |
| B | Peanut never mentioned; disliked foods never mentioned | pass in both runs |
| B | Dairy meal carries a swap note for the milk-allergic child | **fail in both runs** (0 of 2) |
| C | Exactly 3 dinners, 2 new, no kid notes | pass in both runs |
| D | No unowned-appliance meals; Tuesday ≤ 25 active minutes; Wednesday slow cooker; Thursday untouched | pass in both runs |
| D | Pre-prep notes only on long or slow-cooker meals | fail in run 2 (notes on a 25-minute and a 40-minute meal) |
| E | Distinct from the week, mode respected, has a matched deal | pass in 8 of 8 |
| F | One-sentence description, numbered steps, cook duration, heat/oven temperature, USDA internal temperature, kid variation | pass in 8 of 8 |
| F | Every ingredient has a quantity | 1 missing (run 1, breakfast casserole); 2 missing (run 2, scraped chicken) |

### Verbatim excerpts — good

Appetizing, short description (Scenario D):

> Dump-and-go chicken soup with beans, corn and crispy tortilla strips.

Practical, storage-only pre-prep note on a slow-cooker meal (Scenario D):

> Load slow cooker with pork and rub in the morning before work.

Novice-safe enrichment step with a food-safety temperature (Scenario F, casual tacos):

> 3. Cook until browned and no pink remains, ensuring internal temperature reaches 160°F (approx. 7-10 minutes).

Separate kid component generated from a casual one-line input (Scenario F, casual tacos):

> 5. Add a splash of water to keep moist, but do not add seasoning.

### Verbatim excerpts — weak

Description that talks about appliances instead of the food, and hedges on the method (Scenario E, `deal_focused`):

> Quick skillet meal using chicken thighs, peanut butter, and noodles. Uses air fryer or stovetop.

Pre-prep note on a 25-minute stir fry, where none is warranted (Scenario D, run 2):

> Chop chicken and measure sauce ingredients in the morning.

Generic kid note repeated word for word on two different meals in the same week (Scenario A, run 1):

> Serve kids plain portions before adding sauce.

Reasoning badge that restates the deal list instead of giving a reason (Scenario B):

> Chicken deal + Fast stir fry

Scraped-recipe enrichment returned all seven steps on one line instead of one step per line (Scenario F):

> 1. Preheat oven to 400°F (200°C). Line a large sheet pan with parchment paper or foil for easy cleanup. 2. In a large bowl, toss 1 lb halved baby potatoes, …

## 3. Full-app smoke walkthrough

One throwaway household, driven through Chromium against the isolated stack. Latency is wall
clock from the user action to the UI settling. Across the walkthrough the API returned 526
successful responses, 2 expected `401`s (auth bootstrap before registration, and a deliberate
wrong-password login) and no `5xx`. The backend log contains no tracebacks.

| # | Tab / flow | Result | Latency | Notes |
|---|---|---|---|---|
| 1 | Register | Warning | < 1 s | Account created, but the app lands on This Week with a "Finish setup" link instead of opening onboarding. |
| 2 | Onboarding (stores, staples, dinners) | Pass | 0.1–0.3 s per step | Completes and returns to the dashboard. |
| 3 | Meals — 3 casual meals, real enrichment | Pass | enrichment ran in the background | Ingredients, components, numbered steps and descriptions populated. |
| 4 | Meals — URL meal | Warning | — | Recipe fetch was refused by the remote site (`403`); card shows "Recipe fetch failed with status 403". "Enrich from Title" then succeeded. |
| 5 | Settings — child with non-blocking milk allergy | Pass | 0.1 s | Saved and shown as a warning, not a block. |
| 6 | Settings — appliances and schedule | Pass | ≤ 0.6 s | Tuesday `≤30m`, Wednesday slow cooker, Thursday leftovers persisted. |
| 7 | Settings — kid forks off, then on | Pass | 0.1 s | Meal cards followed the toggle. |
| 8 | Deals — refresh flyers | Pass | 0.1 s | Fixture deals for three stores. |
| 9 | Deals — add manual deals, search, filters, star, add to list | Pass | ≤ 0.1 s | "Bakery" and store-name searches, store and category filters all correct. |
| 10 | This Week — generate plan | Warning | 19.1 s to lineup, 28.1 s more to finish enrichment | Pending shimmer shown; over the 15 s target. |
| 11 | This Week — card content | Pass | — | Descriptions, deal pills, pre-prep, allergen safety and kid-fork popovers present. |
| 12 | This Week — favorite a new idea | Pass | < 0.1 s | |
| 13 | This Week — breakfast editor | Pass | 0.9 s | |
| 14 | This Week — per-kid lunch editor | Pass | < 0.1 s per item | See finding F-13 for an overlap seen once at a narrower window. |
| 15 | This Week — regenerate (2nd and 3rd) | Warning | 84.2 s and 48.5 s to lineup | Lineups were distinct, but far over target. |
| 16 | This Week — reroll Any idea / Family Favorite / New Idea | Pass | 7.2 s / 5.5 s / 9.8 s | New Idea needed 36.1 s more for enrichment. |
| 17 | This Week — reroll On Sale | Warning | 150.2 s first attempt, 10.3 s on repeat | |
| 18 | This Week — night actions | Pass | — | |
| 19 | Meal detail — ingredients, numbered steps, citation | Pass | 0.8 s | |
| 20 | Meal detail — similar recipes and refresh, feedback | Pass | 1.4 s | |
| 21 | Meal detail — edit and save, back navigation | Pass | 0.2 s | Back navigation was exercised but not separately timed or asserted. |
| 22 | Meals — delete | Pass | 0.9 s | Inline "Delete?" confirm; meal removed. |
| 23 | Shopping — refresh from week | Warning | < 1 s | 42 items, grouped by store and aisle. Dedup merged shared items across meals but missed near-duplicates (F-7). |
| 24 | Shopping — move to store | Pass | 0.6 s | Survived a refresh. |
| 25 | Shopping — filter, check off, Hide Done | Pass | instant | |
| 26 | Shopping — already at home and undo | Pass | < 0.1 s | Section is collapsed by default. |
| 27 | Shopping — saved product link, quick add, remove, Copy Store List | Pass | ≤ 0.6 s | |
| 28 | Staples — add, toggle on list, group by store, search | Pass | ≤ 0.6 s | |
| 29 | Staples — Breakfasts & Lunches routines (create, disable) | Pass | ≤ 0.6 s | |
| 30 | Insights — 4 / 8 / 16 weeks | Pass | ≤ 0.6 s | |
| 31 | Sticky sidebar | Pass | — | Stayed pinned with Sign out visible after scrolling ~2,700 px. |
| 32 | Theme — light / dark / system | Pass | instant | Both themes rendered on all seven tabs; dark persisted across reload. |
| 33 | Mobile — bottom navigation, shopping check-off | Pass | ≤ 0.8 s | |
| 34 | Mobile — layout | Warning | — | Horizontal overflow on This Week, Meals and Insights (F-8). |
| 35 | Sign out, wrong password, sign in | Pass | 0.2 s | "Invalid email or password" shown. |
| 36 | Unknown route | Pass | — | Redirects to This Week. |

**Totals: 29 pass, 7 warning, 0 fail.**

## 4. Prioritized findings

Counts: **P0 0 · P1 3 · P2 6 · P3 5**.

### P0

None. No crash, data loss, tenant leak, `5xx` or schema failure was observed.

### P1

**F-1 — Weekly lineup never meets the 15 s target.**
Reproduce: run Scenarios A–D, or press Generate on This Week.
Observed: 16.5–26.1 s across 12 harness calls; 19.1 s in the app.
Direction: the prompt is about 9,000 characters; trim the favorites and discovery blocks to what
the lineup needs, and lower the lineup token cap. Otherwise restate the target for this model class.

**F-2 — Regeneration and On Sale reroll can take minutes.**
Reproduce: regenerate a week that is still enriching; reroll a night with On Sale.
Observed: regenerations took 84.2 s and 48.5 s; one On Sale reroll took 150.2 s, the next 10.3 s.
The harness measured the same reroll call at 6.6 s in isolation, so the delay is not the model call itself.
Likely cause (not confirmed): the request queues behind background enrichment on a single-slot
model server.
Direction: cancel or deprioritize pending enrichment when the user starts a new lineup or reroll,
and show which phase the user is waiting on.

**F-3 — No dairy swap note for a milk-allergic child.**
Reproduce: Scenario B.
Observed: both runs scheduled Baked Mac and Cheese with empty kid notes. The hard peanut allergy
was respected.
Direction: add a validator that requires a kid note naming the child whenever a slot's allergens
intersect a non-blocking allergy, and state that rule with an example in the planner prompt.

### P2

**F-4 — Variety oscillates on a two-week cycle.**
Reproduce: Scenario A.
Observed: week 3 repeated 5 of 5 (run 1) and 3 of 5 (run 2) meals from week 1.
Direction: pass the last two or three weeks of titles as the avoid list, not only the current plan.

**F-5 — Pre-prep notes appear on quick meals.**
Reproduce: Scenario D.
Observed: run 2 put morning pre-prep on a 25-minute stir fry and a 40-minute sheet-pan meal.
Direction: drop pre-prep notes in a validator when total time is under a threshold and no slow
method is involved.

**F-6 — Kid notes are rare and generic.**
Reproduce: Scenario A with kid forks on.
Observed: no kid notes in 5 of 6 weeks; the one week that had them used the same sentence twice.
Direction: require a meal-specific kid note on meals with a sauce, spice or mixed texture, and
reject notes duplicated within a week.

**F-7 — Shopping dedup misses near-duplicates.**
Reproduce: plan tacos and spaghetti and meatballs, then refresh the shopping list.
Observed: "Onion (Diced)" and "Yellow Onion, Diced" stayed separate; "Salt and Pepper" stayed
separate from "Salt" and "Black Pepper"; eggs showed as "2 whole + 1 dozen".
Direction: strip preparation words and color qualifiers before matching, split compound
seasonings, and convert count units for eggs.

**F-8 — Mobile horizontal overflow at 390 px.**
Reproduce: open This Week, Meals and Insights at 390×844.
Observed: page widths of 451 px, 1,351 px and 450 px. On Meals the quick-add cards cause it; on
This Week the day card extends past the viewport.
Direction: let the quick-add row wrap or scroll inside its own container, and constrain day cards
with `min-width: 0`.

**F-9 — URL meals fail when the recipe site refuses the fetch.**
Reproduce: add a meal by URL from a site that blocks automated requests.
Observed: the card shows the raw message "Recipe fetch failed with status 403"; the same class of
refusal (`402`/`403`) was logged 12 times during planning. "Enrich from Title" worked.
Direction: fall back to title enrichment automatically and replace the status code with plain wording.

### P3

**F-10 — Enrichment takes 22–41 s per meal.** Acceptable in the background, but a new-idea reroll
is not fully populated for about 45 s. Direction: show enrichment progress on the card.

**F-11 — Enrichment output is inconsistent in small ways.** Allergen flags vary in case
("Gluten" and "gluten"); scraped input produced all steps on one line; up to 2 ingredients lacked
a quantity. Direction: normalize flags to lowercase, split numbered steps, and default
to-taste seasonings to an explicit unit.

**F-12 — Small tap targets on mobile.** Controls under 24 px: 45 on This Week, 16 on Meals, 11 on
Settings, 8 on Meal detail, 6 on Insights. Direction: raise icon-button minimum size on small screens.

**F-13 — Lunch editor Add button can be covered by the next day card.** Seen once at a narrower
desktop window; not reproduced at 1366×900. Direction: check the editor's stacking and width
between the mobile and desktop breakpoints.

**F-14 — Implausible dinner suggestion.** One generated week proposed "Slow Cooker No-Oven
Sourdough Bread" (170 minutes) as a dinner. Direction: filter discovery candidates by course
before they reach the lineup prompt.

## 5. Reproducing the stress run

```bash
cd backend
LLM_BASE_URL=<openai-compatible-endpoint> LLM_MODEL=<model-id> \
  python scripts/stress_test_llm.py --scenarios A,B,C,D,E,F --output stress.json
```

The JSON output contains timings, checks and model output only; it never includes the endpoint,
credentials or host details.
