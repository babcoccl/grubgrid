# QA-1 — UI Settings-Matrix E2E Findings Report

> **Spec:** `docs/specs/qa-1-playwright-settings-matrix-e2e.md` · **Posture:** report-only (zero edits to `backend/app/` or `frontend/src/`)
> **Suite:** `frontend/e2e/*.spec.ts` (Playwright, Chromium) · **Run it:** `scripts/run_e2e.sh` or CI job `e2e`

## 1. Executive summary

The suite drives the real SPA (Vite preview build) against a real FastAPI process (`APP_ENV=test`, every
adapter on its offline stub) and an isolated PostgreSQL 16 database (`suppergrid_e2e`, dropped and recreated
by `scripts/run_e2e.sh`). No test touches the internet or production. Every test registers its own household,
so tests are independent and run in parallel.

| | Scenarios | Passing | Findings (`test.fixme`) |
|---|---:|---:|---:|
| Desktop (1440×900) | 27 | 25 | 2 |
| Mobile (390×844) | 4 | 2 | 2 |
| **Total** | **31** | **27** | **4** |

Findings by severity: **P0: 0 · P1: 1 · P2: 2 · P3: 1**.

Stability: the full suite was run three times back to back in CI mode (fresh database, 2 workers):
81 passed, 12 skipped (the 4 `fixme` scenarios × 3), 0 failed, 0 flaky.

## 2. Hygiene result (clean bill)

`frontend/e2e/fixtures.ts` attaches three listeners to every test and fails the test on any hit:
uncaught `pageerror`, `console.error`, and any HTTP response ≥ 400 that the test did not explicitly allow.

Across all 27 passing scenarios: **0 uncaught page errors, 0 console errors, 0 5xx responses, 0 unexpected 4xx
responses.** The only allowed 4xx responses are deliberate negative paths:

| Allowed response | Where | Why it is expected |
|---|---|---|
| `GET /api/v1/auth/me` → 401 | every test | signed-out session probe on first load |
| `POST /api/v1/auth/login` → 401 | `01` wrong-password test | the test submits a wrong password |
| `GET /api/v1/meals/{id}` and `/feedback` → 404 | `01` isolation test | second household opens the first household's meal URL |

## 3. Settings matrix coverage

