# Spec: UX6-C — One-Handed In-Store Shopping, Deals Polish, Long-Label Wrapping & Failed Photo Fallback

> **Spec ID:** `UX6-C`  
> **Status:** Ready for Devin.ai *(run after `UX6-B` merges — zero DB migrations, frontend-only!)*  
> **Target Branch:** `feat/ux6-c-mobile-shopping-wrapping-and-photos`  
> **Recommended Devin Model:** **Lite** *(focused shopping/deals mobile layout, text-wrapping & image fallback PR)*  
> **Outpost Required:** **No** *(100% offline frontend + Vitest + Playwright E2E)*  
> **Prerequisites:** `UX6-B` merged to `main`  
> **Addresses `QA-4` Findings & Proposals:** `UX-F02` (P1), `UX-F06` (P2), `UX-F14` (P2), `UX-F15` (P2), **Strategic Proposal #3** (One-Handed Default Shopping Experience without Mode-Switching Complexity)  
> **Reference Docs:** `AGENTS.md`, `docs/qa/qa-4-mobile-ux-audit-report.md`

---

## 1. Objective

Make `/shopping` genuinely effortless to use one-handed while pushing a grocery cart—eliminating off-screen clipped buttons and tiny checkboxes without adding a confusing separate "Shop Mode" toggle—and fix two cross-app visual breakage bugs (`UX-F14` clipped unbroken labels and `UX-F15` broken recipe photo overlapping the title):
1. **`UX-F02` + `UX-F06` + Strategic #3 (One-Handed Shopping Rows & Undo Recovery):**
   - Today, a shopping row with a saved product link + alternate store pushes `Remove` to `x = 408.75px` (completely off-screen on `375px` and `390px` phones), checkboxes are `24×24px`, and dismissing an item has no quick in-aisle Undo.
   - Redesign shopping rows on mobile into a crisp 2-row layout: Row 1 gives the entire item name + quantity a generous `>= 48px`-tall tap-to-check hit area; Row 2 wraps secondary actions cleanly inside the card width with zero clipping; dismissing or removing an item surfaces an accessible floating **Undo** snackbar clear of the bottom nav.
2. **`UX-F06` (Deals Mobile Targets):** Enlarge Deals store pills and `Add to List` buttons to comfortable touch targets (`>= 40px` tall).
3. **`UX-F14` (Long Unbroken Label Clipping):** Ensure long meal titles, ingredients, and store names wrap gracefully inside cards (`min-w-0` + `[overflow-wrap:anywhere]`) instead of silently clipping past card edges.
4. **`UX-F15` (Failed Cached Photo Overlap):** Fix `MealPhoto.tsx` and `MealDetailPage.tsx` so a rejected/broken meal image renders an in-flow fallback frame instead of collapsing to `0px` and floating `Try another photo` / `Remove` directly on top of the recipe title.

---

## 2. Scope & Exact Technical Requirements

### 2.1 One-Handed Shopping List Rows & Floating Undo (`ShoppingPage.tsx` — `UX-F02`, `UX-F06`, Strategic #3)
1. **Two-Row Mobile Item Layout (`ShoppingPage.tsx:153-247`):**
   - **Row 1 — Primary Check-Off Target (`min-h-12` / `>= 48px` tall):**
     - Render a single accessible checkbox button (`role="checkbox"`, `aria-checked={checked}`, `aria-label="Check off ${item.display_name}"` — preserving exact E2E & Vitest selectors!) spanning the full width of Row 1 containing:
       - Visual checkbox square (`size-6` / `24px` box inside the `>= 48px`-tall tappable row)
       - Item display name (`min-w-0 flex-1 text-left font-medium [overflow-wrap:anywhere]`), `quantity_display` pill, `deal_badge`, and `In pantry` badge
       - Provenance subtitle (`provenance(item)`) tucked cleanly beneath the title (allowing wrap on mobile instead of truncating crucial dinner names!).
     - Clicking anywhere on the checkbox, item name, or quantity toggles `purchased` ↔ `needed` cleanly!
     - **Preserve Scroll Stability:** Checking off items MUST keep completed items in place without reordering or jumping scroll position (unless `Hide Done` is toggled on).
   - **Row 2 — Wrapping Action Strip (`mt-2 flex flex-wrap items-center gap-2 pl-8 sm:pl-9`):**
     - Houses all secondary row actions inside a wrapping flex row (never `flex-nowrap` / `shrink-0` pushing past the right edge!):
       - Saved product link (`★ Saved` / `★ {label}`, `min-h-10`, clear amber pill)
       - Save/edit product link button (`min-h-10`, visible label or clear icon+text on mobile—do not rely on hover!)
       - Store selector `<select>` (`min-h-10 max-w-full text-base sm:text-xs`) — move any inline quick-switch alternate-store button inside the store `<select>` on `< sm` mobile (or keep it cleanly wrapped on Row 2) so nothing ever overflows `375px`!
       - Dismiss (`Already have it` — preserving `aria-label="Dismiss ${item.display_name} (already at home)"`) and/or `Remove` (`aria-label="Remove ${item.display_name} from list"`), each `min-h-10 px-2.5` with clear visible text/icon styling (never hover-only!).
     - Verify programmatically at `375px` and `390px` that on a row with **long name + saved product link + alternate store + Remove**, **every** interactive button's right edge stays `<= viewportWidth - 16px` and its center point is 100% hit-testable!
