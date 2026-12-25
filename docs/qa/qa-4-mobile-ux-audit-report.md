# QA-4 — SupperGrid mobile UX and usability audit

## 1. Executive Summary

**Changing five dinners to four can schedule seven.** In Customize, deleting the digit also replaces the family's day choices. Settings shows the reported leading zero. In the store, adding a saved product link can push Remove completely off screen. All three failures reproduced at both phone widths, including dark mode.

| Severity | Findings | Meaning |
|---|---:|---|
| P0 | 0 | Journey blocked |
| P1 | 5 | High-friction daily task or silent loss |
| P2 | 11 | Moderate usability or accessibility issue |
| P3 | 2 | Discoverability refinement |

| Context | Readiness / 5 | Verdict |
|---|---:|---|
| First-Time Onboarding | 3 | Both the safety gate and launch worked, but a growing URL list hid Add and an interruption cost a draft. |
| Couch Planning | 2 | Reroll and family lunches worked, but the count edit changed the schedule and the first dinner started below the fold. |
| In-Store Shopping | 2 | Ten checks held position, but tiny checkboxes and overlapping actions made a saved row hard to read and impossible to remove directly. |
| Kitchen Cooking | 3 | Clear amber Kid Fork and neutral Pre-Prep notes helped once reached, but a cook must scroll past administration and remember their place. |

**First five wins, in order**

1. Preserve day choices and allow an empty dinner-count draft in both editors (UX-F01).
2. Give item names and check-off their own line, with reachable store and removal actions (UX-F02).
3. Reject malformed quantities and times before writing nulls (UX-F03).
4. Keep the recipe URL list and Add button inside the onboarding card (UX-F04).
5. Raise mobile editing text to 16 px and enlarge the most frequent targets (UX-F05, UX-F06).

Audited main `74d699b0`. Docker PostgreSQL 16, isolated `suppergrid_e2e`, Alembic 0022, FastAPI `APP_ENV=test` with stub providers and the built Vite preview. After the authorized image pull, the walkthrough ran offline. Playwright Chromium used `isMobile` and `hasTouch`, checked actual theme and touch support, and intercepted external images and link destinations locally. Store logo slots and link behavior were testable with fixtures. Visual review covered the phone captures, including focused, loading, failed and expanded states, plus desktop at 1440×900.

- **A** registered fresh at each phone profile. Two adults, two kids, Air Fryer and default dinner nights, one non-blocking milk allergy, likes and dislikes, cuisine and blog picks, multiple URLs and manual meals, pantry and recurring chips, a custom staple, ZIP discovery and store selection. All reached launch and This Week. Registration plus five forward actions cost six taps before field entry, optional picks or recovery. Step 2 marked confirmation required and Steps 3–4 marked optional. The two Finish choices on Step 5 made the sample week explicit.
- **B** started with two adults and three kids, individual milk warning, household peanut block, Tuesday soccer ≤30 minutes, Wednesday leftovers, Kid Fork and breakfast/lunch enabled. API seed verified 17 active meals, six candidates, a cached image, three references, a multi-component recipe, four planned dinners plus leftovers across five nights, three lunch records per night, three stores and 39 shopping rows including two pantry matches, a checked item and a saved link. Refreshed deals, submitted feedback and compiled the household profile. Subsequent additions and edits changed list sizes.
- **Gates** passed. Backend lint, formatting, typing and 492 tests, frontend and extension lint, typing, builds and 161 + 14 tests, plus all 31 existing offline Playwright cases with two workers. QA-1 coverage passed for blocked meals, allergy chip state, header width and Meals examples. The new clipping occurs inside a page that fits.

## 2. Quantitative Mobile Measurements Table

Each cell gives **overflow px / targets under 44 / controls under 16 / page height px (screens)**. Overflow is document scroll width minus client width. A target counts once if either dimension falls short and no associated visible label provides 44×44. Counts include rendered off-fold and disabled controls, links, buttons, focusable custom controls and summary disclosures. Font counts cover rendered inputs, selects and textareas including checkboxes and ranges. Zoom risk applies to editing fields. Screens use document height divided by viewport height. Light and dark columns were measured independently.

