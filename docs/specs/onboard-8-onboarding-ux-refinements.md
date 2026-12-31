# Spec: ONBOARD-8 — Onboarding UX Refinements (Direct Appliance Pills, Allergy Screen Cleanup & Unified Food Blog Expander)

> **Spec ID:** `ONBOARD-8`  
> **Status:** Ready for Devin.ai *(frontend-only UX polish — zero backend/API changes, zero DB migrations!)*  
> **Target Branch:** `feat/onboard-8-onboarding-ux-refinements`  
> **Recommended Devin Model:** **Lite** *(focused 4-file frontend polish + Vitest & Playwright E2E updates)*  
> **Outpost Required:** **No** *(100% offline Vitest + Playwright E2E; zero backend or LLM edits)*  
> **Prerequisites:** Latest `main` (post-`ONBOARD-7`)  
> **Reference Docs:** `AGENTS.md`, `frontend/src/components/onboarding/HouseholdStep.tsx`, `frontend/src/components/onboarding/AllergiesStep.tsx`, `frontend/src/components/onboarding/wizardDraft.ts`, `frontend/src/components/RecipeSitePicker.tsx`, `frontend/src/components/onboarding/FavoriteMealsStep.tsx`

---

## 1. Objective

Incorporate direct live-testing UX feedback across Steps 1–3 of the onboarding wizard so every screen feels cleaner, less redundant, and more intuitive:

1. **Step 1 (`HouseholdStep.tsx`) — Direct Appliance Pills Only (No Dropdown):** Replace the awkward `"Add extra appliances"` dropdown (which opened to reveal additional pills while duplicating selected extra pills above it) with a single, clean pill group displaying all appliances from the catalog directly, with the 4 standard kitchen basics pre-selected by default.
2. **Step 2 (`AllergiesStep.tsx` & `wizardDraft.ts`) — Remove Kitchen-Wide Dietary Note from Onboarding:** Remove `"Kitchen-wide dietary note"` from Step 2 entirely (keeping it in Settings only) because non-medical dietary notes don't fit on the Allergy Safety screen and shouldn't be buried inside the `"Yes — let's set allergies"` disclosure. Crucially, omit `dietary_notes` from Step 2's `PATCH` payload so existing notes configured in Settings are never overwritten on re-entry.
3. **Step 3 (`RecipeSitePicker.tsx`, `mode="onboarding"`) — Unified Food Blogs List with Top Filter Chips, First Row & Bottom `Show more`:** Replace the two-part `"Recommended food blogs"` (6 cards) + separate `"Browse all 25 blogs by theme"` drawer with **one unified food blog picker**:
   - Keep the **theme filter chips always visible along the top** (`All` default + the 6 curated themes), smart-sorted by the user's Weeknight Vibe & Cuisine picks above so the strongest matches appear in Row 1.
   - Display the **first row (2 cards)** by default.
   - Place a **`Show more` / `Show less`** expander button at the **bottom** that smoothly reveals the remaining cards in that same filtered list plus the custom blog domain input (`yourfavoriteblog.com`).

**Zero backend, OpenAPI, extension, or database changes required.**

---

## 2. Scope & Exact Technical Requirements

### 2.1 Step 1 — Direct Kitchen Appliance Pills (`frontend/src/components/onboarding/HouseholdStep.tsx`)
- **Remove the dropdown & split summary completely:**
  - Delete `showAppliances` state, `STANDARD_APPLIANCES`, `standardLabels`, `extraAppliances`, the `"Standard kitchen assumed (...)"` paragraph, the separate removable extra-appliance pill strip, the `"Add extra appliances (Air Fryer, Instant Pot, Grill…)"` button, and the `<SmoothDisclosure>` wrapper (removing unused `SmoothDisclosure` and `ChevronDown` imports).
- **Render one unified pill group directly:**
  - Keep `DEFAULT_APPLIANCES = ['oven', 'stovetop', 'sheet_pan', 'microwave']` pre-selected when `session?.household.appliances` is empty and no wizard draft exists.
  - Under `<h3 className="text-sm font-semibold">Kitchen appliances <span className="muted font-normal">(optional)</span></h3>`:
    - Add a concise helper caption: `<p className="muted mt-1 text-sm">Standard basics are pre-selected — tap any extras you own.</p>`
    - Render `<div role="group" aria-label="Kitchen appliances" className="mt-2 flex flex-wrap gap-2">` containing every appliance from `catalogQuery.data ?? []` as a tactile toggle pill:
      ```tsx
      <button
        key={appliance.slug}
        type="button"
        aria-pressed={appliances.includes(appliance.slug)}
        className={`${chipClass(appliances.includes(appliance.slug))} min-h-11`}
        onClick={() => toggleAppliance(appliance.slug)}
      >
        {appliance.label}
      </button>
      ```
  - Preserve existing draft sync (`wizardDraft.household.appliances`), non-catalog saved appliance slugs (via `toggleValue`), and `PATCH /api/v1/households/current` (`{ appliances, default_dinners_per_week }`).

