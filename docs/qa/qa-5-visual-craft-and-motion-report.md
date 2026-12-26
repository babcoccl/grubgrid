# QA-5 · SupperGrid visual craft and motion audit

## 1. Executive design critique and “pizazz” diagnosis

**The controls get the first read. Dinner gets the second.** On the 390 × 844 home screen, the Tonight link names the dish at about y=305. Five prep reminders then occupy roughly 294 px. Only the top edge of Monday’s card shows above the bottom bar. At 1440 × 900, three food photos arrive together, but the unpictured dinner for tonight sits in the second row with a small meat icon. In dark mode the brightest shapes on that card are the lunch choices. The eye learns to scan for things to configure. Give the meal name, its image and the next action that visual weight. See frames 01–03, `pages/DashboardPage.tsx:80` and `components/WeeklyPlanSection.tsx:159–180`, `1054–1115`, `1561–1568`.

**Evidence.** Reviewed 54 matching Chromium frames in each of mobile 390 × 844 and desktop 1440 × 900, light and dark (216 total), against main at `9f2ab49`. Numbers below identify local inspection frames, grouped by state. Source references start at `frontend/src` unless otherwise qualified. FastAPI test adapters, Docker PostgreSQL 16, `suppergrid_e2e` at migration 0022 and a Vite preview ran locally. The capture browser allowed only loopback requests. Holding local requests exposed loading states without substituting responses. The four synthetic raster images test cropping and hierarchy. Food styling with real photography remains a design review item. Frames establish composition and state changes. Motion diagnoses also use the render branches and CSS. All proposed timings are targets.

The returning household had two adults, three children, allergies, 12 meals, five planned dinners including Tonight, five breakfasts, 15 lunches, 12 staples, four routines, 12 offers and 15 ratings over three earlier locked weeks. The trip had 13 checked, 13 needed and four at home across three stores. Separate fresh sessions covered empties, auth, all five steps, launch and the gated welcome. Two fresh launches filled four of five requested dinners. The weekly comparisons use the full five-dinner household.

### Six changes in order of return

1. **Turn the Tonight jump into the cover.** Replace its chip with a compact illustrated link row and summarize prep beneath it. This buys back the first phone viewport without duplicating the recipe. Frames 01–04, `components/WeeklyPlanSection.tsx:1490–1497`, `1561–1568`.
2. **Make dish names look like something worth cooking.** Pair Source Serif 4 with DM Sans and align numerical metadata. The 16 px dinner link currently competes with a dense strip of pills. Frames 02, 09, 11, `components/WeeklyPlanSection.tsx:1101`, `pages/MealsPage.tsx:232`.
3. **Give every meal a visual identity.** Carry one tag-derived plate illustration from the weekly grid to the library and recipe. Friday’s pork tenderloin currently changes from a 32 px meat icon to a large empty photo well. Frames 02, 14, `components/MealPhoto.tsx:32–34`, `pages/MealDetailPage.tsx:625`.
4. **Promote progress above administration.** Shrink the Shopping composer and keep cooking counts visible while reading steps. A check should visibly advance the task in place. Frames 12–13, 16–20b, `pages/ShoppingPage.tsx:860–947`, `994–998`, `pages/MealDetailPage.tsx:169–185`.
5. **Give actions a finish.** Use CSS to settle the changed dinner, draw the check and acknowledge a saved deal. The existing chevron moves more clearly than the content it controls. Frames 05–08, 17, 22, `components/WeeklyPlanSection.tsx:263–269`, `pages/ShoppingPage.tsx:186`, `pages/DealsPage.tsx:246–262`.
6. **Edit one thing at a time.** Show the week as a strip of day choices and use one phone sheet for deeper edits. Opening lunch currently stretches all three cards on desktop. Frames 04–08, 18, `components/WeeklyPlanSection.tsx:865–903`, `1680–1699`, `1747`.

## 2. Design system evolution spec · typography, surfaces, color and fallbacks

### Type that separates reading from operating

The HTML head sets the theme before paint and the body inherits Tailwind’s system stack. The page, panel, recipe and filter often differ by a single size step at the same semibold weight. Compare the two headings above the controls in 01, the card title in 09 and the title beside three management actions in 11. See `frontend/index.html:3–20`, `index.css:12–28`, `pages/DashboardPage.tsx:80`, `components/WeeklyPlanSection.tsx:1506`, `pages/MealDetailPage.tsx:496`.

Use **Source Serif 4 Semibold** for food and page titles. Its broad strokes give long recipe names definition on a dark canvas. Use **DM Sans** for control labels, instructions and numbers. Its open counters keep dense lists readable. Set these roles in Tailwind v4’s theme layer. Sizes below are CSS px at a 16 px root, implemented in rem.

| Role | Face and weight | Phone size/line → desktop | Detail |
| --- | --- | --- | --- |
| h1, recipe masthead | Serif 600 | 30/34 → 40/44 | −0.02em, balanced wrap, full title |
| h2, section heading | Sans 700 | 20/26 → 22/28 | −0.01em, e.g. Ingredients |
| Dinner or library title | Serif 600 | 21/25 → 24/28 | Break long words, never clip safety text |
| Body, instructions, input | Sans 400 | 16/24 → 16/25 | Limit instructions to 65ch |
| Action or selection | Sans 600 | 15/20 → 15/20 | Selected state also has shape or check |
| Eyebrow | Sans 700 | 12/16 → 12/16 | +0.06em, uppercase only for short categories |
| Meta, time, pill | Sans 500 | 13/18 → 14/20 | Sentence case, tabular numerals |
| Sale price, progress total | Sans 700 | 20/24 → 24/28 | Tabular lining figures, keep unit attached |

