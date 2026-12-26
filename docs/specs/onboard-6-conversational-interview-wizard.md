# Spec: ONBOARD-6 — Conversational Interview Onboarding Wizard & Two-Tier Taste Discovery

> **Spec ID:** `ONBOARD-6`  
> **Status:** Ready for Devin.ai *(frontend-only UX redesign — zero backend/API changes, zero DB migrations!)*  
> **Target Branch:** `feat/onboard-6-conversational-interview-wizard`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(high-craft consumer onboarding UX, progressive disclosure, smooth transitions & test updates)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** Latest `main` (post-`POLISH-7`, Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0017-household-profile-contract-pantry-inventory-and-onboarding-v2.md`, `frontend/src/pages/OnboardingPage.tsx`, `frontend/src/components/onboarding/`

---

## 1. Objective

Transform SupperGrid's 5-step onboarding wizard from a dense "forced configuration form" into a **warm, effortless ~60–90-second family interview** where new users never feel overwhelmed by dozens of open inputs, food blogs, or 60-item chip walls:
1. **Conversational Interview Tone:** Replace formal admin step titles with friendly kitchen questions and a reassuring subtitle (*"Takes about a minute — nothing is locked in, and you can adjust anything later in Settings."*).
2. **Progressive Disclosure Across Every Step ("Fast Path First, Fine-Tune Only If Wanted"):**
   - **Step 1 (Household):** Focus cleanly on family members + cooking nights; tuck extra appliances behind a compact expandable disclosure (*"Standard oven/stovetop assumed — + Add Air Fryer, Instant Pot, Grill…"*).
   - **Step 2 (Allergies):** Lead with an unmistakable 2-choice gate (**`No known food allergies`** 1-tap fast path vs. **`Yes — let's set allergies`** expanding per-person allergen cards), and **remove Likes & Dislikes text fields from onboarding** (keeping Likes/Dislikes in Settings while SupperGrid learns tastes naturally from meal feedback!).
   - **Step 3 (Two-Tier Dinner Tastes — Primary Redesign):**
     - **Tier 1 — Weeknight Vibe:** Clear descriptive Meal Style cards (`Flexible & Comfort-Friendly` / `Balanced Everyday` / `Health-Forward & Whole-Food`) **plus** non-mutually-exclusive multi-select **Weeknight Priorities** (`Quick weeknights ≤ 30 min`, `High-Protein`, `Veggie-Forward`, `Whole / Minimally Processed`, `Lighter / Lower-Carb`, `Budget-Friendly`, `Kid-Friendly Forks`) — all wired straight to existing backend fields!
     - **Tier 2 — Cuisine & Food Types (Guided Bias, No "Surprise me"):** All 14 curated cuisines with a live selection counter and gentle nudge to pick at least 1–2 styles so the planner always has genuine household taste bias.
     - **Collapsed Optional Power-User Imports:** Tuck Recipe URLs, Favorite Food Blogs, Quick Family Standbys, and Manual Favorite Meals cleanly behind **`+ Already have favorite recipes or food blogs? (optional)`** (`SmoothDisclosure`, closed by default).
   - **Step 4 (Staples):** Open with **2 effortless 1-tap preset cards** (`Standard Pantry Basics` pre-checked + optional `Common Weekly Regulars`) instead of 60+ chips wide open, with **`Fine-tune individual items`** tucked cleanly behind `SmoothDisclosure`.
   - **Step 5 (Stores):** Keep the crisp ZIP → local store logo picker → `Build My First Week` flow with warm conversational copy.

**Zero backend or database changes required** — every single selection persists through existing `/api/v1/households/*`, `/api/v1/meals/bulk`, and `/api/v1/staples/*` endpoints!

---

## 2. Scope & Exact Technical Requirements

### 2.1 Wizard Header & Stepper (`OnboardingPage.tsx`, `OnboardingStepper.tsx`)
- In `OnboardingPage.tsx`:
  - Update the reassuring subtitle to: `"Takes about a minute — nothing is locked in, and you can adjust anything later in Settings."`
  - Preserve `UX6-E` `sessionStorage` tab-session draft recovery, Step 2 allergy-gate clamping, and `POLISH-7`'s smooth `±36px` / `340ms` directional step glide + smooth scroll-to-top.
- In `OnboardingStepper.tsx`:
  - Update step labels to clean, concise interview labels:
    1. `Household`
    2. `Allergies` *(dropped `& Likes`!)*
    3. `Dinner Tastes`
    4. `Staples`
    5. `Stores`

### 2.2 Step 1 — *"Who's around the dinner table?"* (`HouseholdStep.tsx`)
- Heading: `Who's around the dinner table?`
- Keep **Family members** (Adults/Kids + Add/Remove) and **Which nights do we usually cook?** (`Mon–Fri` pre-selected) immediately visible and clean.
- **Collapse Kitchen Appliances by Default (`SmoothDisclosure`):**
  - Keep essential defaults (`oven`, `stovetop`, `sheet_pan`, `microwave`) active automatically without making the user tap them.
  - Render a quiet summary strip: `"Standard kitchen assumed (Oven, Stovetop, Sheet Pan, Microwave)"` plus compact removable chips for any extra appliances already selected (e.g., `Air Fryer`, `Instant Pot`).
  - Provide a clean toggle button (`min-h-11`, `aria-expanded`): **`Add extra appliances (Air Fryer, Instant Pot, Grill…)`** that smoothly reveals the full appliance chip grid via `<SmoothDisclosure>` (auto-expanded only if the user opens it; selected extras always persist cleanly through `wizardDraft` & `PATCH /api/v1/households/current`).

### 2.3 Step 2 — *"Any food allergies we should watch out for?"* (`AllergiesStep.tsx`)
- Heading: `Any food allergies we should watch out for?`
- Subtitle: `"We'll flag or block unsafe ingredients automatically across every recipe and shopping list."`
- **Remove `Likes & Dislikes` inputs from onboarding Step 2 completely!**
  - **Critical data-preservation invariant:** When hydrating existing `household_people` on re-entry, preserve each person's existing `likes` and `dislikes` arrays in memory and pass them back untouched on `PATCH /api/v1/households/people/{id}` so re-running onboarding NEVER wipes Likes/Dislikes previously configured in Settings!
- **Two-Choice Interview Gate:**
  - Show two clear, high-touch (`min-h-14`) choice cards/buttons right at the top:
    1. **`No known food allergies`** — 1-tap fast path that explicitly saves `confirm_allergies: true` (preserving existing people & setting `allergies_confirmed_at`) and immediately advances to Step 3!
    2. **`Yes — let's set allergies`** — toggles open (`SmoothDisclosure`) the per-person allergen cards (FDA Top 9 chips, custom allergen input, `"Keep out of all family meals"` checkbox when `>= 1` allergen is selected) + optional kitchen-wide allergies & dietary note, with the sticky footer `Save & Confirm Allergies` button!
  - If the household (or any family member) already has saved allergies on hydration/resume, auto-select `"Yes — let's set allergies"` so existing allergies are immediately visible!
  - Strictly preserve the `ADR-0005` / `ADR-0017` allergy safety gate (never auto-confirming allergies on mount or without explicit user action).

### 2.4 Step 3 — *"What does your family enjoy for dinner?"* (`FavoriteMealsStep.tsx` — Two-Tier Taste Interview)
- Heading: `What does your family enjoy for dinner?`
- Subtitle: `"Tell us your weeknight vibe and favorite cuisines—SupperGrid will build a varied first week automatically."`

#### Tier 1 — Weeknight Vibe (Descriptive & Non-Mutually-Exclusive)
1. **1A — Overall Meal Style** *(pick 1 base style via 3 clear descriptive cards, `role="radiogroup"`, `aria-label="Overall meal style"`, defaulting to `session.household.health_focus ?? 'balanced'`)*:
   - **Flexible & Comfort-Friendly** (`flexible`) — *"Hearty classics, cozy pastas, casseroles, and crowd-pleasing favorites."*
   - **Balanced Everyday** (`balanced`) — *"A mix of comforting weeknight staples and fresh, veggie-paired dinners."*
   - **Health-Forward & Whole-Food** (`healthy`) — *"Lean proteins, generous vegetables, whole grains, and lighter sauces most nights."*
2. **1B — What matters most on weeknights?** *(multi-select chips, NOT mutually exclusive — pick any that fit!)*:
   - **Quick weeknights (`≤ 30 min`)** — *"Aim for 30-minute active cook times Mon–Fri"* *(when toggled ON, saves `max_active_minutes: 30` on planned Mon–Fri weekday slots via `PUT /api/v1/households/schedule`, preserving existing day types & weekend schedules!)*
   - **High-Protein** (`high_protein`) — *"Filling, protein-centered mains"*
   - **Veggie-Forward** (`veggie_forward`) — *"Extra vegetables built into every plate"*
   - **Whole / Minimally Processed** (`whole_foods`) — *"Fresh ingredients over packaged shortcuts"*
   - **Lighter / Lower-Carb** (`lower_carb`) — *"Skips heavy starches when possible"*
   - **Budget-Friendly** (`budget_friendly`) — *"Affordable everyday ingredients & deals"*
   - **Kid-Friendly Forks** (`enable_kid_forks`) — *"Easy side-by-side tweaks for picky eaters"* *(auto-checked by default if the household has any `role === 'kid'` members from Step 1, and freely toggleable!)*

#### Tier 2 — Cuisine & Food Types (Guided Bias — NO "Surprise me" Button!)
- Heading: `Which cuisines & dinner styles do you enjoy?`
- Subtitle + live counter: `"Pick at least 2–3 styles so your weekly menu reflects what you actually love."` + subtle live status pill (`"{N} selected"` — calm hint `"Pick at least 2 for great variety"` when `< 2`, emerald `"Great mix — {N} selected"` once `>= 2`).
- Render all 14 curated cuisines from `/api/v1/households/cuisines` as clean, tactile multi-select chips (`min-h-11`, `aria-pressed`).
- **NO "Surprise me" button** — encourage the user to express real cuisine bias!
- **Gentle Guidance on Submit:** When the user clicks **`Save & Continue`**, if `cuisines.length === 0` AND no custom favorite meals/URLs were added, show a friendly inline alert right above the cuisine grid (`"Pick at least 1–2 cuisines you enjoy so SupperGrid knows what kind of dinners to suggest."`) and scroll/focus the cuisine section instead of advancing with zero food bias. *(Keep an unobtrusive `"Skip for now"` secondary button in the footer only if needed, OR require at least 1 cuisine on `Save & Continue` while `"Skip for now"` remains clearly secondary.)*

#### Collapsed Optional Power-User Imports (`SmoothDisclosure`, Closed by Default)
- Render a single clean expandable trigger (`min-h-11`, `aria-expanded`):
  - **`Already have favorite recipes or food blogs? (optional)`** *(auto-opens if the user already has draft/saved blogs, URLs, or manual meals on resume!)*
- Inside `<SmoothDisclosure>`:
  - **Quick Family Standbys** (the 6 tappable inspiration chips like `Beef tacos`, `Spaghetti & meatballs`, etc. that append into favorite meals in 1 tap)
  - **Recipe URLs** (growing validated URL list with batch paste & `>= 44×44` remove buttons)
  - **Favorite Food Blogs** (suggested blog chips + custom domain form)
  - **Type Your Own Favorite Meals** (`aria-label="Manual favorite meals"`, multiline textarea)
- On `Save & Continue`:
  1. `PATCH /api/v1/households/current` with `{ health_focus, nutrition_goals, enable_kid_forks, preferred_cuisines, preferred_recipe_sites }`.
  2. If `quickWeeknights` changed (or was toggled on), fetch/reconcile current schedules and `PUT /api/v1/households/schedule` applying `max_active_minutes: 30` to planned Mon–Fri days (never clobbering custom day types or weekend days!).
  3. If any new URLs or manual favorite meals exist (not already in `importedEntries`), call `POST /api/v1/meals/bulk` just as today.
  4. Persist `healthFocus`, `nutritionGoals`, `quickWeeknights`, `enableKidForks` cleanly in `wizardDraft.ts` alongside existing Step 3 draft fields!

### 2.5 Step 4 — *"What basics do you already keep on hand?"* (`StaplesStep.tsx`)
- Heading: `What basics do you already keep on hand?`
- Subtitle: `"We'll automatically mark pantry basics as 'already at home' so they don't clutter your grocery list."`
- **Two Clean 1-Tap Preset Cards (Visible Immediately, Replacing the Open 60-Chip Wall):**
  1. **`Standard Pantry Basics`** *(pre-selected ON by default for fresh onboarding when no prior staples exist!)*:
     - Description: *"Salt, olive oil, garlic, butter, basic spices & cooking staples — auto-marked 'In pantry' on your shopping list."*
     - Toggling ON selects all starter `always_on_hand` items; toggling OFF clears all starter `always_on_hand` items.
  2. **`Common Weekly Regulars`** *(optional, unchecked by default)*:
     - Description: *"Milk, eggs, bread, fruit & everyday staples — auto-added to every weekly shopping list."*
     - Toggling ON selects a sensible subset (or all starter `buy_regularly` basics); toggling OFF clears starter `buy_regularly` items.
- **Collapsed Fine-Tune Disclosure (`SmoothDisclosure`, closed by default):**
  - Clean toggle button (`min-h-11`, `aria-expanded`): **`Fine-tune individual items ({selected.size} selected)`**
  - Smoothly expands the existing two-tab folder panel (`Always in my pantry` vs. `Buy regularly`, `GlidingTabs` / `role="tablist"`) + grouped chips + `Add custom staple` form!
  - Keeping preset cards and the fine-tune chip set 100% synchronized so tapping individual chips updates the count cleanly!

### 2.6 Step 5 — *"Where do you like to grocery shop?"* (`StoresStep.tsx`)
- Heading: `Where do you like to grocery shop?`
- Subtitle: `"Enter your ZIP code to find nearby stores and weekly flyer deals."`
- Keep existing ZIP discovery, store logo tiles, draft persistence, and `Build My First Week` launch screen unchanged!

---

## 3. Existing Test Updates Required
Update onboarding assertions cleanly to match the lighter interview UI while keeping 100% of functional & safety coverage:
- `frontend/e2e/01-onboarding-and-auth.spec.ts`:
  - Step 1: click `Add extra appliances` disclosure before clicking `Air Fryer`.
  - Step 2: verify heading `Any food allergies we should watch out for?` and 1-tap `No known food allergies`.
  - Step 3: verify Tier 1 Vibe (`Balanced Everyday`, toggle e.g. `Quick weeknights` / `High-Protein`), Tier 2 Cuisine (`Mexican / Tex-Mex`), then expand `Already have favorite recipes or food blogs?` before exercising blog chips, manual favorites, and growing Recipe URLs list!
  - Step 4: verify preset cards (`Standard Pantry Basics` pre-selected) and expand `Fine-tune individual items` before adding custom staple `Chicken` and `Buy regularly` → `Milk`.
- `frontend/src/tests/onboarding_and_staples.test.tsx`:
  - Update Step 1–4 unit tests for the new disclosures and removed Step 2 Likes/Dislikes inputs (adding a regression test verifying existing person `likes`/`dislikes` in DB are preserved untouched when Step 2 saves!).
  - Add unit tests for Step 3 Tier 1 (`health_focus`, `nutrition_goals`, `quickWeeknights` 30-min Mon–Fri schedule update, `enable_kid_forks`) + Tier 2 zero-cuisine inline validation nudge (confirming no `"Surprise me"` button exists!).
  - Add unit tests for Step 4 preset card toggles syncing cleanly with `Fine-tune individual items`.

---

## 4. Non-Goals (Do Not Scope-Creep)
- Do **NOT** modify `backend/app/`, `extension/`, or database schemas.
- Do **NOT** add a `"Surprise me"` auto-pick button on Step 3.
- Do **NOT** weaken the Step 2 allergy confirmation gate or remove Likes/Dislikes from `SettingsPage.tsx`!

---

## 5. Verification & Acceptance Criteria
- All 5 onboarding steps feel light, conversational, and scannable on `375×667`, `390×844` (Light & Dark), and `1440×900` with zero horizontal overflow.
- `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass cleanly.
- Full offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green across desktop and mobile.
