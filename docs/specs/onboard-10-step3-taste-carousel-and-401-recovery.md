# Spec: ONBOARD-10 — Step 3 Dinner-Tastes Mini-Wizard Carousel & Stale-Session `401` Recovery

> **Spec ID:** `ONBOARD-10`  
> **Status:** Ready for Devin.ai *(run after `ONBOARD-9` merges — frontend-only, zero DB migrations!)*  
> **Target Branch:** `feat/onboard-10-step3-carousel-and-session-401-recovery`  
> **Recommended Devin Model:** **Claude Opus 5.6** *(sleek horizontal carousel micro-wizard UX + clean auth `401` recovery + test updates)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `ONBOARD-9` merged to `main` (Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `frontend/src/components/onboarding/FavoriteMealsStep.tsx`, `frontend/src/api/client.ts`, `frontend/src/auth/AuthContext.tsx`

---

## 1. Objective

Solve two concrete onboarding friction points observed in live testing:
1. **Step 3 Vertical Scroll Fatigue → Bite-Sized 4-Card Mini-Wizard Carousel (`FavoriteMealsStep.tsx`):**
   - Today, Step 3 (`Dinner Tastes`) stacks Overall Meal Style, 7 Weeknight Priorities, 14 Cuisines, 6+ Food Blog cards, and Specific Recipe Imports vertically on one long scrolling screen.
   - Refactor Step 3 into a sleek **4-pane horizontal mini-wizard** inside Step 3 where the user answers **one crisp question at a time** with smooth directional horizontal slides (`±36px`, `340ms`, matching `POLISH-7` and respecting `prefers-reduced-motion`):
     - **Pane 1 of 4 (`Meal Style`):** *"What's your overall meal style?"* (single choice — tapping a card highlights it and glides smoothly to Pane 2 after a brief `220ms` visual confirmation beat, while `Next` also works for keyboard/default selection!)
     - **Pane 2 of 4 (`Priorities`):** *"What matters most on weeknights?"* (multi-select chips — advances via footer `Next`)
     - **Pane 3 of 4 (`Cuisines`):** *"Which cuisines & dinner styles do you enjoy?"* (multi-select 14 cuisines with guided `>= 1` validation nudge — advances via footer `Next`)
     - **Pane 4 of 4 (`Blogs & Recipes`):** *"Any food blogs or favorite recipes to inspire us?"* (6 smart-matched descriptive blog cards tailored to Panes 1–3 + `Browse all 25 blogs by theme` + collapsed specific-recipe imports — finishes Step 3 via footer `Save & Continue`)
2. **Eliminate Cryptic `"Could not load cuisines: Authentication required"` Errors on Expired Sessions (`client.ts` & `AuthContext.tsx`):**
   - Because `AuthContext` caches `['session']` with `staleTime: Infinity` and `api` (`openapi-fetch`) has no `401` interceptor, if a user's 7-day JWT session cookie expires (or they signed out in another tab) while a tab is open, navigating to Step 3 triggers `401` on `GET /api/v1/households/cuisines` and leaves the user stuck on a broken half-loaded screen with a red `"Authentication error"` banner.
   - Add a clean global `401` response handler in `frontend/src/api/client.ts` wired to `AuthContext` so any expired authenticated API call clears the stale `['session']` cache and redirects smoothly to `/login` with a friendly notice (*"Your session expired — please sign in again."*).

---

## 2. Exact Technical Requirements

### 2.1 Step 3 Four-Pane Mini-Wizard Carousel (`frontend/src/components/onboarding/FavoriteMealsStep.tsx`, `wizardDraft.ts`)
1. **Sub-Step State & Direction (`subStep: 1 | 2 | 3 | 4`):**
   - Add `subStep?: 1 | 2 | 3 | 4` to `WizardDraft['favoriteMeals']` in `wizardDraft.ts`.
   - Initialize `subStep` from `initialDraft?.subStep ?? 1` (defaulting to `1` on fresh entry; if the user clicks `Back` from Step 4 `Staples`, restoring their saved `subStep` (`4`) feels natural like flipping back one page!).
   - Track `subDirection: 1 | -1 | null` so moving forward (`1 → 2 → 3 → 4`) glides in from `+36px` (`--sg-step-x: 36px`, `sg-step-enter`) and moving backward (`4 → 3 → 2 → 1`) glides in from `-36px`, keeping the Step 3 progress bar and sticky `OnboardingStepFooter` completely stationary (and collapsing cleanly to `0ms` under `prefers-reduced-motion: reduce`)!
   - Smoothly scroll to top of Step 3 card and move focus cleanly to the active sub-step heading on sub-step transitions.
2. **Compact Sub-Step Progress Header (Top of Step 3 Card):**
   - Show a sleek, low-profile progress strip indicating position within Step 3:
     - 4 clickable progress pills/segments: **`1. Style`** · **`2. Priorities`** · **`3. Cuisines`** · **`4. Blogs`** (compact `Question X of 4` + 4 horizontal progress bars/dots on narrow `375px` phones, full short labels on `sm:`+).
     - Tapping an earlier or already-visited pill jumps directly to that sub-step (gating jump to `4` only if `subStep === 3` has `>= 1` cuisine or allowing jumping back freely!).
3. **The 4 Clean Panes (Zero Vertical Scroll Fatigue!):**
   - **Pane 1 (`Meal Style`):**
     - Heading: `What's your overall meal style?`
     - Renders the 3 descriptive radio cards (`Flexible & Comfort-Friendly`, `Balanced Everyday`, `Health-Forward & Whole-Food`).
     - **Tactile Auto-Advance on Selection:** Clicking a meal style card immediately updates `healthFocus` (showing the emerald selected ring + checkmark) and schedules a smooth auto-advance to Pane 2 after `220ms` (`0ms` under reduced motion; cancel timeout cleanly on unmount or manual `Next`/`Back` click so double-advance can NEVER happen!).
     - Footer right button: **`Next`** (`<ArrowRight />`) so keyboard users or users happy with the pre-selected `Balanced Everyday` can advance without re-clicking the card.
   - **Pane 2 (`Weeknight Priorities`):**
     - Heading: `What matters most on weeknights?` + subtle `Optional` badge (`Pick any that fit your family`).
     - Renders `Quick weeknights (≤ 30 min)`, the 5 `NUTRITION_PRIORITIES`, and `Kid-Friendly Forks` (preserving exact default/auto-check logic when kids exist!).
     - **Multi-select (never auto-advances!)** — user taps **`Next`** in the lower-right footer.
   - **Pane 3 (`Cuisines & Dinner Styles`):**
     - Heading: `Which cuisines & dinner styles do you enjoy?` + live counter (`Pick at least 2 styles for great variety` → `Great mix — {N} selected`).
     - Renders all 14 curated cuisine chips from `GET /api/v1/households/cuisines` (still NO `"Surprise me"` button!).
     - Clicking **`Next`** validates `cuisines.length > 0` (or shows the friendly inline nudge `"Pick at least 1–2 cuisines you enjoy so SupperGrid knows what kind of dinners to suggest."` right above the chips if none selected — keeping an unobtrusive `Skip` option ONLY if the user already has imported recipes/URLs in draft).
   - **Pane 4 (`Food Blogs & Optional Recipes`):**
     - Heading: `Any food blogs or favorite recipes to inspire us?` + subtle `Optional` badge.
     - Renders `<RecipeSitePicker mode="onboarding" ... />` (showing the 6 smart-matched descriptive blog cards dynamically ranked from Panes 1–3 + `Browse all 25 blogs by theme`), followed by the collapsed `<SmoothDisclosure>` **`Already have specific recipes to import? (optional)`** (Quick Family Standbys, Recipe URLs growing list, Manual Favorite Meals).
     - Footer right button: **`Save & Continue`** (runs the existing `save` mutation: `PATCH /households/current`, optional Mon–Fri 30m `PUT /households/schedule`, optional `POST /meals/bulk`, and advances to Step 4 `Staples`!).
4. **Unified Footer Controls (`OnboardingStepFooter`):**
   - Left **`Back`** button: on Pane 1 → calls `onBack()` (Step 2 Allergies); on Panes 2–4 → steps back one sub-pane (`subStep - 1`).
   - Right primary button: **`Next`** on Panes 1–3; **`Save & Continue`** on Pane 4.
   - Keep `save.error` cleanly visible above the footer.

### 2.2 Stale-Session `401` Recovery (`frontend/src/api/client.ts`, `frontend/src/auth/AuthContext.tsx`, `frontend/src/auth/LoginPage.tsx`)
1. Register a lightweight `openapi-fetch` `onResponse` middleware on `api` in `frontend/src/api/client.ts`:
   - When `response.status === 401` AND the request pathname is **NOT** `/api/v1/auth/me`, `/api/v1/auth/login`, `/api/v1/auth/register`, or `/api/v1/auth/logout`:
     - Invoke a registered `onUnauthorized` callback (wired by `AuthProvider` on mount!).
2. In `AuthContext.tsx`:
   - On `onUnauthorized`: if a cached session was present (`queryClient.getQueryData(SESSION_KEY) !== null`), set a one-shot session-expired notice flag (e.g. `sessionStorage.setItem('suppergrid:session-expired', '1')`), clear `['session']` to `null`, drop non-session queries, and let `<ProtectedRoute>` redirect cleanly to `/login`!
   - Guard against duplicate fires if multiple parallel queries `401` at once (idempotent when `SESSION_KEY` is already `null`).
   - **Never** interfere with expected `401`s on `/api/v1/auth/me` (signed-out initial probe) or `/api/v1/auth/login` (wrong password test in `01-onboarding-and-auth.spec.ts`!).
3. In `LoginPage.tsx`:
   - If `sessionStorage.getItem('suppergrid:session-expired') === '1'`, show a calm informational banner (`role="status"`): `"Your session expired — please sign in again."` and clear the flag on mount or successful login.

---

## 3. Existing Test Updates Required
- **`frontend/e2e/01-onboarding-and-auth.spec.ts`:**
  - Step 3 walkthrough:
    - Pane 1: verify `Balanced Everyday` is selected, click `Next` (or click a style card and wait for Pane 2).
    - Pane 2: verify `Kid-Friendly Forks` is pressed, toggle `Quick weeknights` & `High-Protein`, click `Next`.
    - Pane 3: verify no `"Surprise me"` button, click `Next` with 0 cuisines to confirm inline nudge, select `Mexican / Tex-Mex`, click `Next`.
    - Pane 4: select `Budget Bytes` blog card, expand `Already have specific recipes to import?`, test Recipe URLs + Manual favorite meals, click `Save & Continue`!
  - Mobile `@mobile` onboarding test: walk Panes 1–4 with `expectNoHorizontalOverflow(page)` at `390px` (and `375px`).
- **`frontend/src/tests/onboarding_and_staples.test.tsx`:**
  - Update Step 3 unit tests for the 4-pane flow (including testing Pane 1 click auto-advance to Pane 2, Back navigation across panes without losing selections, Pane 3 zero-cuisine validation nudge, and draft reload resuming the active `subStep`).
  - Add a unit test verifying an unexpected `401` on a protected endpoint (like `/api/v1/households/cuisines`) clears the stale session cleanly and shows `"Your session expired — please sign in again."` on `/login`, while wrong-password `401` on `/api/v1/auth/login` still shows the normal login error!

---

## 4. Non-Goals (Do Not Scope-Creep)
- Do **NOT** modify `backend/app/`, `extension/`, or database schemas.
- Do **NOT** add a third-party carousel library (use pure CSS directional transitions matching `POLISH-7`!).
- Do **NOT** weaken `prefers-reduced-motion`, `>= 16px` mobile inputs, `>= 44×44` primary touch targets, or `ONBOARD-6`/`ONBOARD-7` persistence behavior.

---

## 5. Verification & Acceptance Criteria
- Each of Step 3's 4 sub-panes fits comfortably on a `390×844` phone screen without overwhelming vertical scroll or horizontal overflow (`375px` & `390px`, Light & Dark).
- Clicking an Overall Meal Style card on Pane 1 visibly selects it and smoothly glides into Pane 2 (with zero double-advance if `Next` is clicked).
- An expired session (`401`) cleanly redirects to `/login` with the session-expired notice instead of leaving cryptic red auth errors inside `/onboarding`.
- `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass cleanly.
- Full offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green across desktop and mobile.