Frames 03, 21 and 27 show time, price and counts distributed across capsules and cards. Reserve solid fills for actions and selection. Set minutes and ingredient counts on one plain baseline. Align prices on the left and totals on the right within their respective groups. Preserve raw offers such as “2 for $5”. See `components/WeeklyPlanSection.tsx:1063–1067`, `pages/DealsPage.tsx:230`, `pages/InsightsPage.tsx:80–83`.

**Delivery.** Self-host one Latin WOFF2 at 600 from Fontsource’s Source Serif 4 package and one Latin variable DM Sans WOFF2 covering 400–700. Keep licenses, preload only the UI face, use `font-display: swap`, hashed same-origin assets and the app’s offline cache where available. Remote Google Fonts adds another connection and a cold offline miss even with swap. Use Georgia/serif and system-ui/sans-serif fallbacks with full system glyph coverage for names. Measure fallback x-height and line boxes before setting `size-adjust` and ascent/descent overrides. If the font budget in §6 fails, ship the serif first with system UI. Retain the pre-paint class switch. See `frontend/index.html:12–20`, `frontend/package.json:16–30`.

### Depth follows purpose

The shared card, input and secondary button all draw perimeters. In frames 04, 15 and 31 those perimeters nest three deep. Light mode reads as ruled stationery. Dark mode turns the inputs into black cutouts. Flatten the interior first. See `index.css:18–37`, `pages/SettingsPage.tsx:214`, `components/MealEditor.tsx:288–300`.

| Layer | Light / dark opaque fills | Application and separation |
| --- | --- | --- |
| Canvas | #FAFAF9 / #0C0A09 | Existing warm stone. Keep 16 px phone gutters and the desktop content cap. Leave 24 px between sections. |
| Reading surface | #FFFFFF / #1C1917 | 16 px radius, 16/20 px padding. One surface per store or related preference group. Use 12 px row spacing and inset rules inside. |
| Focal band | cream #FFF5E5 / #38291F, sage #EAF3EA / #1C3028 | Cream for Tonight and first-run artwork. Sage for prep. Keep amber for Kid Fork and starred offers, emerald for primary actions, progress and savings. |
| Raised card | #FFFFFF / #292524 | Food cards on canvas. Light shadow pair 0 1px 2px and 0 6px 18px in warm black at 6% and 5%. Dark uses a 1 px #44403C edge and lighter fill. |
| Floating controls | #FFFFFF / #292524 | Sticky bars at 96% with 10 px backdrop blur where supported. Opaque equivalent for reduced transparency or unsupported blur. Sheets get 24 px top corners, a 40% black scrim and upward 16 px soft shadow. |

Use #1C1917 / #FAFAF9 body ink, #57534E / #D6D3D1 secondary ink. Keep real field boundaries and focus rings legible. Give the header, onboarding footer and Undo the same floating treatment, with separate stacking levels and safe-area offsets. Frames 16, 46 and 51, `components/AppShell.tsx:114`, `149`, `components/onboarding/OnboardingStepFooter.tsx:5`, `pages/ShoppingPage.tsx:434`. The amber weekly strip in 01 differs from the stone prep callout in 11. Unify both under sage so the Kid Fork signal remains distinct. See `components/WeeklyPlanSection.tsx:163`, `index.css:42–49`.

### A consistent plate, even without a photo

- **Missing or broken media, frames 02, 03, 09, 11, 14.** Use the existing `mealVisual` tag precedence and icon. Poultry gets saffron, beef/pork paprika, seafood sea glass, plants sage, unknown tags warm oat. Blend cream into the accent at 25% on light, deep stone into the accent at 18% on dark, at 125°. Place a cropped double plate rim off-center with a single 36 px Lucide motif and three seed marks. Pick left/right placement by the parity of the last hexadecimal digit of the meal ID. The same dish should be recognizable across screens. Keep the motif decorative, all text on solid surfaces and allergy meaning exclusively in the safety component. See `lib/mealVisuals.ts:13–49`, `components/SafetyBadge.tsx:77–95`.
- **Reserve the frame outside the image.** Reserve heights of 96 px weekly and 144 px in the library. Use a 4:3 frame up to 320 px wide on detail. Show the plate underneath until decode, then reveal the cached image. Cover only when a real image exists. Preserve attribution including “Similar dish”, retry and upload in flow on failure. Exclude skipped nights. The null return and caller guards must both be handled. See `components/MealPhoto.tsx:32–56`, `components/WeeklyPlanSection.tsx:1077–1096`, `pages/MealsPage.tsx:213–229`, `pages/MealDetailPage.tsx:572–582`, `625–650`.
- **Empty, frames 36–41.** Borrow Shopping’s cart and Insights’ warm focal icon. Give each empty state a 64 px plate motif, one benefit line and one primary action near the heading. Merge the first-week banner and dashed vacancy around **Plan My Week** after allergy confirmation. Put **Quick Seed Multiple** beside one editable example, **Open Starter Pack** above unused filters and **Refresh Flyers** inside the empty Deals card. Lead Shopping with **Plan This Week’s Dinners** and Insights with **Add Meals**. Preserve staples-only shopping and manual deals as secondary routes. Filtered zero results need **Clear filters**. See `pages/DashboardPage.tsx:48`, `108–125`, `components/WeeklyPlanSection.tsx:1788`, `pages/MealsPage.tsx:652–660`, `pages/ShoppingPage.tsx:836–844`, `pages/StaplesPage.tsx:849`, `pages/DealsPage.tsx:535–537`, `pages/InsightsPage.tsx:270–278`.
- **Loading, frames 42, 42b, 50.** Keep generation’s real stage labels and error states. Deals shows eight gray silhouettes on desktop. Replace the pulse with one clipped pseudo-element per card carrying a 20% wide diagonal cream highlight at 24% opacity (8% in dark), translated left to right over 1,100 ms linear, at most twice. Delay decoration 150 ms, reserve geometry immediately, stop on data arrival and keep a static shape under reduced motion. Hide decoration from assistive tech. See `index.css:51–53`, `pages/DealsPage.tsx:281–290`, `components/WeeklyPlanSection.tsx:308–318`, `components/WeekGenerationProgress.tsx:59–81`, `components/onboarding/OnboardingLaunchScreen.tsx:225–247`.