| Route and state | 375×667 light | 390×844 light | 390×844 dark | Small target example | Hygiene |
|---|---|---|---|---|---|
| `/login` | 0 / 7 / 2 / 667 (1.00) | 0 / 7 / 2 / 844 (1.00) | 0 / 7 / 2 / 844 (1.00) | Theme 28×28 | Auth |
| `/register` | 0 / 9 / 4 / 667 (1.00) | 0 / 9 / 4 / 844 (1.00) | 0 / 9 / 4 / 844 (1.00) | Submit 36 high | Auth |
| `/onboarding` 1 · household | 0 / 41 / 4 / 1245 (1.87) | 0 / 41 / 4 / 1245 (1.48) | 0 / 41 / 4 / 1245 (1.48) | Remove 34×26 | OK |
| 2 · allergies | 0 / 51 / 15 / 2856 (4.28) | 0 / 51 / 15 / 2856 (3.38) | 0 / 51 / 15 / 2856 (3.38) | Allergen 34 high | OK |
| 3 · two URLs | 0 / 39 / 3 / 1617 (2.42) | 0 / 39 / 3 / 1529 (1.81) | 0 / 39 / 3 / 1529 (1.81) | URL removal 18×18 | OK |
| 4 · pantry | 0 / 56 / 1 / 1956 (2.93) | 0 / 56 / 1 / 1956 (2.32) | 0 / 56 / 1 / 1956 (2.32) | Chip 34 high | OK |
| 4 · recurring | 0 / 35 / 1 / 1430 (2.14) | 0 / 35 / 1 / 1430 (1.69) | 0 / 35 / 1 / 1430 (1.69) | Milk 34 high | OK |
| 5 · stores | 0 / 11 / 2 / 1358 (2.04) | 0 / 11 / 2 / 1358 (1.61) | 0 / 11 / 2 / 1358 (1.61) | Finish 36 high | OK |
| Launch | 0 / 4 / 0 / 867 (1.30) | 0 / 4 / 0 / 867 (1.03) | 0 / 4 / 0 / 867 (1.03) | Header links 26 high | OK |
| `/` · initial family week | 0 / 102 / 6 / 4731 (7.09) | 0 / 102 / 6 / 4643 (5.50) | 0 / 102 / 6 / 4643 (5.50) | Favorite 22 high | OK |
| `/` · Customize open | 0 / 109 / 16 / 5341 (8.01) | 0 / 109 / 16 / 5253 (6.22) | 0 / 109 / 16 / 5253 (6.22) | Range 16 high | OK |
| Week · reroll menu | 0 / 110 / 6 / 4731 (7.09) | 0 / 110 / 6 / 4643 (5.50) | 0 / 110 / 6 / 4643 (5.50) | Chevron 30×34 | OK |
| Week · breakfast | 0 / 123 / 9 / 5013 (7.52) | 0 / 123 / 9 / 4925 (5.84) | 0 / 123 / 9 / 4925 (5.84) | Options 26 high | OK |
| Week · lunches | 0 / 121 / 8 / 5035 (7.55) | 0 / 121 / 8 / 4923 (5.83) | 0 / 121 / 8 / 4923 (5.83) | Child tabs 20 high | OK |
| `/meals` · Active | 0 / 135 / 3 / 8738 (13.10) | 0 / 135 / 3 / 8358 (9.90) | 0 / 135 / 3 / 8358 (9.90) | Tabs 32 high | Cancel |
| `/meals/:mealId` · read | 0 / 36 / 0 / 2623 (3.93) | 0 / 36 / 0 / 2591 (3.07) | 0 / 36 / 0 / 2591 (3.07) | Back 20 high | Image |
| Recipe · edit | 0 / 61 / 53 / 3938 (5.90) | 0 / 61 / 53 / 3938 (4.67) | 0 / 61 / 53 / 3938 (4.67) | Checkbox glyph 13×13 | Validation |
| `/shopping` | 0 / 196 / 46 / 5401 (8.10) | 0 / 196 / 46 / 5257 (6.23) | 0 / 196 / 46 / 5257 (6.23) | Check 24×24 | OK |
| Shopping · Already at home | 0 / 187 / 43 / 5044 (7.56) | 0 / 191 / 44 / 5148 (6.10) | 0 / 187 / 43 / 4924 (5.83) | Restore 26 high | OK |
| `/staples` · Buy Regularly | 0 / 58 / 15 / 1972 (2.96) | 0 / 58 / 15 / 1972 (2.34) | 0 / 58 / 15 / 1972 (2.34) | Store 104×26 | OK |
| Staples · pantry | 0 / 26 / 7 / 1042 (1.56) | 0 / 26 / 7 / 1042 (1.23) | 0 / 26 / 7 / 1042 (1.23) | Tabs 32 high | OK |
| Staples · routine editor | 0 / 36 / 10 / 2283 (3.42) | 0 / 36 / 10 / 2227 (2.64) | 0 / 36 / 10 / 2227 (2.64) | Title 38 high | OK |
| `/deals` | 0 / 19 / 2 / 1335 (2.00) | 0 / 19 / 2 / 1335 (1.58) | 0 / 19 / 2 / 1335 (1.58) | Add 24 high | OK |
| `/insights` | 0 / 15 / 0 / 1702 (2.55) | 0 / 15 / 0 / 1662 (1.97) | 0 / 15 / 0 / 1662 (1.97) | Period 24 high | OK |
| `/settings` | 0 / 142 / 57 / 9241 (13.85) | 0 / 142 / 57 / 9143 (10.83) | 0 / 142 / 57 / 9143 (10.83) | Person Edit 39×26 | OK |

Used the populated week before regeneration and settled lists after additions, excluding loading shells. Shopping had 189 of 201 targets below 36 px on at least one axis, Settings 88 of 161, the week 89 of 108. The drawer was measured earlier as items were added. Both mobile themes showed emerald active tab text and icons. Deals and Insights highlighted only in the header. Header height was 49 px and fixed nav 55.5 px. With zero emulated bottom inset, the 96 px main padding left the sampled bottom actions clear by at least 53 px, about 62 px on wizard steps. Inline expansions can still land underneath the nav. See `AppShell.tsx:114-137` for the padding and safe-area inset.

