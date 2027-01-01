# Spec: ONBOARD-8 — Prune Non-Existent Discovered Stores When Changing Onboarding ZIP

> **Spec ID:** `ONBOARD-8`  
> **Status:** Ready for Devin.ai *(tiny surgical frontend bugfix — zero DB migrations, offline Devin Lite!)*  
> **Target Branch:** `fix/onboard-8-prune-stale-stores-on-zip-change`  
> **Recommended Devin Model:** **Lite** *(single-component state fix + Vitest regression tests)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** Latest `main` (post-`PLANNER-3`, Alembic `0022`)  
> **Reference Docs:** `AGENTS.md`, `frontend/src/components/onboarding/StoresStep.tsx`, `frontend/src/tests/onboarding_and_staples.test.tsx`

---

## 1. Objective

Fix an edge-case state bug in Onboarding Step 5 (`frontend/src/components/onboarding/StoresStep.tsx`):
- Today, when a user selects discovered stores for ZIP A (or has previously saved regional stores hydrated from `storesQuery.data`) and then changes the ZIP code to ZIP B where one or more of those chains do **not** exist:
  1. Hydrated stores from ZIP A were merged into `customStores`, so once they disappear from ZIP B's `discovery.data` (`presets`), they drop into `visibleCustomStores` and linger as **logo-less pill chips** beneath ZIP B's stores!
  2. Even for freshly selected stores in ZIP A, `selected` is never pruned when ZIP B's discovery results arrive—leaving non-existent chains selected in `selected` (and keeping `Build My First Week` enabled even when zero stores in ZIP B are selected!).

**Expected Behavior:** When the user switches to a different valid 5-digit ZIP code and its discovered stores load, automatically remove any previously selected/hydrated chain that does **not** exist in the new ZIP's discovered store list (while preserving stores that **do** exist in the new ZIP, plus any custom store the user explicitly typed via the `"Add a custom store…"` input!).

---

## 2. Exact Technical Requirements (`frontend/src/components/onboarding/StoresStep.tsx`)

1. **Distinguish Explicit User-Typed Custom Stores from Hydrated/Discovered Stores:**
   - Track `userCustomStores` (only stores added via `addCustomStore()`, persisted in `wizardDraft.ts` as `customStores`) separately from `hydratedStores` (existing DB stores loaded from `storesQuery.data`).
   - Do **not** dump hydrated regional chains from `storesQuery.data` into `userCustomStores`—only show hydrated DB stores as chips when they match the household's initial ZIP (before a ZIP change) and aren't already in `presets`.
2. **Prune Non-Existent Stores on ZIP Change:**
   - Track the last discovered ZIP (`lastDiscoveredZipRef`) whenever `discovery.data` succeeds for a valid 5-digit `debouncedZip` (`!discovery.isFetching && !discovery.error`).
   - When `debouncedZip` changes to a **different** valid 5-digit ZIP (`lastDiscoveredZipRef.current !== null && lastDiscoveredZipRef.current !== debouncedZip`) and `discovery.data` resolves:
     - Compute `availableSlugs = new Set(presets.map((p) => p.chain_slug))` and `explicitCustomSlugs = new Set(userCustomStores.map((s) => s.slug))`.
     - Prune `selected` to keep **only** slugs in `availableSlugs` or `explicitCustomSlugs` (`slug => availableSlugs.has(slug) || explicitCustomSlugs.has(slug)`).
     - Clear any hydrated non-custom store chips that are not in `availableSlugs` so zero logo-less stale chips linger from the old ZIP!
     - Do **not** prune while `discovery.isFetching` is in flight or if `discovery.error` occurred (avoid wiping selections on a transient lookup failure!).
     - Do **not** prune when the user stays on the same ZIP (e.g., reloading Step 5 or navigating Back to Step 4 and returning to Step 5 with the same ZIP preserves their selections cleanly!).
3. **Pass `slug` to `<StoreEmblem>` on Custom Chips:**
   - In `visibleCustomStores.map(...)`, pass `slug={store.slug}` to `<StoreEmblem slug={store.slug} name={store.name} size="sm" />` so any explicitly added custom store gets its crisp monogram cleanly.
4. **Update `finish` Mutation Safely:**
   - Ensure `chosenPresets` and `chosenCustom` only submit currently selected stores valid for the active ZIP (plus explicitly added custom stores), never re-submitting pruned stores from an abandoned ZIP.

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** modify `backend/app/`, `extension/`, or `SettingsPage.tsx`.
- Do **NOT** alter ZIP debounce timing, `wizardDraft.ts` Back/Continue preservation for the same ZIP, or the launch screen flow.

---

## 4. Verification & Acceptance Criteria
1. **Vitest Regression Tests (`frontend/src/tests/onboarding_and_staples.test.tsx`):**
   - **Fresh ZIP switch:** Enter `04101` (returns `Hannaford` + `Aldi`), select both, then change ZIP to `78701` (returns `H-E-B` + `Aldi`) → `Aldi` stays selected, `Hannaford` is removed from `selected` AND does **not** render as a logo-less chip!
   - **Hydrated re-onboarding ZIP switch:** Household already has `Hannaford` saved in `GET /api/v1/households/stores` for `04101`; user changes ZIP to `78701` (returns `H-E-B` only) → `Hannaford` disappears completely (zero logo-less chip!) and `Build My First Week` disables until a `78701` store (or custom store) is selected.
   - **Explicit custom store preserved:** User manually adds `"Local Co-op"` via `"Add a custom store…"` and switches ZIP `04101` → `78701` → `"Local Co-op"` stays selected while non-existent `Hannaford` is pruned.
   - **Same-ZIP Back/Continue preserved:** Existing test `"preserves the Step 5 ZIP after Back and Continue"` continues passing cleanly.
2. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass cleanly.
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes 100% green.