## 3. Motion and micro-interaction system spec

**Choose CSS first, with optional native transitions for a single changed surface.** The React 19 app already mounts controls conditionally and uses Lucide SVGs. Buttons have color transitions, menus rotate a chevron, and the welcome emblem gets a 500 ms pop. Shopping inserts its check on render. That gives the rarest moment the most choreography. See frames 05, 17, 51, `frontend/package.json:16–30`, `index.css:27–31`, `components/WeeklyPlanSection.tsx:263–269`, `components/WelcomeEasterEggOverlay.tsx:121–147`, `pages/ShoppingPage.tsx:176–192`.

- CSS keyframes and transitions add zero motion-library JS. Use `@starting-style` for entry where supported, otherwise render the final state. For a deliberate synchronous swap, feature-detect `document.startViewTransition`, name just the media region and disable the root crossfade. Give snapshots pointer-events set to none and skip if a transition is running or data arrives through an asynchronous refetch. Use a keyed CSS reveal in that normal reroll path. Never hold a network request inside a snapshot callback. See `components/WeeklyPlanSection.tsx:1416–1426`.
- `motion` buys shared `layoutId` pills, interruptible springs and drag velocity. It also adds runtime, layout measurement and lifecycle work to a 174.33 kB gzip JS entry. AutoAnimate offers simpler list movement but observes child changes, exactly the wrong default for stable grocery rows. Reconsider a lazy, measured `motion` prototype only if the owner requires drag physics across multiple sheets. No new runtime dependency for these phases. See frames 08, 17 and `pages/ShoppingPage.tsx:690–726`.

| Token | Value | Use |
| --- | --- | --- |
| `--duration-instant` | 0 ms | State, focus, safety, reduced motion |
| `--duration-fast` | 120 ms | Press, check stroke, exit |
| `--duration-base` | 180 ms | Content change, meter, indicator |
| `--duration-expressive` | 240 ms | Sheet, one-time completion |
| `--ease-out` | cubic-bezier(0.2, 0, 0, 1) | Default, including meters |
| `--ease-in` | cubic-bezier(0.4, 0, 1, 1) | Exit |
| `--ease-pop` | cubic-bezier(0.2, 1.35, 0.4, 1) | Small icon only, never text or a progress value |

### Fourteen signature interactions

Durations within each row run concurrently unless staggered. Use ease-out unless specified. Every row inherits §6. Frame references locate the current visual state. The choreography is proposed.