**Hygiene in the instrumented route and interaction runs.** OK means zero unexpected console or HTTP errors. Zero uncaught page errors, unexpected 4xx or 5xx. Chromium logged 14 resource errors in these runs, matching ten signed-out session probes (Auth, 401), one deliberate fractional cook-time rejection (Validation, 422), and three deliberately failed cached images (Image). Nine GETs aborted during transitions, seven meal lists and two images (Cancel). A separate store-template validation pass deliberately triggered one more 422 per phone. Mobile font sizes indicate iOS focus-zoom exposure. Actual Safari zoom, keyboard occlusion and hardware insets require a device check.

**Desktop comparison.** The three-column week showed the first row at y=565. Ingredients and Steps aligned at y=707. All 28 px of the saved row's Remove control were reachable. Settings still ran 5,783 px (6.43 screens) with separate forms. The left rail placed Deals and Insights alongside other destinations.

## 3. Complete Input & Numeric Control Audit Table

References use unique filenames under `frontend/src` unless a backend path is given. Font sizes are computed CSS px across the three phone profiles. For editable numeric fields, select all, Backspace, type, then replace by clipboard paste. Valid paste and blur were checked separately. Saves and negative submissions below are targeted checks, principally at 390 light. “Blank” means deletion stayed empty. Native selects use option changes. No source field supplies `enterKeyHint`.

| Field and source | Current control · px | Observed editing and validation | Recommended phone control |
|---|---|---|---|
| Settings dinners · `SettingsPage.tsx:144-152` | number 1–7 · 14 | 5 → 0 → 04. Invalid alphabetic paste left 0, replacing the selection with 4 worked. | Shared 1–7 stepper, editable string draft and explicit commit. |
| Customize dinners · `WeeklyPlanSection.tsx:1388-1393`, `WeeklyPlanSection.tsx:1483-1491` | number 1–7 · 14 | 5 → 1 → 7. Invalid paste returned 1. Pasted 4 worked but Tuesday was reset. | Preserve overrides during editing and reconcile the count on commit. |
| Both ratios · `NewMealRatioSlider.tsx:23-39` | native range 0–100, step 5 · 16 | 35 → 45 → 55 → 65 → 75 during a held drag. Sampled vertical swipes scrolled without changing the value. | Keep the live percent and description, add 44 px track hit area and endpoint presets. |
| Settings ZIP · `SettingsPage.tsx:128-132` | text · 14 | Blank → 04101 preserved the zero. Pasted `x123456` persisted with 200. | Use postal autocomplete and flag values ineligible for five-digit store lookup before Save. |
| Stores ZIP · `StoresStep.tsx:143-144` | text, numeric mode, max 5 · 14 | Blank → 04101. Paste `a2b34567` became `a2b34`, disabling Find. | Keep text, explain five digits and offer Search on Enter. |
| Schedule · `SettingsPage.tsx:469-519` | type, time, appliance selects and label · 14 | Time 30 → Any → 45 survived paste and Save. Also chose 90, Eat Out and retyped a label. Options are Any/20/30/45/60/90. | Keep bounded options and owned appliances. Offer 20/30/45 shortcuts. |
| Prep and cook · `MealEditor.tsx:300-303`, `MealEditor.tsx:143-144` | text, numeric mode · 14 | Both blank. Retyped 12 and 24. Prep `abc` replaced 10 with null (200). Cook `-3.5` produced integer error (422). | Whole minutes 0–1440, quick picks plus custom, validate before sending. |
| Ingredient · `MealEditor.tsx:63-82`, `MealEditor.tsx:366` | text, decimal mode · 14 | Blank → 2.5. `abc` stopped locally. `3/4` saved 0.75. Parser limits hundredths. | Keep fraction parser, add common fraction keys and precision hint. |
| Shopping Qty · `ShoppingPage.tsx:513-518`, `ShoppingPage.tsx:792` | plain text · 14 | Blank → 2.5. Non-numeric text created a row with null quantity (201). | Decimal keypad, validate in place and preserve draft. |
| Staple quantity · `StaplesPage.tsx:263`, `StaplesPage.tsx:299-303` | text, decimal mode · 14 | Blank → 2.5. `bad` saved over 1 as null (200). Empty string omits the key. | Distinguish explicit clear, unchanged and invalid. Allow zero. |
| Routine quantity · `RoutinesManager.tsx:146`, `RoutinesManager.tsx:213`, `RoutinesManager.tsx:248-252` | text, decimal mode · 14 | Blank → 2.5. Fraction text stayed editable. Malformed quantity on a named item disabled Save and showed decimal guidance. | Require positive decimal, show guidance beside the row, align fraction handling. |
| Deal price · `DealsPage.tsx:104-109` | text · 14 | Blank → $2.99. Mixed prose stayed editable. Submitted “2 for $5” and added the deal to Shopping. | Keep free text for bundles, offer price examples. |

