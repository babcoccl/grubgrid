# Spec: ONBOARD-4 — Reconfigured 5-Step Onboarding Wizard & Animated First-Week Launch Screen

> **Spec ID:** `ONBOARD-4`  
> **Status:** Ready for Devin.ai *(run after `ONBOARD-3` merges to `main`)*  
> **Target Branch:** `feat/onboard-4-onboarding-v2-wizard-and-launch`  
> **Recommended Devin Model:** Lite *(pure frontend wizard + animated launch screen wired against merged, strongly-typed `ONBOARD-1`–`3` APIs; zero migrations; 100% offline Vitest & Playwright E2E)*  
> **Prerequisites:** `ONBOARD-1`, `ONBOARD-2`, and `ONBOARD-3` merged (`main` at Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`

---

## 1. Objective

Rebuild `frontend/src/pages/OnboardingPage.tsx` into a polished, family-first **5-step setup wizard** (after Step 0 Create Account on `/register`) followed by a **transparent, animated First-Week Launch Screen** that generates the household's LLM profile, scans local deals, plans a sample week, streams live recipe enrichment progress, and populates the first shopping list before landing on This Week (`ADR-0017`).

### Exact 5-Step Flow (+ Animated Launch)
- **Step 0 — Create Account:** Existing `/register` page (already redirects brand-new non-invited households straight to `/onboarding`).
- **Step 1 — Define Household (`Required / Defaults Prefilled`):**
  - **Family Members:** Quick family size controls (`+ Add family member` / stepper) + clean editable member rows: `Name` + `Adult` / `Kid` role toggle (pre-populates Adult #1 with the signed-in user's `display_name` when no `household_people` exist yet, and allows adding/removing members effortlessly!).
  - **Cooking Appliances *(Optional)*:** Visual chip grid from `GET /api/v1/households/appliances` (`Oven`, `Stovetop`, `Sheet Pan`, `Microwave` pre-selected; 1-tap chips for `Air Fryer`, `Instant Pot`, `Slow Cooker`, `Grill`, etc. with `aria-pressed`).
  - **Default Dinner Nights:** Sun–Sat toggle pills defaulting to **Mon–Fri** (5 nights), persisting directly to `PUT /api/v1/households/schedules` (`planned_meal` for selected days, `skip` for unselected days) and `default_dinners_per_week` via `PATCH /api/v1/households/current`.
- **Step 2 — Allergies & Preferences (`Required Allergy Gate`):**
  - Prominent **`No known allergies`** 1-tap button (confirms `allergies_confirmed_at` cleanly while still letting users optionally enter likes/dislikes below or continue immediately!).
  - **Per-Member Allergy & Preference Cards** (rendering one card per family member created in Step 1!):
    - Assign FDA Top 9 + custom allergens directly to each individual person (`household_people.allergies`).
    - Clear toggle per allergic member: **`Keep out of all family meals`** (`block_household_plan`, explaining default off = bold named alert + swap note; on = hard-blocks meals for everyone!).
    - Optional per-member **Food preferences** (quick chips / tag inputs for **Likes** and **Dislikes** saved to `household_people.likes` and `household_people.dislikes`!).
  - Optional household-wide allergy / dietary note fallback (in case a user skipped adding family members or wants kitchen-wide exclusions).
  - Clicking **`Confirm & Continue`** saves per-member updates (`PATCH /api/v1/households/people/{person_id}`) and confirms household allergies (`PATCH /api/v1/households/current` with `confirm_allergies: true`).
- **Step 3 — Favorite Meals *(Optional)*:**
  - **Preferred Cuisines:** 1-tap multi-select chips from `GET /api/v1/households/cuisines` (`aria-pressed`) saved to `preferred_cuisines`.
  - **Favorite Food Blogs (Root Domains):** Quick-add suggestions (`budgetbytes.com`, `skinnytaste.com`, `seriouseats.com`, `halfbakedharvest.com`, `recipetineats.com`, `sallysbakingaddiction.com`) + custom domain input saved to `preferred_recipe_sites` (automatically stripping `https://`, `www.`, and paths down to root domain!).
  - **Recipe URLs to Scrape:** Clean multi-line input (`placeholder="https://www.budgetbytes.com/..."`, one URL per line) for direct recipe scraping.
  - **Manual Favorite Meal Descriptions:** Quick inspiration chips + multi-line input (`placeholder="Beef tacos — plain beef for kids, frozen Spanish rice\nSheet-pan chicken & broccoli"`) for casual favorites.
  - Both URLs and casual descriptions submit together via `POST /api/v1/meals/bulk` (`auto_enrich: true`, capped cleanly at 30 total). Clean **`Skip`** button if the family wants SupperGrid to invent their whole first week!
- **Step 4 — Staples *(Optional)*:**
  - Two clean tabs (matching `StaplesPage.tsx` from `ONBOARD-1`!):
    1. **`Always in my pantry`** *(default active tab — "Auto-marked 'Already Have It' on your weekly shopping list")*:
       - Displays the ~42 pre-seeded pantry items grouped into **Oils & Vinegars**, **Spices & Seasonings**, **Sauces & Condiments**, and **Baking & Dry Goods** as fast, scannable multi-select chips (`aria-pressed`)!
       - Includes a prominent 1-click **`Select all standard basics`** / **`Clear`** helper button + quick custom item input so a user can configure 35+ pantry staples in **two taps** instead of typing!
    2. **`Buy regularly`** *("Auto-added to every weekly shopping list")*:
       - Displays the ~22 recurring weekly staples (Breakfast & Dairy, School Lunch & Produce, Frozen & Household) as fast selectable chips + custom item input.
  - Saves both sets cleanly via `POST /api/v1/staples/bulk` (preserving each item's `stock_mode`). Clean **`Skip`** button!
- **Step 5 — Stores (`Local ZIP Discovery + Real Logos`):**
  - **ZIP code input** (`id="zip"`, 5-digit US ZIP) that queries `GET /api/v1/households/stores/discover?zip_code={zip}` (debounced on valid 5-digit ZIP + explicit `"Find local stores"` button so users get instant feedback!).
  - Displays local grocery chains with **real store logos** (`<StoreEmblem slug={...} name={...} logoUrl={preset.logo_url} size="md" />` from `ONBOARD-2`), store names, and `StoreCapabilityBadge` (`Digital Cart` vs `Manual List`), plus custom store text input.
  - Saves `zip_code` (`PATCH /api/v1/households/current`), saves selected stores (`POST /api/v1/households/stores/bulk`, including `logo_url` and setting `is_primary_curbside: true` on the first selected store if none exists yet!), and launches the **Animated First-Week Launch Screen**!
- **Step 6 — Animated Onboarding Launch & First-Week Generation Screen:**
  - Triggered immediately on clicking **`Finish & Build My First Week`** from Step 5 (with an optional subtle secondary link **`Finish without sample week`** that runs only `POST /households/profile/generate` and navigates straight to `/`, keeping power users happy too!).
  - Displays a warm, animated, transparent step-by-step progress card showing **exactly what SupperGrid is doing behind the scenes** in real time:
    1. **Building your Household Profile** (`POST /api/v1/households/profile/generate`) — *"Combining your family, allergies, appliances, cuisines & pantry into a standardized AI planning contract…"*
    2. **Scanning local weekly deals** (`POST /api/v1/deals/refresh`, skipped cleanly if no ZIP or no flyer-supported stores; non-fatal if Flipp is slow/unavailable) — *"Checking this week's flyers near {zip}…"*
    3. **Planning your sample week** (`POST /api/v1/meal-plans/generate`) — *"Matching favorites, local deals & web recipes to your dinner nights…"*
    4. **Writing full recipes & matching dish photos** (live polling `GET /api/v1/meal-plans/current` every `1500ms`) — displays a live progress counter (`Preparing recipes: 3 of 5 ready…`) and the actual planned meal titles ticking from pulsing amber spinner → green checkmark as each finishes!
    5. **Populating your first shopping list** (`POST /api/v1/shopping-lists/generate`, fired automatically as soon as `pending === 0` and `failed === 0`) — *"Merging ingredients & auto-checking your pantry staples…"*
  - **Resilience & Escape Valve:**
    - If any single stage fails non-fatally (e.g., Flipp deals timeout, or 1 meal fails enrichment), show a clear, calm notice (never a crash!) and let the user continue.
    - After 25 seconds (or immediately if any meal enters `failed`), display a friendly secondary button **`Continue to This Week now`** so the user is never trapped on the launch screen!
    - Once Stage 5 finishes cleanly (brief 800ms `"All set!"` celebration state), automatically invalidate `['meal-plan']`, `['shopping-list']`, `['meals']`, `['staples']`, `['stores']`, `['household-profile']`, refresh auth session, and navigate to **`/`** (This Week)!

### Explicit Non-Goals (Out of Scope for ONBOARD-4)
- **Zero backend changes and zero Alembic migrations** (all APIs are already shipped by `ONBOARD-1`–`3`!).
- Do **NOT** break mobile `390px` viewport responsiveness (zero horizontal overflow across all 5 steps and the launch screen!).

---

## 2. Frontend Implementation Details (`frontend/`)

1. **Component Modularity:**
   - Keep `OnboardingPage.tsx` clean and readable by extracting focused sub-components under `frontend/src/components/onboarding/` (e.g., `OnboardingStepper.tsx`, `HouseholdStep.tsx`, `AllergiesStep.tsx`, `FavoriteMealsStep.tsx`, `StaplesStep.tsx`, `StoresStep.tsx`, `OnboardingLaunchScreen.tsx`).
2. **Stepper Bar:**
   - 5 labeled steps: `Household` → `Allergies` → `Favorites` → `Staples` → `Stores` (clean numbered pills on mobile, labels visible on `sm+`, active step `aria-current="step"`, completed steps with green checkmarks).
3. **Re-Entry / Existing Data Hydration:**
   - If a user refreshes mid-wizard or revisits `/onboarding`, hydrate existing `household_people`, `appliances`, `schedules`, `preferred_cuisines`, `preferred_recipe_sites`, `zip_code`, and `stores` cleanly without duplicating existing people or stores! (Upsert/skip existing person names cleanly or track `person.id` for existing rows vs creating new rows on Step 1 save.)
4. **Accessibility & Mobile Hygiene (`HARDEN-2` standards):**
   - Every toggle chip (`appliances`, `dinner nights`, `allergens`, `cuisines`, `pantry staples`, `stores`) uses `aria-pressed`.
   - Zero horizontal overflow at `390px` mobile width across every single step and the launch screen (`min-w-0`, `flex-wrap`, responsive grids).
   - Respect `prefers-reduced-motion` on launch screen animations (`motion-safe:animate-pulse`, `motion-safe:animate-spin`).

---

## 3. Testing & Acceptance Criteria

All tests MUST run **100% offline**.

### Frontend Vitest (`npm run test`)
- Update `frontend/src/tests/onboarding_and_staples.test.tsx`:
  1. Verifies Step 1 creates/saves family members (Adult/Kid), appliances, and Mon–Fri default dinner schedule.
  2. Verifies Step 2 confirms allergies (`No known allergies` fast path AND per-member allergen + dislike assignment with `block_household_plan` toggle).
  3. Verifies Step 3 saves preferred cuisines, normalized food blog root domains, recipe URLs, and casual favorite meals.
  4. Verifies Step 4 renders both `Always in my pantry` (with `Select all standard basics` helper) and `Buy regularly` tabs and submits `stock_mode` accurately.
  5. Verifies Step 5 discovers stores by ZIP with real logo rendering (`StoreEmblem`) and saves selected stores.
  6. Verifies the Animated Launch Screen executes `POST /profile/generate` → `POST /deals/refresh` → `POST /meal-plans/generate` → polls enrichment to completion → `POST /shopping-lists/generate` → navigates to `/`, AND verifies the `"Continue to This Week now"` fallback appears cleanly if a recipe fails enrichment.

### Playwright E2E (`scripts/run_e2e.sh`)
- Update `frontend/e2e/01-onboarding-and-auth.spec.ts` (`register, complete all 5 onboarding steps...`) to walk through the new 5-step wizard:
  - Step 1: confirm Adult #1 + add a Kid (`Emma`), toggle an appliance (`Air Fryer`), keep Mon–Fri dinner nights.
  - Step 2: confirm `No known allergies` (or assign a kid dislike + confirm).
  - Step 3: pick a cuisine (`Mexican / Tex-Mex`), add a preferred blog (`budgetbytes.com`), add 2 favorite meals.
  - Step 4: pick pantry essentials (`Always in my pantry`) and 1 recurring staple (`Buy regularly`).
  - Step 5: enter ZIP `04101`, pick a discovered store (`Aldi`), click `Finish & Build My First Week`.
  - Verify the animated launch screen completes cleanly and lands on `/` with a **generated sample week** already visible, **and** navigating to `/shopping` shows a **populated shopping list** (with pantry-on-hand items auto-checked!), `/staples` shows both modes persisted, `/meals` shows the 2 favorite meals, and `/settings` shows the saved ZIP, cuisines, family members, and generated Household Profile!
- Verify ALL **31/31** Playwright E2E tests pass cleanly (including Desktop + Mobile `390px` zero horizontal overflow!).

### Quality Gates (`AGENTS.md`)
- Backend: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q` *(confirm zero regressions)*.
- Frontend: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- Extension: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
- E2E: `scripts/run_e2e.sh` (all 31/31 green, run twice back-to-back to verify zero flakiness!).