| Moment and trigger | Change and timing | Frame · implementation anchor |
| --- | --- | --- |
| 1. Reroll or saved swap returns a different meal | Keep article, focus and controls mounted. Crossfade the image or reveal the new title from +4 px over 180 ms. Keep the old dish on failure. | 03, 05–06 · `components/WeeklyPlanSection.tsx:1022–1042`, `1098–1104`, `1426` |
| 2. Grocery check | On press compress the check surface to .95 for 120 ms. On confirmed change draw the SVG path from dash offset 1 to 0 with path length 1 in 120 ms, pop .9→1 in 180 ms and ease the label to checked ink. Reverse on untick. | 17, 20 · `pages/ShoppingPage.tsx:77–86`, `169–192` |
| 3. Ingredient or step toggled | Apply the same stroke and pop on local change. Advance just the corresponding meter via left-origin scaleX in 180 ms. Keep full instructions readable. | 12–13 · `pages/MealDetailPage.tsx:169–185`, `201–212`, `245–262` |
| 4. Store total changes | Retarget scaleX from its current value in 180 ms. On the last confirmed needed item only, pulse the emblem 1→1.05→1 over 240 ms and show “Store complete”. Suppress on initial load, filtering, zero items and refetch. | 16–20b · `pages/ShoppingPage.tsx:709–726`, `959–962`, `994–998` |
| 5. Favorite or thumbs saved | Fill in 120 ms and pop the icon .85→1 with ease-pop over 180 ms. If the Favorite button disappears, animate the resulting status badge. Keep the pressed label and distinct down state. | 02–03 · `components/WeeklyPlanSection.tsx:1069–1073`, `1105–1115`, `components/FeedbackBar.tsx:88–119` |
| 6. Customize, Already at home, Show examples or inline day editor toggled | Change expanded state immediately. Animate one local grid track 0fr→1fr with an overflow-clipped min-height-zero child and rotate the chevron over 180 ms. Reverse over 120 ms, making the closing content inert. For a large editor use opacity only. | 04, 07–08, 10, 19 · `components/WeeklyPlanSection.tsx:698`, `865`, `1619`, `pages/ShoppingPage.tsx:365–380`, `pages/MealsPage.tsx:504–512` |
| 7. Phone picker opens | Slide the panel from +24 px with a 240 ms fade, scrim in 180 ms. Close in 120 ms ease-in with immediate focus return. Keep the exit layer noninteractive. | 05–08, 18 · `components/WeeklyPlanSection.tsx:265`, `736`, `901`, `1022`, `pages/ShoppingPage.tsx:292–331` |
| 8. Segment or jump target changes | Set selection immediately. Glide a decorative pill in 180 ms using horizontal translation for equal cells. For unequal items use measured offsets after layout, snap across wrapped rows and on resize. Never move the hitboxes. | 09, 23–24, 27, 31 · `pages/MealsPage.tsx:548`, `pages/StaplesPage.tsx:636–665`, `pages/InsightsPage.tsx:249–257`, `pages/SettingsPage.tsx:2175–2190` |
| 9. Onboarding step succeeds or Back fires | Move only the new step body from +12 px forward or −12 px back, fading in over 180 ms. Keep footer and stepper stationary, focus the heading. Restore drafts instantly. | 45–49b · `pages/OnboardingPage.tsx:58–63`, `components/onboarding/OnboardingStepper.tsx:13–20` |
| 10. Newly generated week lands | After progress resolves reveal the first three visible cards from +6 px over 180 ms with delays 0/40/80 ms. Render all hit targets immediately. Skip replay on cache refresh or reroll. | 42 → 03 · `components/WeekGenerationProgress.tsx:61–81`, `components/WeeklyPlanSection.tsx:1436–1439`, `1747–1758` |
| 11. Navigation commits | Slide the bottom active lozenge in 180 ms, settle its icon from −2 px and fade incoming content .88→1 in 120 ms. Keep shell and scroll restoration independent. Skip for query-only filtering, Back restoration and blocked navigation. | 01, 09, 16 · `components/AppShell.tsx:144–162`, `171–186` |
| 12. Move to Already at home | Float Undo from +8 px in 180 ms. Update the live region immediately, preserve the eight-second timer and safe-area clearance. Dismiss in 120 ms ease-in. A replacement toast supersedes the old one. | 19 · `pages/ShoppingPage.tsx:430–445`, `591`, `1060–1066` |
| 13. Deal added or starred | Press tint in 120 ms, then crossfade plus to one check or fill the star in 180 ms after success. Reserve button width, restore retry on failure. | 21–22 · `pages/DealsPage.tsx:220–226`, `246–262` |
| 14. Eligible first welcome | Settle only the pot emblem .94→1 over 240 ms with ease-pop. Let the accents fade once and rest. Accept dismissal from the first frame and retain seen-state gating. | 51 · `components/WelcomeEasterEggOverlay.tsx:52–71`, `121–147`, `index.css:56–85` |

**Sheet contract.** Below 768 px, keep the primary Reroll as one tap. Its chevron opens a named modal dialog with grouped choices. Replace the contents in place for Pick Saved Meal with a Back action. Breakfast gets multi-select and a saved recipe alternative. Lunch gets person, mode and choice in that order. Product Link gets a URL field, optional label and sticky Save. Preserve existing blocked-meal filtering and save scope. Use the anchored menu, native select and inline editors on desktop. See frames 05–08 and 18, `components/WeeklyPlanSection.tsx:245–263`, `736–752`, `865–903`, `1036`, `pages/ShoppingPage.tsx:97–112`.

Use a native modal dialog where supported, focus the heading, contain Tab, make the background inert, preserve page position and restore focus to the trigger or its persistent row if the trigger disappears. Cap height at 85dvh with internal scrolling, keyboard clearance and bottom safe-area padding. A visible Close and Escape must work without a gesture. Use a 6 px backdrop blur only on capable devices. A visible drag handle promises swipe dismissal and competes with list scrolling. Defer both until a gesture prototype preserves internal scroll and offers equivalent button controls. Backdrop dismissal applies only to clean choices. Protect unsaved text and preserve validation on save failure. Reuse the focus and unsaved-navigation conventions in `components/WelcomeEasterEggOverlay.tsx:66–96` and `components/AppShell.tsx:171–186` (31, 51).

**Reduced motion.** Default to the final state. Under `prefers-reduced-motion: reduce` zero all four durations and delays, suppress transforms, stagger, shimmer, floats, spinning and View Transitions, and use instant scroll for Tonight, cooking and Settings. Cancel active animations when the preference changes. Keep text stages, static checkmarks, meter values and focus. Generation already uses motion-safe spinners. Reroll, flyer refresh and the global pulse need the same treatment. See 05, 21, 42–42b, 50–51, `components/WeekGenerationProgress.tsx:59`, `components/WeeklyPlanSection.tsx:251`, `1456`, `1495`, `pages/DealsPage.tsx:406`, `pages/MealDetailPage.tsx:477`, `pages/SettingsPage.tsx:2158`, `index.css:51–53`, `82–86`.

## 4. Screen-by-screen visual blueprint

### 1 · This Week — /