| Other controls and source | Rendered interaction · px | Phone change |
|---|---|---|
| `LoginPage.tsx:48-65`, `RegisterPage.tsx:79-104` | Email/password and registration names 14. Email, current/new password and display name autocomplete. Pasting 121 into either name stopped at 120. All cleared and retyped. Bad email rejected. Registration required 8 characters and succeeded. Login required any nonempty password for native validity. | Preserve autofill, Next through fields and Go on submit. |
| `HouseholdStep.tsx:156-181`, `AllergiesStep.tsx:109-140` | Names, custom allergy, block checkbox, per-person tastes, household dislikes and notes 14. Adult/Kid, appliance, nights and allergy chips. Milk stayed person-specific. | Group by person, keep block scope visible and label removal. |
| `FavoriteMealsStep.tsx:97-167`, `StaplesStep.tsx:110-164`, `StoresStep.tsx:153-171` | Cuisine/blog picks, domain, URL, notes, custom staple and store 14 for text. URL mode plus Enter grew the list, invalid URL showed inline error. Switched stock tabs and selected a logo tile. | Keep submit-on-Enter, use URL mode for domains and keep selected counts visible. |
| `WeeklyPlanSection.tsx:1483-1549`, `WeeklyPlanSection.tsx:965-982`, `WeeklyPlanSection.tsx:1198` | Meal style, deals checkbox, week notes and seven day types, saved-meal and dinner-type selects. Fields 14. Healthy, 40-character note and Tuesday Eat Out accepted. Saved picker exposed 18 options in the sampled week. | Use day rows with explicit exceptions and searchable meal selection. |
| `WeeklyPlanSection.tsx:632-712`, `WeeklyPlanSection.tsx:778-869`, `FeedbackBar.tsx:170-200` | Breakfast chips/text and prepared select, child tabs, mode and custom lunch text. Picker fields 12. Custom values saved. Rating, reactions and note 14 for text, 1001 pasted characters capped at 1000. | Give each child a labeled row, Enter to add, separate note save from rating. |
| `MealsPage.tsx:75-98`, `MealsPage.tsx:447-475`, `MealsPage.tsx:497-537` | Description/URL, multiline seed, search and source select 14. Casual Enter, URL add, All and source filter reset worked. Multiline enabled Seed, Cancel closed it. | Put search first for returning families, provide a visible clear control. |
| `MealEditor.tsx:281-323`, `MealEditor.tsx:340-349`, `MealEditor.tsx:365-374` | Title, source/status, URL, raw input, family notes, tag lists, effort, component name/role/prep/instructions/URL, ingredient name/unit and flags all 14. Three components and five ingredient rows produced 53 controls including numeric fields. | URL keyboards, expandable labeled components and full-width ingredient names. |
| `MealDetailPage.tsx:355-399`, `MealEnrichmentFallbacks.tsx:67-75` | Hidden image inputs behind Upload labels. Both photo branches inspected. Enrichment completed normally. With an intercepted failure the 14 px fallback textarea accepted paste, disabled submit when cleared and accepted retyping. | Keep an accessible upload label and focus the fallback textarea when revealed. |
| `ShoppingPage.tsx:227-272`, `ShoppingPage.tsx:758-825` | Filter, Hide Done, manual name/unit/category/store 14. Row store and saved URL/label 12. Reassignment persisted and saved link opened a fixture tab. | Keep add fields grouped, move link editing to row details. |
| `StaplesPage.tsx:291-356`, `StaplesPage.tsx:437`, `StaplesPage.tsx:663-729` | Add, edit, unit, category, stock, store, product URL, filter, search, Active only 14, row store 12. Retyped URL. Added weekly staple and toggled off/on. Cadence has no editor. | Show stock destination beside Add and label recurrence. |
| `RoutinesManager.tsx:164-184`, `RoutinesManager.tsx:212-236` | Title, period, person, notes, days, item, unit, category, store and per-day choice 14 for fields. Breakfast → School Lunch exposed 12 px Main/Snack select. Switched to Snack. | Group quantity with unit and role with its applicable lunch modes. |
| `DealsPage.tsx:74-116`, `DealsPage.tsx:464-487`, `InsightsPage.tsx:256-263` | Deal store, item, category, filter and search 14, plus store pills and Starred. Bakery narrowed results. Insights uses period buttons. | Enlarge pills and show the active filters together. |
| `SettingsPage.tsx:120-140`, `SettingsPage.tsx:163-248`, `SettingsPage.tsx:635-644`, `SettingsPage.tsx:761-813` | Household/timezone, health choices, preference switches, person name/role, allergens, block, tastes and notes 14 for fields. Changed Kid to Adult in draft. | Use searchable timezone, named person cards and a persistent dirty marker. |
| `SettingsPage.tsx:1100`, `SettingsPage.tsx:1272-1387`, `SettingsPage.tsx:1809-1836` | Blog, store, product name/store/URL/label 14, flyer/cart checks 12. Malformed product URL passed native text validity, then retyped valid draft. Custom search template 12. Malformed text produced a local API 422 and inline error. Valid retype persisted after reload. Clearing and saving removed it. | Validate product URL before submit, keep template syntax separate. |
| `SettingsPage.tsx:1494-1523`, `SettingsPage.tsx:1670-1695` | Companion label capped at 120, invite email rejected malformed text then accepted correction, both 14. Copy-only results source-reviewed. | Add length counter and large copy actions. Keep account administration separate. |

## 4. Prioritized Findings Catalog

**Phone key** — SE = 375×667 light, 390 = 390×844 light and dark. Each entry covers all three captures unless a specific interaction is qualified. Paired measurements are SE / 390. Dimensions are CSS px. Document y is measured from the top unless marked viewport. Effort ranges from XS (local style) through S (one component), M (coordinated components) to L (cross-screen state).

### UX-F01 · P1 · Dinner count and schedule integrity · M · Frontend-only

**Where** — `/settings` and `/`, SE + 390. `SettingsPage.tsx:144-152`, `WeeklyPlanSection.tsx:1388-1393`, `WeeklyPlanSection.tsx:1483-1491`.