| Dimension | Regime exercised | Downstream surfaces asserted | Spec file | Result |
|---|---|---|---|---|
| Onboarding | Fresh household, all 5 steps | Planning disabled until allergies confirmed; lands on This Week ready to plan | `01` | Pass |
| Auth | Sign out / sign in, wrong password | Same household restored; readable error | `01` | Pass |
| Tenancy | Second household | Sees no meals, 404 on first household's meal | `01` | Pass |
| Allergies | None | Zero safety badges on Meals, Meal Detail, This Week | `02` | Pass |
| People × allergies | Emma (kid), milk, non-blocking | Cheddar meal stays plannable; red `Emma: milk allergen` on Meals, Detail, This Week; no household `Allergen conflict` | `02` | Pass |
| Allergies | Household peanuts (hard block) | `Allergen conflict` badge; meal excluded from generated week | `02` | Pass |
| Allergies | Household peanuts → manual "Pick a saved meal…" | Blocked meal must not be offered | `02` | **Finding #1 (P1)** |
| People × allergies | Noah, peanuts, `block_household_plan` on | Meal excluded from generated week | `02` | Pass |
| Hidden sources | Liam, wheat | `soy sauce` alerts wheat; `gluten-free soy sauce` does not | `02` | Pass |
| Kid Fork toggle | On → Off → On | This Week button + note, Meals editor notes and per-ingredient checkbox, Meal Detail region all appear / vanish / return | `03` | Pass |
| Breakfast/Lunch toggle | On → Off, reload | Footer sits above the feedback bar; Off removes footer and ✎ buttons; persists | `03` | Pass |
| Appliances | Instant Pot removed | Removed from preferred-appliance options; planner warns on Instant Pot dinners | `03` | Pass |
| Weekly schedule | Tuesday ≤30 min `Soccer night`, Wednesday Leftovers | `Soccer night · ≤30m` chip; Wednesday is Leftovers; over-budget warning; survives reload and Regenerate | `03` | Pass |
| Planning defaults | 5 → 3 dinners, Adventurous (60%), favorite blog | Persist across reload; This Week shows and generates 3 dinners | `03` | Pass |
| Settings chips | Selected state for assistive tech | `aria-pressed` on ratio and allergy chips | `03` | **Finding #2 (P3)** |
| This Week | Generate, Customize, deals checkbox, week nav | No Lock/Draft/Edit-Night UI; Customize expands in place; 4-dinner override honoured | `04` | Pass |
| This Week | `+ Favorite` pill | In the card header; upgrades New Idea to Favorite | `04` | Pass |
| This Week | Reroll + dropdown (8 options) | Reroll, Family Favorite, Pick saved, Leftovers, Eat Out, Skip, restore; persists | `04` | Pass |
| Breakfast | Inline ✎: options + shopping item, prepared meal | Both reach the Shopping List | `04` | Pass |
| School lunch | Emma: main + snack items; Pack / School + snacks / Off | Main only on Pack days, snack on Pack and School days, nothing when Off | `04` | Pass |
| Meals | Casual + URL add, filters, search | No raw source pills; edit in place (no route change); delete needs Confirm | `04` | Pass |
| Meal Detail | Ingredients, similar recipes, back link, photo | Plain-text ingredients; citations load; `Back to This Week`; no broken image | `04` | Pass |
| Stores / deals | Refresh flyers, Hannaford pill, Bakery category | No Import Flyer Text, no Flipp pill, no Delete on synced tiles; add deal → Shopping List | `05` | Pass |
| Shopping / dedup | Two dinners sharing an ingredient; rebuild | One row crediting both dinners; rebuild is idempotent | `05` | Pass |
| Store routing | Reassign item, move back to primary | Store select and one-click move both work | `05` | Pass |
| Product memory | Save product link | Opens in new tab; survives rebuild; listed in Settings → Saved Store Products | `05` | Pass |
| Shopping | Check off, dismiss / restore, manual add / remove, capability label | `Already at home` drawer; `Manual & Saved Links`, no false Digital Cart claim | `05` | Pass |
| Staples | `+ Add to List` ↔ `✓ On Next List`; Breakfasts & Lunches tab | Staple reaches Shopping List with its store; preset routine created and persists | `05` | Pass |
| Sticky sidebar | Desktop, long page scrolled to bottom | Sidebar stays pinned; all 7 links incl. Insights; Insights renders | `05` | Pass |
| Theme | Dark → Light | Applied on all 7 pages; persists across reload | `05` | Pass |
| Mobile | 390×844 | Exactly 5 bottom tabs; header Insights/Deals pills; page content fits on This Week, Meal Detail, Shopping, Staples, Settings, Insights, Deals (light and dark) | `05` | Pass |
| Mobile | Document width, all 7 pages | No horizontal scroll | `05` | **Finding #3 (P2)** |
| Mobile | Meals library | Quick-add cards fit | `05` | **Finding #4 (P2)** |
| Mobile | Sign-in / register | No horizontal overflow | `05` | Pass |

## 4. Findings

### Finding #1 — P1 — Hard-blocked allergen meal is still offered by "Pick a saved meal…"

- **Test:** `02-settings-allergies-and-people-matrix.spec.ts` → `QA-1 Finding #1`
- **Repro**
  1. New household; Settings → Allergies & Food Preferences → select `peanuts` → Save & Confirm Allergies.
  2. Meals → add `Peanut Noodles` (peanut butter, rice) and `Beef Tacos` (ground beef, taco shells).
  3. This Week → Plan My Week. The generated week correctly leaves `Peanut Noodles` out.
  4. On any night open the Reroll dropdown → `Pick a saved meal…`.
- **Expected:** `Peanut Noodles` is not selectable (or is clearly disabled) because it carries a household `Allergen conflict`.
- **Actual:** `Peanut Noodles` is listed and, when chosen, is assigned to the night.
- **Evidence:** `expect(picker.getByRole('option', { name: 'Peanut Noodles' })).toHaveCount(0)` → received 1. No console or network error; `PATCH /api/v1/meal-plans/{plan}/slots/{slot}` returns 200.
- **Suspected source:** `frontend/src/components/WeeklyPlanSection.tsx:1074-1081` loads the picker from `GET /api/v1/meals?status=active` without filtering on safety status, and `:719-736` renders every result. The slot update at `backend/app/planner/router.py:114-124` (`update_slot`) appears to accept the meal without a safety check. A meal flagged after an allergy is added keeps `status=active` (it does not move to the Meals `Blocked` tab).