**Before (01–08, 36, 42).** The kitchen has two titles, two links to Shopping and a small Tonight pill. Light mode gives the largest colored area to prep. In dark mode the blue and green lunch labels overpower the tiny dish icon. On desktop the open breakfast editor leaves blank space above feedback in both neighboring cards. See `pages/DashboardPage.tsx:78–105` and `components/WeeklyPlanSection.tsx:1285–1297`, `1503–1537`, `1747`.

**After.** (1) Put the date controls alongside one title. Use the current Tonight jump as a 96 px minimum cream band with a plate thumbnail, name and minutes. Preserve chronological order, unique target and the simple jump for non-meal nights. (2) Show the next prep reminder and “All 5” disclosure in sage. Keep urgent prep and safety visible. Reduce lunchtime fill to a small mode marker plus text. (3) Give Customize a seven-day summary and one active editor. Keep the existing stepper, ratio presets and conflict message. See `components/WeeklyPlanSection.tsx:1473–1497`, `1561–1568`, `1619–1699`. Keep feedback visually quiet pending the policy decision in §7.

### 2 · Recipe Detail — /meals/:mealId

**Before (11–15).** The phone stacks Jump, Edit, Delete and enrichment before the picture. The desktop crop cuts through the plate. Without media a large pale or near-black “No photo yet” box dominates. The mint “2/6 ingredients · 1/2 steps” strip sits inside the left column and scrolls away before the phone reaches the second step. See `pages/MealDetailPage.tsx:169–185`, `496`, `565–594`, `625`, `783–792`.

**After.** (1) Pair the title, source, times and Jump with a 4:3 image beside them on desktop. Stack on mobile. Keep Edit explicit and group destructive and photo operations in a secondary menu with confirmation. (2) Place the §2 fallback above in-flow recovery. Preserve allergy, Kid Fork and prep callouts before the checklist. (3) Reserve a slim two-track summary above both columns. Pin it below the shell only while cooking, retain Reset, and keep the existing strike on the completed step title alone so temperatures stay clear. See `pages/MealDetailPage.tsx:109–128`, `245–262`, `692`, `766–772`.

### 3 · Shopping — /shopping

**Before (16–20b, 38).** On the phone the first store starts near y=702 after refresh, counts and an add form. Dark mode outlines every store select. On desktop nearly all row content hugs the left edge. Finishing the store changes “5 needed” to “0 needed” and fills a 96 px rail. All done still leads with the same inputs. See `pages/ShoppingPage.tsx:803`, `860–891`, `922–947`, `973–998`.

**After.** (1) Lead with “13 of 26 handled · 4 at home”. Put Refresh and Add next to the total and expand their details on demand. (2) Align the emblem, store title and completion text over a full-width bar. Compute totals from all eligible store items before search or Hide Done. The current groups derive from visible rows. Count in-cart and purchased once, exclude at-home items, and keep a separate overall completion summary when rows disappear. (3) Keep item, quantity and provenance together. Align the store selector and product actions in a desktop trailing column. Use the sheet and floating Undo on mobile. See `pages/ShoppingPage.tsx:144`, `232–269`, `434`, `685–726`, `959–962`.

### 4 · Meals — /meals

**Before (09–10, 37).** The first pictured dish barely clears the phone navigation under search, filters and Add. Desktop already has two columns. White or charcoal cards devote their broadest area to narrow image strips and repeat Edit and Delete below tags. Examples add three more bordered panels. See `pages/MealsPage.tsx:212–245`, `475–515`, `548–585`, `664`.

**After.** (1) Keep the two-column gallery and one-column phone list of visual cards. Give pictures and the plate fallback equal space. Lead with title, time, ingredient count and safety. Put secondary maintenance under a labeled menu. (2) Keep search and status visible. Combine source and Kid Fork into a filter summary with removable active choices. (3) In a populated library open Add on demand. Keep the first-run example editable and Quick Seed one tap away. See `pages/MealsPage.tsx:483–499`, `586–589`, `652–660`.

### 5 · Weekly Deals — /deals

**Before (21–22, 40, 42b).** Several meat offers share a pink field, identical icon and category text repeated again beside the CTA. Dark mode gives that field a deep red cast. The four desktop columns emphasize categories above prices. On mobile the filters occupy several rows. See `pages/DealsPage.tsx:147–165`, `230–242`, `477`, `528`.

**After.** (1) Keep product images contained and legible. For missing images put the motif off-center on a quieter category wash and retain a single category label. (2) Align a prominent tabular offer with its unit, validity and store emblem. Reserve an emerald savings badge for a verified difference against a comparable regular price. Otherwise print the offer verbatim. (3) Keep store chips, collapse secondary filters, and use one stable-width Add/On List control. Remove the duplicate plus and tick glyphs beside Lucide icons. See `pages/DealsPage.tsx:245–262`, `components/CategoryBadge.tsx:28–30`.

### 6 · First run — /login, /register and /onboarding

**Before (43–51).** The auth form floats in a large blank desktop canvas. On phones registration adds two more fields to the same block. The wizard loses labels at narrow widths. Green chips indicate a role, an appliance, a cuisine or a pantry item. The dark welcome’s illuminated pot and single action give the clearest focal point in the whole flow. See `auth/AuthCard.tsx:39–47`, `auth/LoginPage.tsx:48–62`, `auth/RegisterPage.tsx:79–99`, `components/onboarding/OnboardingStepper.tsx:13–20`, `components/WelcomeEasterEggOverlay.tsx:147–156`.