**Observed / Repro** — Set Tuesday to Eat Out. Select 5, delete and type 4 in each 38-high field. Settings immediately renders 0 then visibly retains 04 through blur because Number converts empty text to zero. Customize clamps that zero to 1, calls defaultDayTypes and turns Tuesday into Skip. Typing 4 after the inserted 1 hits the upper clamp, showing 7 and Tuesday Dinner. Replacing the whole value by paste gives 4 but still rebuilds the week.

**Why It Hurts** — A parent can generate three extra dinners and lose a planned night out through an ordinary correction.

**Recommended Fix** — Keep a string draft until blur or submit, block generation on invalid drafts and provide bounded minus/plus controls. Preserve explicit exceptions and adjust only untouched nights. Ask which nights to change if the count conflicts. Test Backspace, replacement paste and both limits with a customized Tuesday.

### UX-F02 · P1 · Shopping row clipping · M · Frontend-only

**Where** — `/shopping`, SE + 390. `ShoppingPage.tsx:153-247`, `AppShell.tsx:114`.

**Observed / Repro** — Give Oranges a saved product and another store option. The nonshrinking button group crowds the item text. The 100-wide store selector starts at x=302.75 with only 73 / 88 hit-testable pixels along its center line. Remove starts at x=408.75 with 0 of 28 reachable on either phone. The clipped main container still reports zero page overflow. The amber product link opens and a less crowded row can change stores.

**Why It Hurts** — A shopper can open the retailer but cannot remove the same item directly.

**Recommended Fix** — Use a two-column check/name grid, then a wrapping full-width action row. Move secondary store shortcuts into the selector. Test center hits and right edges with link, alternate store and long label together.

### UX-F03 · P1 · Malformed numbers erase data · M · Frontend-only

**Where** — `/meals/:mealId`, `/staples`, `/shopping`, SE + 390. `MealEditor.tsx:143-144`, `StaplesPage.tsx:263`, `ShoppingPage.tsx:513-518`, `RoutinesManager.tsx:248-252`.

**Observed / Repro** — Clear the 14 px fields and paste letters. The fields retain the text while editing. Saving prep as `abc` replaced 10 with null without a banner. At 390 light a staple changed from 1 to blank and a manual row appeared without its quantity. Number yields NaN, which JSON encodes as null. In contrast, ingredient quantity kept 1.5 and displayed its fraction error before any PATCH.

**Why It Hurts** — A successful save hides lost preparation time or how much to buy.

**Recommended Fix** — Share nonblank finite-number validation with field-specific rules. Accept fractions where supported, require whole minutes, and reserve null for an intentional clear. Focus the invalid row, keep the draft and suppress the request.

### UX-F04 · P1 · Recipe URL action clipped · S · Frontend-only

**Where** — `/onboarding` Step 3, SE + 390. `FavoriteMealsStep.tsx:120-158`.

**Observed / Repro** — Add two URLs via Enter. The Add button now spans x=368.3–447.2. Its center misses, leaving only about 7 / 22 px of a 79×38 button on screen. The remaining sliver accepted a third entry. The list's 18×18 remove icons compound the problem.

**Why It Hurts** — A parent pasting links must discover Enter or hit a fragment to keep going.

**Recommended Fix** — Constrain the grid track with minmax(0,1fr) and the child with min-width zero. Wrap the list, keep a full Add target and give removal a labeled 44 px hit area. Recheck after three long URLs.

### UX-F05 · P1 · Mobile input sizing · S · Frontend-only

**Where** — `/login`, `/register`, `/onboarding`, `/`, `/settings`, `/meals/:mealId` and `/shopping`, SE + 390. `index.css:21-23`, `ShoppingPage.tsx:265-272`, `WeeklyPlanSection.tsx:650-689`, `SettingsPage.tsx:1385`.

**Observed / Repro** — Focus ZIP or the product editor. The focus ring appears, but ZIP stays 14 px and the saved link stays 12 px. All 53 recipe editor controls and both login fields fall under 16. The photo and editor screenshots show very different text densities on the same route.

**Why It Hurts** — Small editable text raises Safari auto-zoom risk during repeated edits and makes corrections hard to review.

**Recommended Fix** — Set editable text, textarea and select styles to 16 px below the desktop breakpoint. Override compact utilities too. Preserve pinch zoom and check focus visibility with the software keyboard open.

### UX-F06 · P2 · One-handed shopping and recovery · S · Frontend-only

**Where** — `/shopping` and `/deals`, SE + 390. `ShoppingPage.tsx:153-168`, `ShoppingPage.tsx:203-246`, `ShoppingPage.tsx:329-360`, `DealsPage.tsx:245-262`, `DealsPage.tsx:439-487`.

**Observed / Repro** — Check targets are 24×24. Ten successive checks at 390 light kept the sampled row coordinates and scroll position stable with completed rows visible. Open the 20-high Already at home header to see two pantry matches and a dismissed fruit, with 26-high Restore buttons. Link and dismiss icons rely on hover for green/red emphasis. Deals store pills are 30 high, category filtering worked and one tap on the 24-high Add changed the card to an on-list state.

**Why It Hurts** — The list stays put but a moving thumb must land precisely to check, undo or add.

**Recommended Fix** — Extend check-off across the name and quantity with a 48 px minimum, isolate links, label dismissal visibly and expose Undo beside an announced status. Enlarge Restore and deal Add without reordering the list.

