import type { Page } from '@playwright/test'

import { addMeal, addPerson, expect, expectNoHorizontalOverflow, seedHousehold, test } from './fixtures'

const FAVORITES = ['Beef Tacos', 'Sheet Pan Chicken', 'Veggie Curry', 'Pasta Bake', 'Fried Rice', 'Turkey Chili']

const dinners = (page: Page) => page.getByRole('region', { name: "This Week's Dinners" })
const night = (page: Page, day: string) => dinners(page).getByRole('article', { name: `${day} dinner` })

async function seedFavorites(page: Page) {
  for (const title of FAVORITES) await addMeal(page, title, [`${title.toLowerCase()} base`, 'onion'])
}

async function planWeek(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan My Week' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
}

async function openRerollMenu(page: Page, day: string) {
  await night(page, day).getByRole('button', { name: `More reroll options for ${day}` }).click()
  return page.getByRole('menu', { name: `Reroll options for ${day}` })
}

async function refreshShoppingList(page: Page) {
  await page.goto('/shopping')
  const refreshed = page.waitForResponse((r) => r.url().includes('/shopping-lists/generate'))
  await page.getByRole('button', { name: /^(Build List|Refresh from This Week)$/ }).first().click()
  expect((await refreshed).ok()).toBe(true)
}

test.describe('This Week', () => {
  test('generate week: no Lock/Draft UI, Customize expands in place, deals is a plain checkbox', async ({ page }) => {
    await seedHousehold(page)
    await seedFavorites(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'No dinner plan for this week yet' })).toBeVisible()

    const customize = page.getByRole('button', { name: 'Customize this week' })
    await expect(customize).toHaveAttribute('aria-expanded', 'false')
    await expect(customize).toContainText('5 dinners · 35% new · Deals on')
    await customize.click()
    await expect(customize).toHaveAttribute('aria-expanded', 'true')
    await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const useDeals = page.getByRole('checkbox', { name: 'Use weekly store deals' })
    await expect(useDeals).toBeChecked()
    await useDeals.uncheck()
    await expect(customize).toContainText('Deals off')
    await page.getByRole('textbox', { name: 'Dinners this week' }).fill('4')
    await expect(customize).toContainText('4 dinners')
    await page.getByLabel('Week notes').fill('quick 30-min meal Tuesday')
    await customize.click()
    await expect(page.getByRole('textbox', { name: 'Dinners this week' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Plan My Week' }).click()
    await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
    await expect(dinners(page).getByRole('article').filter({ has: page.getByRole('button', { name: 'Reroll', exact: true }) })).toHaveCount(4)

    await expect(dinners(page).getByRole('button', { name: /lock/i })).toHaveCount(0)
    await expect(dinners(page).getByText(/\b(Draft|Locked|Lock week|Unlock)\b/)).toHaveCount(0)
    await expect(dinners(page).getByRole('button', { name: /Edit Night/i })).toHaveCount(0)

    // Week navigation keeps the plan scoped to its own week.
    await page.getByRole('button', { name: 'Next Week' }).click()
    await expect(page.getByRole('heading', { name: 'No dinner plan for this week yet' })).toBeVisible()
    await page.getByRole('button', { name: 'Prev Week' }).click()
    await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible()
  })

  test('@mobile UX6-D first dinner starts near the fold and Tonight is one tap away', async ({ page }) => {
    await seedHousehold(page)
    await seedFavorites(page)
    await planWeek(page)
    await page.reload()

    const dinnerCards = dinners(page).getByRole('article').filter({ has: page.getByRole('button', { name: 'Reroll', exact: true }) })
    await expect(dinnerCards).toHaveCount(5)
    const firstTop = await dinnerCards.first().evaluate((element) => element.getBoundingClientRect().top + window.scrollY)
    expect(firstTop).toBeLessThan(700)

    const tonight = page.locator('#tonight-slot-card')
    await expect(tonight).toHaveCount(1)
    await expect(tonight.getByText('Tonight', { exact: true })).toBeVisible()
    const jump = dinners(page).getByRole('button', { name: /^(Tonight:|Jump to Tonight)/ })
    await expect(jump).toBeVisible()
    await jump.click()
    await expect(tonight).toBeInViewport()
  })

  test('+ Favorite pill sits in the header of a New Idea card and upgrades it to Favorite', async ({ page }) => {
    await seedHousehold(page, { settings: { default_new_meal_ratio: 0.2 } })
    await seedFavorites(page)
    await planWeek(page)

    const idea = dinners(page).getByRole('article').filter({ hasText: 'New Idea' }).first()
    await expect(idea).toBeVisible()
    // Background enrichment may still be polishing the brand-new idea; let it settle first.
    await expect(dinners(page).getByRole('status', { name: 'Preparing recipe details' })).toHaveCount(0, { timeout: 30_000 })
    const pill = idea.getByRole('button', { name: '+ Favorite' })
    const title = idea.getByRole('link').first()
    const pillBox = (await pill.boundingBox())!
    const titleBox = (await title.boundingBox())!
    // Touch-sized but still in the card's top header row.
    expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(titleBox.y + 1)
    expect(pillBox.height).toBeGreaterThanOrEqual(36)
    expect(pillBox.height).toBeLessThan(44)
    const name = (await title.textContent())!

    await pill.click()
    const upgraded = dinners(page).getByRole('article').filter({ has: page.getByRole('link', { name, exact: true }) })
    await expect(upgraded.getByRole('button', { name: '+ Favorite' })).toHaveCount(0)
    await expect(upgraded.locator('svg.sg-icon-pop')).toHaveCount(1)
    await expect(upgraded).not.toContainText('New Idea')
    await expect(upgraded.getByText('Favorite', { exact: true })).toBeVisible()

    await page.goto('/meals')
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
  })

  test('Reroll menu rerolls a night and supports pick-saved, leftovers, eat out and skip', async ({ page }) => {
    await seedHousehold(page)
    await seedFavorites(page)
    await planWeek(page)

    // Plain reroll
    const rerolled = page.waitForResponse((r) => /\/slots\/[^/]+\/reroll$/.test(r.url()))
    await night(page, 'Monday').getByRole('button', { name: 'Reroll', exact: true }).click()
    expect((await rerolled).ok()).toBe(true)
    await expect(night(page, 'Monday').getByRole('link').first()).toBeVisible()

    // Menu contents
    const menu = await openRerollMenu(page, 'Monday')
    for (const item of ['Any idea', 'Family Favorite', 'New Idea', 'On Sale', 'Pick a saved meal…', 'Switch to Leftovers', 'Switch to Eat Out', 'Skip this night']) {
      await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
    }
    const targeted = page.waitForResponse((r) => /\/slots\/[^/]+\/reroll$/.test(r.url()))
    await menu.getByRole('menuitem', { name: 'Family Favorite' }).click()
    expect((await targeted).ok()).toBe(true)
    await expect(menu).toHaveCount(0)
    await expect(night(page, 'Monday').getByText('Favorite', { exact: true })).toBeVisible()

    // Pick a saved meal
    await (await openRerollMenu(page, 'Tuesday')).getByRole('menuitem', { name: 'Pick a saved meal…' }).click()
    await page.getByRole('combobox', { name: 'Pick a saved meal for Tuesday' }).selectOption({ label: 'Turkey Chili' })
    await expect(night(page, 'Tuesday').getByRole('link', { name: 'Turkey Chili' })).toBeVisible()

    // Leftovers / Eat Out / Skip
    await (await openRerollMenu(page, 'Wednesday')).getByRole('menuitem', { name: 'Switch to Leftovers' }).click()
    await expect(night(page, 'Wednesday')).toContainText('Leftovers')
    await expect(night(page, 'Wednesday').getByRole('link')).toHaveCount(0)

    await (await openRerollMenu(page, 'Thursday')).getByRole('menuitem', { name: 'Switch to Eat Out' }).click()
    await expect(night(page, 'Thursday')).toContainText('Eat Out')
    await expect(night(page, 'Thursday').getByRole('link')).toHaveCount(0)

    await (await openRerollMenu(page, 'Friday')).getByRole('menuitem', { name: 'Skip this night' }).click()
    await expect(night(page, 'Friday')).toContainText('Unplanned / Skip')

    // A skipped night can be brought back in one tap.
    const replanned = page.waitForResponse((r) => /\/slots\/[^/]+\/reroll$/.test(r.url()))
    await night(page, 'Friday').getByRole('button', { name: 'Plan dinner for Friday' }).click()
    expect((await replanned).ok()).toBe(true)
    await expect(night(page, 'Friday').getByRole('button', { name: 'Reroll', exact: true })).toBeVisible()

    await expect(dinners(page).getByRole('button', { name: /Edit Night/i })).toHaveCount(0)
    await page.reload()
    await expect(night(page, 'Tuesday').getByRole('link', { name: 'Turkey Chili' })).toBeVisible()
    await expect(night(page, 'Wednesday')).toContainText('Leftovers')
  })

  test('visible trash skip shows Undo snackbar and restores the exact previous dinner', async ({ page }) => {
    await seedHousehold(page)
    await seedFavorites(page)
    await planWeek(page)

    const monday = night(page, 'Monday')
    const title = (await monday.getByRole('link').first().textContent())!
    const skipped = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && /\/slots\/[^/]+$/.test(new URL(r.url()).pathname),
    )
    await monday.getByRole('button', { name: 'Skip Monday dinner' }).click()
    expect((await skipped).ok()).toBe(true)
    await expect(page.getByRole('status').filter({ hasText: 'Skipped Monday dinner.' })).toBeVisible()
    await expect(monday.getByRole('link', { name: title, exact: true })).toHaveCount(0)

    const restored = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && /\/slots\/[^/]+$/.test(new URL(r.url()).pathname),
    )
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    expect((await restored).ok()).toBe(true)
    await expect(night(page, 'Monday').getByRole('link', { name: title, exact: true })).toBeVisible()
  })

  test('@mobile HARDEN-7 skip and restore controls fit 375px and 390px without horizontal overflow', async ({ page }) => {
    await seedHousehold(page)
    await seedFavorites(page)
    await planWeek(page)

    for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      await expectNoHorizontalOverflow(page)
      const monday = night(page, 'Monday')
      const skip = monday.getByRole('button', { name: 'Skip Monday dinner' })
      await expect(skip).toBeVisible()
      const box = await skip.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)

      await skip.click()
      const plan = monday.getByRole('button', { name: 'Plan dinner for Monday' })
      await expect(plan).toBeVisible()
      await expectNoHorizontalOverflow(page)
      const planBox = await plan.boundingBox()
      expect(planBox).not.toBeNull()
      expect(planBox!.x).toBeGreaterThanOrEqual(0)
      expect(planBox!.x + planBox!.width).toBeLessThanOrEqual(viewport.width)
      await page.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(monday.getByRole('button', { name: 'Skip Monday dinner' })).toBeVisible()
    }
  })

  test('breakfast picker: curated + custom chips remembered across days, prepared meal flows to Shopping List', async ({ page }) => {
    await seedHousehold(page)
    await seedFavorites(page)
    await addMeal(page, 'Overnight Oats', ['rolled oats', 'chia seeds'])
    await planWeek(page)

    const monday = night(page, 'Monday')
    // No legacy inline shopping-item CRUD box on the dinner card.
    await monday.getByRole('button', { name: 'Edit breakfast for Monday' }).click()
    await expect(monday.getByLabel('Add breakfast shopping item')).toHaveCount(0)
    // Curated chips toggle into the selection; custom input adds a remembered option.
    await monday.getByRole('button', { name: 'Cereal', exact: true }).click()
    await monday.getByRole('button', { name: 'Yogurt & Fruit', exact: true }).click()
    await monday.getByLabel('Breakfast options').fill('Granola bowls')
    await monday.getByRole('button', { name: 'Add', exact: true }).click()
    await monday.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(monday.getByLabel('Breakfast and school lunch')).toContainText('Cereal')
    await expect(monday.getByLabel('Breakfast and school lunch')).toContainText('Granola bowls')

    // The remembered custom option chip appears on another day's card.
    const wednesday = night(page, 'Wednesday')
    await wednesday.getByRole('button', { name: 'Edit breakfast for Wednesday' }).click()
    await expect(wednesday.getByRole('button', { name: 'Granola bowls', exact: true })).toBeVisible()
    await wednesday.getByRole('button', { name: 'Edit breakfast for Wednesday' }).click()

    // Prepared breakfast recipe select stays available and flows to the Shopping List.
    const tuesday = night(page, 'Tuesday')
    await tuesday.getByRole('button', { name: 'Edit breakfast for Tuesday' }).click()
    await tuesday.getByLabel('Prepared breakfast meal').selectOption({ label: 'Overnight Oats' })
    const breakfastSaved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes('/days/2/breakfast') && response.ok())
    await tuesday.getByRole('button', { name: 'Save', exact: true }).click()
    await breakfastSaved
    await expect(tuesday.getByLabel('Breakfast and school lunch')).toContainText('Overnight Oats')

    // Recurring grocery items are managed cleanly on /staples?tab=routines.
    await page.goto('/staples?tab=routines')
    await page.getByRole('button', { name: 'New Routine' }).click()
    const form = page.getByRole('form', { name: 'New routine' })
    await form.getByLabel('Title').fill('Weekday Breakfast')
    await form.getByLabel('Item 1 name').fill('Granola clusters')
    // New routines default to Mon–Fri active days.
    await form.getByRole('button', { name: 'Save routine' }).click()
    await expect(page.getByRole('button', { name: 'Edit Weekday Breakfast' })).toBeVisible()

    await refreshShoppingList(page)
    await expect(page.getByRole('checkbox', { name: 'Check off Granola clusters' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /Check off rolled oats/i })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /Check off chia seeds/i })).toBeVisible()
  })

  test('lunch picker: curated + custom lunch options, kid modes drive the Shopping List', async ({ page }) => {
    await seedHousehold(page)
    await addPerson(page, { name: 'Emma', role: 'kid' })
    await seedFavorites(page)
    await planWeek(page)

    // Seed Emma's lunch routine items via /staples?tab=routines (the dedicated home for groceries).
    await page.goto('/staples?tab=routines')
    await page.getByRole('button', { name: 'New Routine' }).click()
    const form = page.getByRole('form', { name: 'New routine' })
    await form.getByLabel('Title').fill("Emma's School Lunch")
    await form.getByLabel('Type').selectOption({ label: 'School Lunch' })
    await form.getByLabel('For Person').selectOption({ label: 'Emma' })
    // New routines default to Mon–Fri active days.
    await form.getByLabel('Item 1 name').fill('Sandwich bread')
    await form.getByLabel('Item 1 lunch role').selectOption({ label: 'Main (Pack only)' })
    await form.getByRole('button', { name: 'Add item' }).click()
    await form.getByLabel('Item 2 name').fill('Apples')
    await form.getByLabel('Item 2 lunch role').selectOption({ label: 'Snack (Pack & School)' })
    await form.getByRole('button', { name: 'Save routine' }).click()
    await expect(page.getByRole('button', { name: "Edit Emma's School Lunch" })).toBeVisible()

    await page.goto('/')
    const monday = night(page, 'Monday')
    await monday.getByRole('button', { name: 'Edit lunches for Monday' }).click()
    // No legacy inline shopping-item CRUD box on the dinner card.
    await expect(monday.getByLabel('Lunch shopping item')).toHaveCount(0)
    await expect(monday.getByLabel('Lunch item role')).toHaveCount(0)
    // Curated chip select + save (single child: no tab row needed).
    await monday.getByRole('button', { name: 'Sandwiches', exact: true }).click()
    await monday.getByRole('button', { name: "Save Emma's lunch", exact: true }).click()
    await expect(monday.getByRole('button', { name: /Emma: Pack · Sandwiches/ })).toBeVisible()

    // Custom lunch option is remembered and appears as a chip on another day.
    await monday.getByLabel('Lunch option').fill('Thermos pasta')
    await monday.getByRole('button', { name: "Save Emma's lunch", exact: true }).click()
    await expect(monday.getByRole('button', { name: /Emma: Pack · Thermos pasta/ })).toBeVisible()
    const tuesday = night(page, 'Tuesday')
    await tuesday.getByRole('button', { name: 'Edit lunches for Tuesday' }).click()
    await expect(tuesday.getByRole('button', { name: 'Thermos pasta', exact: true })).toBeVisible()
    await tuesday.getByRole('button', { name: 'Edit lunches for Tuesday' }).click()

    const row = (name: string) => page.getByRole('checkbox', { name: `Check off ${name}` })
    const SCHOOL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
    // The pill updates optimistically, so wait for the server before moving on.
    const cycle = async (day: string, from: string, to: string) => {
      const saved = page.waitForResponse((r) => /\/days\/\d\/lunch$/.test(r.url()) && r.request().method() === 'PUT')
      await night(page, day).getByRole('button', { name: `Emma: ${from}` }).click()
      expect((await saved).ok()).toBe(true)
      await expect(night(page, day).getByRole('button', { name: `Emma: ${to}` })).toBeVisible()
    }
    const cycleEveryDay = async (from: string, to: string) => {
      await page.goto('/')
      for (const day of SCHOOL_DAYS) await cycle(day, from, to)
    }

    // Packed lunches: main and snack are both needed.
    await refreshShoppingList(page)
    await expect(row('Sandwich bread')).toBeVisible()
    await expect(row('Apples')).toBeVisible()
    await expect(page.getByText("Routine: Emma's School Lunch").first()).toBeVisible()

    // One day on School + snacks still needs both for the other packed days.
    await page.goto('/')
    await cycle('Monday', 'Pack', 'School + snacks')
    await refreshShoppingList(page)
    await expect(row('Sandwich bread')).toBeVisible()
    await expect(row('Apples')).toBeVisible()
    await page.goto('/')
    await cycle('Monday', 'School + snacks', 'Off')
    await cycle('Monday', 'Off', 'Pack')

    // School lunch every day: the packed main drops off, snacks stay.
    await cycleEveryDay('Pack', 'School + snacks')
    await refreshShoppingList(page)
    await expect(row('Apples')).toBeVisible()
    await expect(row('Sandwich bread')).toHaveCount(0)

    // Off every day: nothing from the lunch routine is bought.
    await cycleEveryDay('School + snacks', 'Off')
    await refreshShoppingList(page)
    await expect(page.getByRole('heading', { name: 'Shopping List', level: 1 })).toBeVisible()
    await expect(row('Apples')).toHaveCount(0)
    await expect(row('Sandwich bread')).toHaveCount(0)
  })
})