### 2.2 Step 2 — Remove Kitchen-Wide Dietary Note from Onboarding (`frontend/src/components/onboarding/AllergiesStep.tsx`, `wizardDraft.ts`)
- **Remove `Kitchen-wide dietary note` from Step 2 UI & state:**
  - Delete `notes` state and the `Kitchen-wide dietary note` `<label>` / `<input>` from `AllergiesStep.tsx`.
  - Render `Kitchen-wide allergies (optional)` full-width inside `<SmoothDisclosure open={showAllergies}>` (remove the now-unnecessary `grid gap-3 sm:grid-cols-2` 2-column wrapper so the single field doesn't leave an empty half-row on desktop).
- **Critical Data-Preservation Invariant:**
  - Do **NOT** include `dietary_notes` in `AllergiesStep.tsx`'s `PATCH /api/v1/households/current` request body:
    ```ts
    const { error } = await api.PATCH('/api/v1/households/current', {
      body: {
        allergies: none ? [] : commaList(kitchenAllergies),
        confirm_allergies: true,
      },
    })
    ```
  - The backend updates `dietary_notes` strictly via `"dietary_notes" in data.model_fields_set` (`backend/app/households/service.py`), so omitting it guarantees that re-running onboarding (whether via `No known food allergies` OR `Save & Confirm Allergies`) **never** clears or overwrites a household's existing `dietary_notes` saved in Settings!
- **Draft cleanup (`frontend/src/components/onboarding/wizardDraft.ts`):**
  - Remove `notes` from `WizardDraft['allergies']`. (Any stale pre-`ONBOARD-8` `sessionStorage` draft containing `notes` will simply be ignored.)
- **Keep Settings untouched:** `SettingsPage.tsx` (`AllergiesCard`) retains `dietary_notes` exactly as today.

### 2.3 Step 3 — Unified Food Blogs Picker (`frontend/src/components/RecipeSitePicker.tsx`)
Scope all behavioral changes strictly to `mode === 'onboarding'` — **`mode === 'settings'` MUST remain completely unchanged** so `SettingsPage.tsx` and its tests keep working identically!

In `mode === 'onboarding'`:
1. **Remove the two-section split:**
   - Remove the separate `"Recommended food blogs"` 6-card grid, the `toggleRecommended` focus-bounce workaround, `browseButtonId`, and the `"Browse all N blogs by theme"` drawer.
   - Instead, render **one unified food blog picker** with the following top-to-bottom structure:

2. **Selected Hidden / Custom Blog Pills (`ul[aria-label="Selected food blogs"]`, shown only when non-empty):**
   - Compute which domains are currently rendered as visible cards in the grid (`visibleDomains`: when collapsed, the domains in `firstRow`; when expanded, all domains in `filteredSites`).
   - Show removable pills (`min-h-11`, `aria-label="Remove ${domain}"`) for every domain in `selectedSites` that is **not** in `visibleDomains` (skipping while `catalogQuery.isPending` to avoid flashing raw domains before catalog names load):
     - Always shows custom user-entered domains not in the 25-blog catalog.
     - Also surfaces any selected catalog blog that is currently tucked below Row 1 (while collapsed) or outside the active theme filter, so user selections never disappear silently and can always be removed in 1 tap.
     - Avoids duplicate pills for cards that are already visibly checked in the grid.

3. **Filter Chips Always Visible Along the Top (`role="group" aria-label="Filter food blogs by theme"`):**
   - Render directly at the top of the picker whenever `catalog.length > 0`.
   - Chips: **`All`** (default active filter, `filter === 'all'`) followed by the **6 theme chips** in catalog order (`Quick & Easy`, `Healthy & Whole-Food`, `Kid-Friendly & Budget`, `Comfort & Chef-Tested`, `Asian & Pacific`, `Mediterranean, Latin & Indian`).

4. **Smart-Sorted Filtered List (`filteredSites`):**
   - Start from `ranked = rankRecommendedSites(catalog, recommendedCuisines, recommendedVibes)` (existing deterministic scoring: `+3` per matching cuisine tag, `+2` per matching vibe tag, catalog-order tie-breaker).
   - Filter `ranked` by the active `filter`:
     - `filter === 'all'`: all `ranked` sites (so the top-matched blogs for the user's vibe & cuisine picks automatically fill Row 1!).
     - `filter !== 'all'`: `ranked.filter((site) => site.category === filter)` (smart-sorted within that theme so the strongest matches lead Row 1 of that theme too).
   - Because ordering depends strictly on vibes/cuisines (not `selectedSites`), toggling a card never makes cards jump or lose keyboard focus.

5. **First Row Always Visible + `<SmoothDisclosure>` Directly Underneath (Seamless Grid Flow):**
   - Define `const INITIAL_ONBOARDING_COUNT = 2` (1 full row in the `sm:grid-cols-2` desktop grid, and a compact 2-card preview on mobile `grid-cols-1`).
   - Split `filteredSites` into:
     - `firstRow = filteredSites.slice(0, INITIAL_ONBOARDING_COUNT)`
     - `remaining = filteredSites.slice(INITIAL_ONBOARDING_COUNT)`
   - Render inside a single `<div role="group" aria-label="Food blogs">` container:
     - **First row grid:** `<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">` rendering `firstRow` cards.
     - **Smoothly expanded remainder + custom blog input (`<SmoothDisclosure open={expanded}>`):**
       - Placed **directly below Row 1** (so when expanded, Row 2 flows immediately beneath Row 1 with matching `gap-2.5` vertical rhythm — never separated by a button in the middle!).
       - Include subtle padding (`px-0.5 pt-2.5 pb-1` or `space-y-3 pt-2.5 pb-1 px-0.5`) so selected emerald rings and focus-visible outlines never clip inside `.sg-accordion`.
       - Inside `<SmoothDisclosure>`:
         - When `remaining.length > 0`: matching `<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">` rendering `remaining` cards.
         - Directly below the remaining cards: the existing `customForm` (`yourfavoriteblog.com` + `Add`, enforcing `MAX_SITES = 20`).
   - Initialize `expanded` state as `useState(Boolean(customInput))` so a restored draft containing a partial custom domain opens cleanly.
   - Keep `expanded` state unchanged when switching filter chips (if collapsed, tapping a theme updates Row 1 and the `Show more` count immediately; if expanded, tapping a theme displays all blogs in that theme immediately).

6. **Bottom Expander Button (`Show more` / `Show less`):**
   - Rendered at the **bottom** (directly below `<SmoothDisclosure>`), `min-h-11`, `aria-expanded={expanded}`, `className="btn btn-secondary min-h-11 max-w-full text-left"`:
     - Collapsed (`!expanded`): `{remaining.length > 0 ? \`Show more (\${remaining.length} more)\` : 'Add a food blog'}`
     - Expanded (`expanded`): `'Show less'`
     - Trailing `<ChevronDown className={\`size-4 shrink-0 transition-transform \${expanded ? 'rotate-180' : ''}\`} aria-hidden="true" />`.

- **Step 3 Host (`frontend/src/components/onboarding/FavoriteMealsStep.tsx`):**
  - Keep the existing `Food blogs for inspiration (optional)` heading, `"Matched to your picks above. SupperGrid checks these sites first for new dinner ideas."` helper copy, and `<RecipeSitePicker mode="onboarding" ... />` props intact.

---

## 3. Required Test Updates

### 3.1 Frontend Unit Tests (`frontend/src/tests/onboarding_and_staples.test.tsx`)
1. **Step 1 (`HouseholdStep`):**
   - Verify all catalog appliance pills (`Oven`, `Stovetop / Range`, `Sheet Pan`, `Microwave` with `aria-pressed="true"`, and `Air Fryer` with `aria-pressed="false"`) are immediately rendered inside `role="group" name="Kitchen appliances"` with **no** `"Add extra appliances"` button and **no** `"Standard kitchen assumed"` text.
   - Verify toggling `Air Fryer` sets `aria-pressed="true"` and submits `appliances` cleanly on `Next: Allergies`.
2. **Step 2 (`AllergiesStep`):**
   - Verify `"Kitchen-wide dietary note"` is NOT present on Step 2 (even after expanding `Yes — let's set allergies`).
   - Add a regression test (covering BOTH `"No known food allergies"` AND `"Save & Confirm Allergies"`) proving that when a household already has `dietary_notes: 'vegetarian Mondays'` in session state (even with a legacy `sessionStorage` draft containing `notes: ''`), Step 2 omits `dietary_notes` from `PATCH /api/v1/households/current` and leaves `dietary_notes` preserved untouched!
3. **Step 3 (`RecipeSitePicker` onboarding mode):**
   - Verify theme filter chips (`All` pressed by default + all 6 themes) and the **first row of 2 smart-matched blog cards** are immediately visible without expanding anything.
   - Verify toggling cuisines (`Mexican / Tex-Mex`) and vibe (`Health-Forward`) dynamically updates Row 1 (e.g. `Mexico in My Kitchen`, `Skinnytaste`).
   - Verify clicking a theme filter chip while collapsed updates Row 1 and updates the bottom `Show more` / `Add a food blog` button cleanly.
   - Verify clicking `Show more` (`aria-expanded="false"` → `"true"`, label changes to `Show less`) expands the remaining cards in the same `Food blogs` group AND reveals `Add food blog domain`, and clicking `Show less` collapses back to 2 cards.
   - Verify picking a blog from below the fold (or another theme) and collapsing (`Show less`) surfaces a removable pill in `Selected food blogs` so it stays visible and removable.
   - Keep the 20-blog max-limit test passing cleanly.

### 3.2 Playwright E2E Tests (`frontend/e2e/01-onboarding-and-auth.spec.ts`)
1. **Main 5-step onboarding journey:**
   - **Step 1:** Assert `Add extra appliances` has count `0`; click `Air Fryer` directly without opening a dropdown.
   - **Step 3:** Assert `Filter food blogs by theme` chips are immediately visible; assert `Food blogs` group starts with **2** cards (Row 1); exercise filtering or `Show more` to reveal all 25 cards and pick `Budget Bytes` (or pick a visible Row 1 card / expand `Show more` to verify `Show less` and custom blog input).
2. **Responsive Light & Dark layout matrix (`375×667`, `390×844`, `1440×900`):**
   - **Step 1:** Click `Air Fryer` directly (no `Add extra appliances` button) and assert zero horizontal overflow.
   - **Step 2:** Expand `Yes — let's set allergies`, assert `Kitchen-wide dietary note` has count `0`, and assert zero horizontal overflow.
   - **Step 3:** Verify `Food blogs` starts at 2 cards, click `Show more (23 more)` to expand all 25 cards (and verify `Show less` button + custom blog input are visible), assert zero horizontal overflow, then expand `Already have specific recipes to import?` and assert zero horizontal overflow.
   - Keep the Settings `Favorite Food Blogs` responsive assertions untouched and green!

---

## 4. Non-Goals (Do Not Scope-Creep)
- Do **NOT** modify `backend/app/`, `extension/`, `frontend/src/api/openapi.json`, or Alembic migrations.
- Do **NOT** alter `SettingsPage.tsx` (keep `RecipeSitePicker` `mode="settings"`, `KitchenAppliancesCard`, and `AllergiesCard`'s `dietary_notes` field untouched!).
- Do **NOT** weaken Step 2's mandatory allergy confirmation gate or re-introduce Likes/Dislikes inputs into onboarding.
- Do **NOT** move `"Kitchen-wide dietary note"` into another onboarding step — it lives in Settings only.

---

## 5. Verification & Acceptance Criteria
- [ ] **Step 1:** All 12 kitchen appliances render directly as toggle pills (`min-h-11`, `aria-pressed`) with the 4 standard basics pre-selected; zero appliance dropdown or duplicate extra-pills row.
- [ ] **Step 2:** `Kitchen-wide dietary note` is absent from onboarding; `Kitchen-wide allergies` renders cleanly full-width; existing `dietary_notes` from Settings are preserved untouched on both fast-path and Save & Confirm saves.
- [ ] **Step 3:** Unified `Food blogs` picker shows filter chips (`All` + 6 themes) along the top, 2 smart-matched cards (Row 1) visible by default, and a bottom `Show more` / `Show less` expander revealing the remaining filtered cards + custom blog domain input seamlessly below Row 1; selected hidden/custom blogs remain visible as removable pills.
- [ ] **Responsive & Accessibility:** Clean layout with `>= 44×44` primary touch targets, `>= 16px` mobile inputs, WCAG AA contrast, and zero horizontal overflow on `375×667`, `390×844`, and `1440×900` (Light & Dark).
- [ ] **Quality Gates (`AGENTS.md`):**
  - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass with zero errors.
  - Offline Playwright E2E: `scripts/run_e2e.sh` passes 100% green across desktop and mobile.