### UX-F07 · P2 · Disruptive taps · S · Frontend-only

**Where** — Signed-in header, `/settings`, `/meals` and `/`, SE + 390. `AppShell.tsx:76-110`, `SettingsPage.tsx:629`, `MealsPage.tsx:308-321`, `WeeklyPlanSection.tsx:1358-1361`, `WeeklyPlanSection.tsx:1434-1445`.

**Observed / Repro** — Theme and direct Sign out are 32×32 with a 6 px gap after two 26-high header links. In People, Edit and direct Delete are 39×26 and 53×26. Regenerate sits beside View Shopping List and starts in one tap. Recipe Delete → Cancel worked and the library also has a confirmation step.

**Why It Hurts** — A near miss can end a session, delete a member or replace the week's choices.

**Recommended Fix** — Separate Sign out from theme, confirm deletion with the person's name, and summarize affected nights before replacing an existing plan. Preserve the single action for first generation.

### UX-F08 · P2 · Settings navigation and unsaved edits · M · Frontend-only

**Where** — `/settings`, SE + 390. `SettingsPage.tsx:67-78`, `SettingsPage.tsx:258-263`, `SettingsPage.tsx:544-548`, `SettingsPage.tsx:836-849`, `SettingsPage.tsx:958-979`, `SettingsPage.tsx:1127-1129`, `SettingsPage.tsx:1848`, `SettingsPage.tsx:1913-1934`.

**Observed / Repro** — Five 36-high saves at y=1137/1117, 3321/3301, 5485/5449, 6235/6157 and 8079/7981 govern defaults, schedule, allergies, blogs and products. Appliance choices and profile refresh have separate feedback. Schedule shows Saved beside its button. Edit ZIP, leave via another tab and return at 390 light. Zero dirty indicators appeared and the draft reverted. Profile begins at 6337/6259 and Saved Store Products at 7818/7720. Advanced profile expansion took 390 light to 11,579 px.

**Why It Hurts** — A parent editing allergies and schedule cannot see which sections still need saving.

**Recommended Fix** — Add section links with dirty counts, a sticky current-section action above the nav and an announced Saved status. Guard navigation while dirty and keep allergy confirmation explicit.

### UX-F09 · P2 · Interrupted onboarding · M · Frontend-only

**Where** — `/onboarding`, SE + 390. `OnboardingPage.tsx:14-29`, `FavoriteMealsStep.tsx:13-21`, `AllergiesStep.tsx:140-146`, `StoresStep.tsx:18-32`.

**Observed / Repro** — Step 2 takes 4.28 / 3.38 screens. Confirm is reachable at the end, 61.5 px above navigation, but absent from the first screen. Reloading Step 3 on SE returned to Step 1. Four saved people and prior likes survived, while the recipe list and manual draft were empty. At 390 light, Back from Stores and Continue returned a blank ZIP, requiring reentry and selection.

**Why It Hurts** — A short interruption means repeat scrolling and retyping before launch.

**Recommended Fix** — Lift drafts above the step switch. Restore the last incomplete step and session-scoped non-sensitive drafts, clear them on completion or logout and preserve the explicit allergy gate. Pin Back and Continue above the safe area with content clearance.

### UX-F10 · P2 · Weekly overview and progress · M · Frontend-only

**Where** — `/`, SE + 390. `WeeklyPlanSection.tsx:1410-1471`, `WeeklyPlanSection.tsx:1598-1606`, `WeekGenerationProgress.tsx:53-72`.

**Observed / Repro** — Open the populated week at scroll zero. Monday starts at y=973, so 0% of a dinner is visible. Four active cards average 677.25 / 655.25 px, 102% / 78% of the full viewport. The 72-high Customize row is visible at y=440. Regenerate replaces the cards with a labeled two-stage status, y=627–955 in the captured progress view. The nav starts at 612 / 789. Scrolling revealed the stages and seven slots returned.

**Why It Hurts** — Even a quick “what's tonight?” requires scrolling. On SE generation can appear idle.

**Recommended Fix** — Lead with tonight's title and schedule exceptions. Collapse secondary summaries. Focus or scroll the status heading into view on regeneration, retain live stage text and restore focus to the new plan.

### UX-F11 · P2 · Planner touch precision · M · Frontend-only

**Where** — `/` and `/settings`, SE + 390. `NewMealRatioSlider.tsx:23-39`, `WeeklyPlanSection.tsx:204-233`, `WeeklyPlanSection.tsx:804-835`, `WeeklyPlanSection.tsx:1538-1553`, `WeeklyPlanSection.tsx:1006-1007`, `FeedbackBar.tsx:87-123`.

**Observed / Repro** — Expand Customize. Seven selects occupy two columns at 130 / 137 wide below Week notes. The 16-high range (267 / 282 wide) centers at y=647, under the SE nav. After scrolling, percent and labels stayed legible during a drag. A vertical swipe at 390 moved 88 px without changing 75%. Native thumb styling exposed the track size only. The 30×34 reroll chevron opens eight 36-high actions. Favorite is 22 high, thumbs 36. Breakfast and lunch pencils are 32 square. Three child tabs are only 20 high. Picking a child, adding a custom lunch and saving updated the correct card.