test.describe('Meals library & Meal Detail', () => {
  test('add casual + URL meals, no raw source pills, edit in place, delete with confirm', async ({ page }) => {
    await seedHousehold(page)
    await page.goto('/meals')
    const quickAdd = page.getByRole('region', { name: 'Quick add meal' })

    await quickAdd.getByLabel('Meal description or recipe URL').fill('Beef tacos')
    await quickAdd.getByRole('button', { name: 'Add Meal' }).click()
    await expect(page.getByRole('article')).toHaveCount(1)

    await quickAdd.getByLabel('Meal description or recipe URL').fill('https://recipes.example.com/weeknight-chicken')
    await quickAdd.getByRole('button', { name: 'Add Meal' }).click()
    await expect(page.getByRole('article')).toHaveCount(2)
    // Background enrichment settles (stub LLM / stub recipe fetcher).
    await expect(page.getByRole('status', { name: 'Preparing recipe details' })).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByRole('main').getByText(/text[ _]casual|url[ _]import|recipe[ _]url/)).toHaveCount(0)

    await page.getByLabel('Filter by source').selectOption({ label: 'Recipe URL' })
    await expect(page.getByRole('article')).toHaveCount(1)
    await page.getByLabel('Filter by source').selectOption({ label: 'Casual' })
    await expect(page.getByRole('article')).toHaveCount(1)
    await page.getByLabel('Filter by source').selectOption({ label: 'All types' })
    await page.getByLabel('Search meals').fill('zzz-no-such-meal')
    await expect(page.getByRole('article')).toHaveCount(0)
    await page.getByLabel('Search meals').fill('')
    await expect(page.getByRole('article')).toHaveCount(2)

    // In-place edit: no route change.
    const first = page.getByRole('article').first()
    await first.getByRole('button', { name: 'Edit' }).click()
    await expect(page).toHaveURL(/\/meals$/)
    await page.getByLabel('Title').fill('Renamed Family Tacos')
    await page.getByRole('button', { name: /^Save/ }).first().click()
    await expect(page.getByRole('link', { name: 'Renamed Family Tacos' })).toBeVisible()
    await expect(page).toHaveURL(/\/meals$/)

    // Delete: one click to reveal, cancel keeps, confirm removes.
    const renamed = page.getByRole('article').filter({ has: page.getByRole('link', { name: 'Renamed Family Tacos' }) })
    await renamed.getByRole('button', { name: 'Delete' }).click()
    await expect(renamed.getByText('Delete?')).toBeVisible()
    await renamed.getByRole('button', { name: 'Cancel' }).click()
    await expect(renamed).toBeVisible()
    await renamed.getByRole('button', { name: 'Delete' }).click()
    await renamed.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByRole('link', { name: 'Renamed Family Tacos' })).toHaveCount(0)
    await expect(page.getByRole('article')).toHaveCount(1)
    await page.reload()
    await expect(page.getByRole('article')).toHaveCount(1)
  })

  test('Meal Detail: plain-text ingredients, similar recipes, Back to This Week, photo or icon fallback', async ({ page }) => {
    await seedHousehold(page)
    await addMeal(page, 'Beef Tacos', [
      { display_name: 'ground beef', quantity: 1, unit: 'lb', category: 'meat' },
      { display_name: 'taco shells', quantity: 12, category: 'pantry' },
    ])
    await planWeek(page)

    await dinners(page).getByRole('link', { name: 'Beef Tacos' }).click()
    await expect(page).toHaveURL(/\/meals\/[0-9a-f-]+$/)
    await expect(page.getByRole('heading', { name: 'Beef Tacos', level: 1 })).toBeVisible()

    const ingredients = page.getByRole('region', { name: 'Ingredients' })
    await expect(ingredients.getByRole('listitem')).toHaveCount(2)
    await expect(ingredients.getByRole('listitem').first()).toContainText('ground beef')
    await expect(ingredients.getByRole('checkbox')).toHaveCount(2)
    await expect(ingredients.getByText(/Meat & Seafood|Pantry/)).toHaveCount(0)

    // Photo or clean icon fallback — never a broken image.
    const overview = page.getByRole('region', { name: 'Recipe overview' })
    const brokenImages = await overview.locator('img').evaluateAll((images) =>
      images.filter((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth === 0).length,
    )
    expect(brokenImages).toBe(0)
    if ((await overview.locator('img').count()) === 0) {
      await expect(overview.getByRole('button', { name: 'Find a photo' })).toBeVisible()
    }

    const citations = page.getByRole('region', { name: 'Similar Recipes & Citations' })
    await citations.getByRole('button', { name: /Find similar recipes|Refresh/ }).click()
    await expect(citations.getByRole('link').first()).toBeVisible({ timeout: 20_000 })
    await expect(citations.getByRole('link').first()).toHaveAttribute('href', /^https:\/\//)
    await expect(citations).not.toContainText('No citations saved yet')

    const back = page.getByRole('link', { name: 'Back to This Week' })
    await expect(back).toBeVisible()
    await back.click()
    await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/)
    await expect(page.getByRole('heading', { name: 'This Week', level: 1 })).toBeVisible()

    // Arriving from the library keeps the library back-link.
    await page.goto('/meals')
    await page.getByRole('link', { name: 'Beef Tacos' }).click()
    await expect(page.getByRole('link', { name: 'Back to Meals' })).toBeVisible()
  })

  test('@mobile UX6-D failed cached photo stays in flow below the jump pill without overlapping a long title', async ({ page }) => {
    await seedHousehold(page)
    const title = 'UnbrokenFamilyDinnerTitleWithNoSpacesAtAll'
    const meal = await addMeal(page, title, ['superlongunbrokeningredientname'])
    const imagePath = `/api/v1/meals/${meal.id}/image`
    await page.route(`**/api/v1/meals/${meal.id}`, async (route) => {
      const response = await route.fetch()
      const body = (await response.json()) as Record<string, unknown>
      body.image_url = imagePath
      await route.fulfill({ response, json: body })
    })
    await page.route(`**${imagePath}**`, (route) => route.abort())

    await page.goto(`/meals/${meal.id}`)
    await expect(page.getByText('Photo unavailable')).toBeVisible()

    for (const viewport of [
      { width: 375, height: 667 },
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      const { width } = viewport
      await page.setViewportSize(viewport)
      const geometry = await page.evaluate(() => {
        const rect = (element: Element) => {
          const box = element.getBoundingClientRect()
          return { top: box.top, right: box.right, bottom: box.bottom, left: box.left, height: box.height }
        }
        const fallback = document.querySelector('[data-testid="meal-photo-fallback"]')
        const title = document.querySelector('h1')
        if (!fallback || !title) return null
        const caption = [...fallback.querySelectorAll('p')].find((element) => element.textContent === 'Photo unavailable')
        if (!caption) return null
        return {
          frame: rect(fallback),
          caption: rect(caption),
          controls: [...fallback.querySelectorAll('button, label')].map(rect),
          title: rect(title),
          viewportWidth: window.innerWidth,
          titleBeforeFallback: Boolean(title.compareDocumentPosition(fallback) & Node.DOCUMENT_POSITION_FOLLOWING),
          titleOverflows: title.scrollWidth > title.clientWidth + 1,
        }
      })
      expect(geometry, `missing photo fallback geometry at ${width}px`).not.toBeNull()
      if (!geometry) continue
      expect(geometry.titleBeforeFallback).toBe(true)
      expect(geometry.frame.right).toBeLessThanOrEqual(geometry.viewportWidth)
      expect(geometry.titleOverflows).toBe(false)
      expect(geometry.caption.top).toBeGreaterThanOrEqual(geometry.frame.top)
      expect(geometry.caption.bottom).toBeLessThanOrEqual(geometry.frame.bottom)
      for (const control of geometry.controls) {
        expect(control.height).toBeGreaterThanOrEqual(40)
        expect(control.bottom).toBeLessThanOrEqual(geometry.frame.bottom + 0.5)
        expect(control.top, `photo control overlaps title at ${width}px`).toBeGreaterThanOrEqual(geometry.title.bottom - 0.5)
      }
    }
  })
})