### Finding #2 — P3 — Settings selection chips do not expose their selected state

- **Test:** `03-settings-toggles-appliances-and-schedule.spec.ts` → `QA-1 Finding #2`
- **Repro:** Settings → Household & Planning Defaults → New meal ratio; and Allergies & Food Preferences with `peanuts` selected. Inspect the selected chip.
- **Expected:** `aria-pressed="true"` on the selected chip, as the Kitchen Appliances chips already do.
- **Actual:** no `aria-pressed`; selection is conveyed by colour only (`border-emerald-600`), so a screen reader cannot tell which ratio or allergy is selected.
- **Evidence:** `toHaveAttribute('aria-pressed', 'true')` → received `null`.
- **Suspected source:** `frontend/src/pages/SettingsPage.tsx:130-136` (ratio presets) and `:655-675` (allergy chips); compare `:293`, which sets `aria-pressed`.

### Finding #3 — P2 — Signed-in mobile header is wider than a 390px phone

- **Test:** `05-deals-shopping-staples-and-navigation.spec.ts` → `@mobile QA-1 Finding #3`
- **Repro:** Sign in at 390×844 and open any page (`/`, `/meals`, `/shopping`, `/staples`, `/settings`, `/insights`, `/deals`).
- **Expected:** `document.documentElement.scrollWidth <= clientWidth` (390).
- **Actual:** `scrollWidth` is 404, so every signed-in page scrolls 14px sideways. With Chromium's mobile emulation the layout viewport instead zooms out to 405px.
- **Evidence:** header `clientWidth` 390, `scrollWidth` 404; its two children measure 96px (brand) + 292px (Insights, Deals, three theme buttons, Sign out) plus 32px padding = 420px.
- **Suspected source:** `frontend/src/components/AppShell.tsx:76-111` — the header row cannot shrink or wrap.

### Finding #4 — P2 — Meals quick-add example cards overflow a 390px phone

- **Test:** `05-deals-shopping-staples-and-navigation.spec.ts` → `@mobile QA-1 Finding #4`
- **Repro:** Sign in at 390×844 → Meals. Look at the three example cards under the quick-add box.
- **Expected:** cards stay inside the viewport.
- **Actual:** all three cards end at x=444px (54px past the edge); their text ends at 431px and is cut off.
- **Evidence:** `button "Simple (2–3 words)…" right=444px`, `button "With your tweaks…" right=444px`, `button "Recipe URL…" right=444px`.
- **Suspected source:** `frontend/src/pages/MealsPage.tsx:411-425` — single-column grid whose items contain a `truncate` line but have no `min-w-0`, so the longest example sets the column width.

## 5. Observations (not findings)

- With a very small meal library the planner surfaces `Rejected an invalid or duplicate meal choice from the planner` and `Not enough safe meals were available to fill every dinner night` (`backend/app/planner/engine.py:1300`, `:1317`). This is the stub planner being honest about a thin corpus; tests seed enough meals where the count matters.
- The lunch pill on a dinner card updates optimistically; navigating away within a few milliseconds can drop the request. Tests wait for the `PUT …/lunch` response. Not reproducible at human speed.
- The mobile project uses a 390×844 touch viewport without Chromium's `isMobile` emulation, because that emulation zooms out to fit overflowing content and would hide Findings #3 and #4.

## 6. How to run

```bash
scripts/run_e2e.sh                       # whole suite, fresh suppergrid_e2e database
scripts/run_e2e.sh --project=mobile      # mobile only
scripts/run_e2e.sh e2e/02 --headed       # one file, visible browser
```

Windows (PowerShell), with Docker Desktop running and the backend virtualenv active:

```powershell
docker compose -f infra/docker-compose.dev.yml up -d --wait db
docker compose -f infra/docker-compose.dev.yml exec -T db psql -U suppergrid -d postgres -c "DROP DATABASE IF EXISTS suppergrid_e2e WITH (FORCE)" -c "CREATE DATABASE suppergrid_e2e"
cd frontend; npx playwright install chromium; npm run test:e2e
```

When a finding is fixed, change its `test.fixme(` to `test(`; the scenario already asserts the correct behaviour.