**Why It Hurts** — A tap intended to open choices can reroll immediately. Tiny tabs increase the chance of assigning lunch to the wrong child.

**Recommended Fix** — Separate reroll from its menu, enlarge the thumb and surrounding range hit area, scroll expanded controls clear of the nav and repeat the selected child's name at Save. Give frequent chips 44 px and 8 px separation.

### UX-F12 · P2 · Cooking continuity · M · Frontend-only

**Where** — `/meals/:mealId`, SE + 390. `MealDetailPage.tsx:74-123`, `MealDetailPage.tsx:182-184`, `MealDetailPage.tsx:572-592`.

**Observed / Repro** — Open the photographed three-part dinner. The title begins at y=330, allergen safety 639, Kid Fork 804, Pre-Prep 898, Ingredients 1004 and Assembly & Steps 1210. Colored notes stand out once reached. Ingredient and step lists expose zero completion controls. The library route returns to Meals via a 20-high link. Plan-origin navigation returns to This Week.

**Why It Hurts** — Between a hot pan and a child interruption, a cook must relocate their step and remember what has already gone in.

**Recommended Fix** — Add an early Cook action, keep safety callouts ahead of instructions, provide ingredient and step checks local to this meal/session and retain the origin-aware Back destination.

### UX-F13 · P2 · Ingredient editing · S · Frontend-only

**Where** — `/meals/:mealId` Edit, SE + 390. `MealEditor.tsx:339-349`, `MealEditor.tsx:364-374`, `MealEditor.tsx:397`.

**Observed / Repro** — Edit the same meal. Component names have 275 / 290 px but the fifth ingredient's name and unit have just 74 / 89 each while quantity gets 201. The editor retains the long ingredient internally while only a few letters fit. Save ends a 3,938 px page.

**Why It Hurts** — Checking similar ingredient names requires caret movement and scrolling back from Save.

**Recommended Fix** — Span name across both columns, split quantity/unit evenly, group optional and kid flags with their row and link validation failures to the exact ingredient.

### UX-F14 · P2 · Long labels clip · S · Frontend-only

**Where** — `/`, `/meals`, `/meals/:mealId`, `/settings`, SE + 390. `WeeklyPlanSection.tsx:1039`, `MealsPage.tsx:232-233`, `MealDetailPage.tsx:87-93`, `MealDetailPage.tsx:422`, `SettingsPage.tsx:1308-1309`.

**Observed / Repro** — Add a multiword title with one long unbroken token, a similarly formed ingredient and store. Normal words wrapped. Text right edges reached x=778 in the week, 757 in Meals, 1122 in the recipe heading, 706 for ingredient and 571 for store. The screenshot loses the suffix even though document overflow stays zero.

**Why It Hurts** — Imported titles, product variants and store locations can look identical.

**Recommended Fix** — Give flex children min-width zero and use overflow-wrap anywhere on readable labels. Keep full quantities and safety text visible. Assert text range bounds in addition to page width.

### UX-F15 · P2 · Failed photo overlaps recipe · S · Frontend-only

**Where** — `/meals/:mealId`, SE + 390. `MealPhoto.tsx:29-50`, `MealDetailPage.tsx:333-399`, `MealDetailPage.tsx:422`.

**Observed / Repro** — Block one cached image locally. The page loses 192 px across profiles and the 24-high photo controls sit over the title. MealPhoto returns null on error while the parent still offers Try another photo and Remove. An unpictured meal instead showed an icon, Find and Upload.

**Why It Hurts** — With a poor kitchen connection the top of the recipe becomes difficult to read just as the user needs it.

**Recommended Fix** — Have the parent render the placeholder on failure, reserve media space until resolved and anchor controls to an in-flow fallback. Check loaded, absent and rejected image requests.

### UX-F16 · P2 · Primary action contrast · XS · Frontend-only

**Where** — `/meals`, SE + 390. `index.css:27-32`, `MealsPage.tsx:96-103`.

**Observed / Repro** — Open Quick Seed Multiple, enter two lines and keyboard-focus Seed meals. Its 14 px white text on emerald measured 3.65:1 in both light captures, below 4.5:1 for normal text. Dark measured 7.99:1. ZIP and saved product text measured 17.49:1 light and 18.11:1 dark. Their 2 px focus shadows were visible against the subtle stone borders.

**Why It Hurts** — Low contrast makes the final submit label harder to read in bright light.

**Recommended Fix** — Darken the light primary fill until normal text reaches 4.5:1. Recheck default, focus and pressed states against both surfaces.

### UX-F17 · P3 · Finding saved meals · S · Frontend-only

**Where** — `/meals`, SE + 390. `MealsPage.tsx:447-475`, `MealsPage.tsx:497-537`, `MealsPage.tsx:600-603`.

**Observed / Repro** — Return to a populated library. Examples fit but precede Search at y=721 and the first sampled title at y=1035 on 390. The All view with 29 meals including candidates spans 18.99 / 14.42 screens. Search and source filters narrowed the list. The empty library already offers seeding.

**Why It Hurts** — Frequent lookup starts with scrolling past instructions aimed at first use.

**Recommended Fix** — Keep examples expanded for an empty library and put Search, status and a single Add disclosure first for returning households. Retain filter state on recipe return.

### UX-F18 · P3 · Secondary destination discovery · S · Frontend-only