2. **Enlarged `Already at home` Drawer & `Restore` Buttons:**
   - Give the `Already at home` disclosure toggle button `min-h-11 py-2` and each `Restore` button `min-h-10 px-3`.
3. **Reachable In-Aisle Undo Snackbar:**
   - When a user taps `Dismiss` (`Already at home`), display a floating status bar (`role="status"`, `aria-live="polite"`) positioned cleanly above the fixed mobile bottom nav (`fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 md:left-auto md:right-6 md:bottom-6 md:w-96`):
     - Copy: `Moved "{display_name}" to Already at home.`
     - Large **`Undo`** button (`min-h-10 px-3`) that immediately restores the item (`status: 'needed'`), plus a close (`×`) button.
     - Auto-clears after 8 seconds or when superseded by a newer dismiss action.

### 2.2 Deals Mobile Touch Ergonomics (`DealsPage.tsx` — `UX-F06`)
- Enlarge store filter pills (`min-h-10 px-3.5`) and category filter controls (`gap-2`) so they wrap cleanly with comfortable thumb spacing at `375px` and `390px`.
- Enlarge each deal card's `Add to List` / `On List` action button to `min-h-10 px-3.5`.
- When filters (store, category, search, Starred) are active, keep a compact active-filter summary + `Clear filters` button visible so shoppers aren't surprised by filtered results.

### 2.3 Long Unbroken Label Wrapping (`UX-F14`)
Audit and apply `min-w-0` + `[overflow-wrap:anywhere]` (Tailwind v4 arbitrary utility or `.wrap-anywhere` helper in `index.css`) to readable dynamic labels across:
- `WeeklyPlanSection.tsx`: dinner card titles & subtitles
- `MealsPage.tsx`: meal library card titles
- `MealDetailPage.tsx`: `<h1>` meal title, component headings, and ingredient names
- `ShoppingPage.tsx`: item names & provenance
- `SettingsPage.tsx`: store names, saved product labels, and person names
Ensure quantities, badges, and safety warnings never get clipped or pushed off-card even when a title or ingredient contains a 40-character unbroken token!

### 2.4 Failed Recipe Photo In-Flow Fallback (`MealPhoto.tsx` & `MealDetailPage.tsx` — `UX-F15`)
- Update `MealPhoto.tsx`:
  - Add an optional `onImageError?: () => void` callback (and/or optional `fallback` prop) invoked when the `<img>` fires `onError`.
  - Do **not** silently collapse the media box to `null` while parent controls remain positioned over the collapsed area!
- Update `MealDetailPage.tsx`:
  - Track `photoFailed` state (resetting whenever `meal.id` or `meal.image_url` changes).
  - Reserve consistent media container geometry while loading; if `meal.image_url` is absent **or** `photoFailed` is `true`, render the clean in-flow placeholder state (utensils icon + quiet `"Photo unavailable"` caption when failed, plus in-flow `Try another photo`, `Upload`, and `Remove` buttons with `min-h-10` targets).
  - Confirm that when a cached photo request returns `404`/`500`/network error, the photo controls sit cleanly in-flow above the title with **zero overlap** on `375×667`, `390×844`, and `1440×900`!

---

## 3. Non-Goals (Do Not Scope-Creep)
- Do **NOT** add a separate toggleable "Shop Mode" view (the default `/shopping` layout IS the one-handed layout!).
- Do **NOT** modify `backend/app/` or `extension/`.
- Do **NOT** refactor `WeeklyPlanSection` Tonight highlight, `MealDetailPage` cooking checklist, `SettingsPage` jump nav, or `OnboardingPage` drafts (those belong to `UX6-D` and `UX6-E`).

---

## 4. Verification & Acceptance Criteria
1. **Vitest Unit Tests (`frontend/src/tests/`):**
   - `ShoppingPage` tests: tapping the full item row toggles check-off; dismissing an item shows the `Undo` snackbar and clicking `Undo` restores the item; all row controls (`Saved` link, store `<select>`, `Dismiss`, `Remove`) render cleanly with accessible labels.
   - `MealDetailPage` / `MealPhoto` test: simulating an `<img>` `error` event transitions to the in-flow fallback placeholder with accessible `Try another photo` / `Remove` buttons and never leaves floating controls overlapping the heading.
   - `DealsPage` test: active filter summary & `Add to List` continue passing cleanly.
2. **Playwright E2E (`frontend/e2e/05-deals-shopping-staples-and-navigation.spec.ts`):**
   - Add a `@mobile` assertion on `/shopping` with a saved-product row verifying the `Remove` / `Dismiss` and store selector bounding boxes lie 100% inside the `390px` (and `375px`) viewport with zero clipping, and 10 consecutive check-offs keep scroll position stable.
3. **Quality Gates (`AGENTS.md`):**
   - `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass cleanly.
   - Full offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly.