**After.** (1) Bring the pot and cream band into the auth masthead, with a single line about planning dinner. Preserve autofill, visible labels, theme controls and the gated welcome. (2) Follow the shipped sequence below. Give the active step a visible name alongside its number. (3) Keep the sticky footer, recovery message and distinct launch stages. Replace five boxed launch rows with a connected checklist. See `pages/OnboardingPage.tsx:13–16`, `51–63`, `components/onboarding/OnboardingLaunchScreen.tsx:225–247`.

| Step · frame | Before → after | Source under `components/onboarding` |
| --- | --- | --- |
| 1 Household · 45 | Member box plus appliance cloud → keep the role segment, remove the outer box and align dinner days above optional equipment. | `HouseholdStep.tsx:189–217` |
| 2 Allergies · 46 | Required gate and optional tastes compete → keep confirmation and each person’s blocking choice visible, disclose likes separately. Never preselect all-clear. | `AllergiesStep.tsx:139–198` |
| 3 Favorites · 47 | Cuisine chips occupy most of the phone → offer one dinner prompt first, with expandable cuisines, blogs and URL import. | `FavoriteMealsStep.tsx:125–159` |
| 4 Staples · 48 | Long chip wall behind the footer → aisle summaries with selected counts, bulk basics and reversible selection. | `StaplesStep.tsx:121–180` |
| 5 Stores · 49–49b | Dense monograms and capability copy → larger local emblems, check plus text on selection, compact capability line. Keep ZIP recovery and both finish paths. | `StoresStep.tsx:157–188` |

### 7 · Staples — /staples

**Before (23–26, 39).** Two rows of emerald segments and the add form push the first item toward the phone fold. On desktop, individual white rows stretch across the page. Dark rows repeat a black store field on every line. Routines already have a useful weekday pattern. See `pages/StaplesPage.tsx:452`, `636–665`, `703–745`, `808–813`, `components/RoutinesManager.tsx:378–407`.

**After.** (1) Keep Pantry versus Routines as the primary switch. Render Buy Regularly versus Always in Pantry as a subordinate labeled selector with one moving indicator. (2) Group items on a single surface per aisle with a trailing store chip and inline edit. (3) Carry the weekday pattern into routine summaries with readable day labels, a full-size switch target and secondary edit actions. See `pages/StaplesPage.tsx:417–475`, `components/RoutinesManager.tsx:378–404`.

### 8 · Insights — /insights

**Before (27–30, 41).** Four equal metric boxes and an empty Bring These Back section precede the useful rankings. Phone users scroll to find bars already visible on desktop. In dark mode emerald store bars and amber cuisines stand out more than the small denominators. See `pages/InsightsPage.tsx:80–114`, `304–322`, `371`, `407–438`, `450`.

**After.** (1) Lead with the highest-rated family meal and its average rating and times planned, condense an empty return queue to one line. (2) Pair Kid-Fork Ready with a 36 px inline SVG ring, printed percentage and meal count. Show a neutral dash for zero eligible meals. (3) Give deal adoption a separate part-to-whole strip using plans using deals over plans in window. Retain relative store and cuisine bars with visible counts, a shared zero baseline within each group and wrapping labels. Use CSS and decorative SVG with equivalent text. See `pages/InsightsPage.tsx:106–114`, `304–308`, `410–434`.

### 9 · Settings — /settings

**Before (31–35).** The jump rail is useful, but the phone lands on name, ZIP and timezone before meal choices. Profile boxes span nearly the full desktop width with small badges at opposite ends. Dark mode emphasizes the repeated fields. The store rows mix identity, permissions and editing. See `pages/SettingsPage.tsx:214`, `761–801`, `886`, `1485–1549`, `2175–2190`.

**After.** (1) Give each jump destination a summary and scoped Edit/Save. Use a label column with controls limited to 40rem on desktop and stacked values on mobile. (2) Group household and store rows with dividers, local emblems and trailing switches. Keep allergy policy, confirmation and unsaved badges explicit. (3) Use the compact day editor for schedule defaults and retain the dirty-section guard, return focus and deep links. See `pages/SettingsPage.tsx:94–107`, `598–650`, `2158`, `2183–2190`, `components/AppShell.tsx:171–186`.

## 5. De-forming catalog

Choose the control by how often someone changes the value. Keep fast actions on the row, fixed choices visible together and infrequent editors behind a labeled trigger. These replacements inherit §3 focus and motion rules and §6 release checks.