**Where** — `/staples`, `/insights`, SE + 390. `StaplesPage.tsx:607-645`, `InsightsPage.tsx:168-193`, `InsightsPage.tsx:250-264`.

**Observed / Repro** — Staples has two nested 32-high tab strips. Both fit, but choosing Breakfasts & Lunches replaces the stock split. Select All exposed 21 recurring and 41 pantry starters. Insights showed readable metric cards and adjacent 24-high 4/8/16-week buttons. Bring These Back had zero real overdue meals. With a local intercepted overdue fixture the picker fit, disabled occupied Monday and displayed Added Tue after a simulated open-day update.

**Why It Hurts** — A household planning lunch must know to leave the week for Staples. Adjacent period buttons are easy to misselect.

**Recommended Fix** — Link to routines from the lunch editor and label the return path. Give period and day choices full-height tap areas and keep Added feedback on its card. The fixture verifies UI behavior only. Real eligibility uses `backend/app/insights/service.py:135-146`.

## 5. Strategic Usability & Flow Proposals

| Current Friction | Proposed Design | Trade-offs & Scope | Expected User Payoff |
|---|---|---|---|
| **Shop with one hand** · UX-F02, F06. Controls compete with product names on 39 rows. | Offer Shop mode with a large check/name row, quantity and store, saved product link and a separate actions disclosure. Keep checked rows in place until explicitly hidden. Put pantry matches and Undo in a reachable tray. | Frontend, M. Editing a store costs an extra tap. Preserve the ten-check scroll stability and normal planning view. | Check off items without precision tapping, recover an accidental dismissal at the shelf. |
| **Resume cooking** · UX-F12, F15. Steps begin 1,210 px down. | Cook opens a compact safety and prep summary followed by ingredient checks and one highlighted component step. Resume locally by meal revision, offer Reset and retain the read-first page. | Frontend, M. Local progress is device-specific. Invalidate it after edits and keep allergy warnings visible. | Return to the right component after interruptions without scrolling through media. |
| **Settings by task** · UX-F07, F08. Five independent saves span nearly eleven screens. | Start with linked sections for Household & Safety, Schedule & Appliances, Stores & Products, Profile and Account. Show unsaved counts, scoped Save and post-save status. | Frontend, L. Add section history and unsaved-navigation handling. Keep explicit allergy confirmation separate from preferences. | Jump directly to the right form and see whether the change persisted before leaving. |
| **Tonight first** · UX-F01, F10, F11. Zero dinner visible initially. | Lead with tonight, then a seven-row overview showing time limits, leftovers and exceptions. Expand a day to reroll, edit lunches or react. Keep Customize for week-wide changes and preview conflicts. | Frontend, L. One extra tap for secondary actions. Show pending generation and safety alerts even when collapsed. | Compare nights at a glance and protect deliberately customized days. |
| **Resume setup** · UX-F04, F09. Back or reload loses unsaved work. | Keep Back, progress and the next required action visible. Resume at the last confirmed checkpoint and show a compact summary of saved people and selections. | Frontend, M for same-tab drafts. Cross-device resume needs a separate persistence contract. Avoid saving sensitive drafts in shared browser storage. | Resume after interruptions without repeating the longest allergy and staple screens. |
| **Simplify mobile navigation** · UX-F07, F17, F18. Five tabs plus four sticky actions divide discovery. | Retain the five workflow tabs. Group Theme and Sign out inside Account. Link Deals from Shopping and Insights from This Week with visible return destinations. Keep direct secondary links in an overflow menu. | Frontend, M. Secondary destinations may take another tap. Track discoverability with tasks for finding an offer and reusing a favorite. | More space for large targets and fewer accidental exits, with clear entry points in the relevant workflows. |

## 6. Recommended Implementation Sprint Plan

Each increment is a separate reviewable change. Check both phone widths, both 390 themes and desktop parity against the same household. Keep QA-1 regression checks.

| Increment | Scope and decision | Acceptance |
|---|---|---|
| **UX6-A · Quick fixes** | Numeric draft handling and field-specific validation (F01, F03). | Clear → 4 yields 4 in both places, Tuesday remains Eat Out, malformed values trigger zero writes, fractions and legitimate clears still work. |
| **UX6-B · Quick fixes** | Shared mobile type and contrast, isolated header and destructive targets, URL grid and ingredient columns (F04, F05, F07, F13, F16). | Editing text ≥16 px, primary contrast ≥4.5:1, confirmed disruptive actions, three URLs fit and ingredient names get a full row. |
| **UX6-C · Quick fixes** | Shopping row layout, Restore and deal actions, long-label wrapping and failed image fallback (F02, F06, F14, F15). | Hit-test saved-row actions, check ten items without scroll jumps, verify title and controls never overlap with image failure. |
| **UX6-D · Decision required** | Pilot the Settings section index and dirty-state guard (F08) after owner approval of section names and save semantics. | Reach Profile and Products via one section choice, preserve or explicitly discard drafts and announce each save. |

**Product decision queue** — Review Shop mode and Cook mode against the simpler row and photo fixes before expanding scope. Prototype setup recovery (F09), tonight-first planning and larger pickers (F10–11), cooking continuity (F12), library search and secondary navigation (F17–18) separately. Decide whether the extra tap for editing or secondary destinations is acceptable. Keep the existing safety gate, read-first recipe and visible planning status from ADRs 0009, 0010 and 0017.