| Frame · current friction | Proposed control and behavior | Source |
| --- | --- | --- |
| 04 · Seven plan-type selects, two across on phone | Seven day buttons with short state labels. Wrap 4 + 3 at narrow widths. Open one labeled radio group for the active day, retain custom exceptions when changing the total and summarize conflicts beside the existing stepper. | `components/WeeklyPlanSection.tsx:1619–1699` |
| 05–06 · Reroll menu and saved-meal select | Large split target, then the §3 sheet with title, minutes and thumbnail per eligible recipe. Keep the current selection marked. | `components/WeeklyPlanSection.tsx:243–281`, `1022–1042` |
| 07–08 · Repeated chips, text and breakfast select inside dinner | One summary per meal period. In the sheet, keep preset chips, a saved-breakfast choice and a separate remembered-text input. Distinguish an immediate mode change from an explicit Save. | `components/WeeklyPlanSection.tsx:698–752`, `865–915` |
| 09–10 · Source dropdown beside several status filters | Preserve status tabs and search. Put a single-choice source list and Kid Fork switch behind Filters, echo applied filters as removable chips. | `pages/MealsPage.tsx:548–589` |
| 12–15 · Numeric fields and metadata grids | Default to the two progress tracks. In Edit, offer optional ±5 minute buttons beside direct entry, effort radios including None, and source/status in a disclosure. Keep ingredient name full width above quantity and unit. | `pages/MealDetailPage.tsx:171–185`, `components/MealEditor.tsx:295–334`, `355–361`, `400–412` |
| 16–18 · Five add controls, store select per row, two link fields | Expand Add to a full-width name followed by optional quantity, unit, aisle and store. Use a labeled store button and single-choice list with Unassigned. Keep product URL paste and “Save for future weeks” explicit in the sheet. | `pages/ShoppingPage.tsx:257–269`, `299–320`, `898–947` |
| 21–22 · Category dropdown amid store buttons | Group the eight canonical categories by icon and name in a single-choice panel with All. Keep search accessible and star state visible on close. | `pages/DealsPage.tsx:470–503`, `lib/categories.ts:1–30` |
| 23–26 · Store dropdowns and routine fields | Share the grocery store picker. Use Breakfast / School Lunch radios with a separate household or person selector. Preserve custom item amounts and per-occurrence controls. | `pages/StaplesPage.tsx:452–464`, `745–757`, `components/RoutinesManager.tsx:181–197`, `225–241` |
| 27–30 · Time range above four framed stats | A gliding period indicator and one compact metric row with a labeled ring and adoption bar. Keep “weeks” on each choice and counts as text. | `pages/InsightsPage.tsx:249–257`, `292–318`, `410–413` |
| 31–35 · Night type, active time, appliance and label × seven | Reuse the day buttons, open one day at a time. Offer current time presets and an appliance radio list including No preference. Keep free-form label and section-level Save. Surface errors even on inactive days. | `pages/SettingsPage.tsx:598–663` |
| 33–34, 45–46 · Role dropdown, tastes and allergy settings | Adult/Kid radios plus removable taste tokens. Keep the hard-block checkbox, its consequences and required confirmation in plain sight. Preserve custom allergy entry. | `pages/SettingsPage.tsx:800–808`, `components/onboarding/AllergiesStep.tsx:139–198` |
| 43–44, 47, 49 · Identity, recipe links and ZIP | Keep native labeled fields, paste, password manager support and appropriate keyboards. Group optional URLs in a disclosure that opens on error. Show ZIP once above store choices with an explicit Change action. | `auth/RegisterPage.tsx:79–99`, `components/onboarding/FavoriteMealsStep.tsx:125–159`, `components/onboarding/StoresStep.tsx:157–188` |

## 6. Guardrails and performance/accessibility verification checklist

Apply to every phase. These are acceptance tests for future implementations. The baseline captures document the current app.

- [ ] **Contrast.** Check computed foreground over the composited background in both themes, including pressed, checked, hover, errors, placeholders and sticky bars over photos. Require ≥4.5:1 for text and ≥3:1 for focus, meaningful icons, tracks and field boundaries. Use secondary ink plus strike for checked items. Keep safety meaning in text. Recheck during fades, isolating decorative motion when text would dip below threshold. Frames 02, 17, 34, `index.css:21–40`, `pages/ShoppingPage.tsx:189–212`.
- [ ] **Phone geometry.** Measure computed editable text ≥16 px and primary target boxes ≥44 × 44 CSS px, including each half of Reroll, Clear, Remove, Reset and sheet controls. Raise the 40 px compact targets with padding around static glyphs. Preserve Shopping’s 48 px minimum row target. Check 375 and 390 px, large text, 200% zoom, long words and URLs, keyboard open and bottom inset. Assert no page overflow or content behind fixed bars. Frames 05, 13, 17, 47, `components/FeedbackBar.tsx:88–119`, `components/WeeklyPlanSection.tsx:243–263`, `frontend/e2e/07-ux6b-mobile-inputs-and-safety.spec.ts:14–48`.
- [ ] **Trip stability.** Toggle ten consecutive rows rapidly with Hide Done off. After each response and refetch require identical scrollY and stable row positions. Keep keys, order, line boxes, header height and toast space stable. Never animate list layout. With Hide Done on preserve the next visible anchor as rows leave, test last-item removal, Undo, toggling back, search and delayed or failed saves. One completion cue per real transition to zero needed. Frames 16–20b, `pages/ShoppingPage.tsx:169–192`, `690–726`, `frontend/e2e/05-deals-shopping-staples-and-navigation.spec.ts:173–232`.
- [ ] **Input and safety.** Tab and shift-Tab through each dialog, arrow through radio groups, activate by keyboard, dismiss and restore focus. Verify accessible name, expanded, selected, pressed and checked state with a screen reader. Announce new totals once. Keep allergy gate, blocked choices, dirty guards, destructive confirmation and invalid numeric drafts working. Frames 04–08, 15, 31–35, 46, `pages/OnboardingPage.tsx:13–16`, `components/AppShell.tsx:171–186`, `components/MealEditor.tsx:310–338`.
- [ ] **Latency.** Start feedback on the next paint. Cap frequent choreography including delays at 280 ms. Interrupt on new input. Test reverse, double-tap, slow network and mid-transition navigation. Never gate writes, focus, pointer events or next steps on animation completion. Profile a week reveal and a full trip with CPU throttling. Prefer transform and opacity, constrain grid reflow to the local disclosure, drop blur if frames miss the 16.7 ms budget at 60 Hz. Frames 03–08, 17, 42, `components/WeeklyPlanSection.tsx:1416–1439`, `pages/ShoppingPage.tsx:176`.
- [ ] **Determinism.** Re-run the 54 states at both sizes and themes with test adapters and fixed dates aligned to household timezone. Wait for data, font readiness and image decode. Capture with animations disabled. Separately exercise normal and reduced motion, including a preference change mid-sheet, missing View Transitions support and failed image decode. Assert final roles, visibility, focus and geometry without sleeps or animation events. Frames 14, 42–42b, 51, `frontend/playwright.config.ts:30–42`, `55–74`, `index.css:51–85`.
- [ ] **Weight and resilience.** Compare like-for-like Vite builds. The baseline entry is 654.70 kB minified, above the 500 kB warning threshold. At gzip level 6 the entry is 174.33 kB and CSS 13.75 kB. Proposed cumulative ceilings above baseline are 5 kB gzip JS, 5 kB gzip CSS, zero motion-library bytes and 80 kB total transferred WOFF2. Use local emblems with the existing logo policy and deterministic fallback. Reject new third-party requests. Test the installed shell with offline assets, fonts blocked, images missing and logo permission off. Verify readable fallback and stable geometry even on a cold font miss. Frames 14, 17, 22, 49b, `frontend/index.html:3–20`, `components/StoreEmblem.tsx:47–72`, `components/MealPhoto.tsx:32–40`.

## 7. Recommended implementation roadmap and product decision queue

Ranked by expected visible return per line changed. Each PR has a single review target. Broader page prescriptions in §4 can follow as their controls are touched.

| Order | Effort · impact | PR boundary | Acceptance comparison |
| --- | --- | --- | --- |
| **POLISH-1** | S · Very High | Apply §2 type, ink and surface roles plus §3 timing and reduced-motion tokens. Start with shared styles and the page and food headings. | 01, 09, 11, 31 · Dish name outranks tags in either theme with fonts loaded or blocked. `index.css:18–53`, `pages/MealsPage.tsx:232` |
| **POLISH-2** | M · Very High | Introduce the shared meal frame, Tonight band and compact prep disclosure. Settle a replaced dinner using interaction 1. | 01–03, 09, 14 · Recognizable dish above the fold and same motif through detail. Test broken images, skipped nights and no Tonight. `components/WeeklyPlanSection.tsx:159–180`, `1077–1104`, `1561–1568` |
| **POLISH-3** | M · High | Share check feedback and track styling between Shopping and cooking. Promote trip totals, collapse Add, acknowledge store completion and float Undo. | 12–13, 16–20b · First grocery row visible at 390 × 844 with a populated list. Complete ten checks without displacement. `pages/ShoppingPage.tsx:891–998`, `pages/MealDetailPage.tsx:169–218` |
| **POLISH-4** | L · High | Pilot the accessible sheet with the Reroll and saved-meal flow, then reuse its choice rows for Customize. Gate adoption in other editors on the pilot. | 04–08, 18 · One-tap reroll, keyboard return and legible day exceptions at 375 px. Compare inline and sheet task completion before extending to breakfast, lunch and product links. `components/WeeklyPlanSection.tsx:243–281`, `1022–1042`, `1680–1699` |

### Owner decisions before writing each spec

| Decision | Recommended call and consequence | Evidence |
| --- | --- | --- |
| Product + architecture · type and asset budget | Approve Source Serif 4 and DM Sans within §6. Fall back to system UI beside the serif if the two faces exceed budget. | 01, 09, 11 · `frontend/index.html:3–20`, `index.css:12–28` |
| Architecture · motion stack | Approve CSS and feature-detected native transitions. Require a measured drag use case and new bundle decision before bringing in `motion`. | 05, 17, 51 · `frontend/package.json:16–30`, `index.css:56–85` |
| Product · week and gallery density | Approve a compact Tonight jump, first prep plus count and visual Meals grid as the default. Keep chronological cards. Defer a compact list toggle until large libraries show a scanning cost. | 01–03, 09 · `components/WeeklyPlanSection.tsx:1561–1568`, `pages/MealsPage.tsx:664` |
| Product · progress meaning | Approve whole-store denominators independent of search and Hide Done. Count purchased and in-cart, exclude at-home. Use “handled” for mixed states. This changes the meaning of a filtered bar. | 16–20b · `pages/ShoppingPage.tsx:690–726`, `959–962` |
| Product + accessibility · mobile choice UI | Approve the phone-only sheet pilot without drag and keep anchored desktop controls. Expansion depends on focus, keyboard and speed checks. | 04–08, 18 · `components/WeeklyPlanSection.tsx:265–281`, `pages/ShoppingPage.tsx:292–331` |
| Product + architecture · reconcile ADR-0010 | Confirm current Household-first sequence and whether feedback should remain on planned draft dinners. Recommend preserving both shipped behaviors during styling and documenting the decision separately. ADR-0010 describes Stores first and feedback after lock. | 02, 45–49 · `pages/OnboardingPage.tsx:58–63`, `components/WeeklyPlanSection.tsx:1285–1297`, `docs/adr/0010-warm-kitchen-design-system-and-store-emblems.md:28–37` |
