import type { Page } from '@playwright/test'

import { addMeal, addPerson, expect, expectNoHorizontalOverflow, registerHousehold, seedHousehold, test } from './fixtures'

const dealsList = (page: Page) => page.getByRole('region', { name: 'Deals list' })
const check = (page: Page, name: string) => page.getByRole('checkbox', { name: `Check off ${name}`, exact: true })

/** Page content (everything inside <main>) stays within the phone viewport. */
async function expectContentFits(page: Page) {
  const offenders = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    return [...document.querySelectorAll('main, main *')]
      .filter((element) => {
        const scroller = element.closest('[data-horizontal-scroll]')
        const scrollerRect = scroller?.getBoundingClientRect()
        if (scrollerRect && scrollerRect.left >= -1 && scrollerRect.right <= width + 1) return false
        return element.getBoundingClientRect().right > width + 1
      })
      .map((element) => `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 40)}" right=${Math.round(element.getBoundingClientRect().right)}px`)
  })
  expect(offenders, `content wider than the viewport on ${page.url()}`).toEqual([])
}

async function refreshFlyers(page: Page) {
  await page.goto('/deals')
  const refreshed = page.waitForResponse((r) => r.url().includes('/deals/refresh'))
  await page.getByRole('button', { name: 'Refresh Flyers' }).first().click()
  expect((await refreshed).ok()).toBe(true)
  await expect(dealsList(page).getByText('Ground beef 80/20').first()).toBeVisible()
}

async function buildShoppingList(page: Page) {
  await page.goto('/shopping')
  const built = page.waitForResponse((r) => r.url().includes('/shopping-lists/generate'))
  await page.getByRole('button', { name: /^(Build List|Refresh from This Week)$/ }).first().click()
  expect((await built).ok()).toBe(true)
}

async function planWeek(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan My Week' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
}

test.describe('Deals', () => {
  test('refresh flyers, Hannaford + Bakery filters, no obsolete controls, add a deal to the list', async ({ page }) => {
    await seedHousehold(page)
    await refreshFlyers(page)

    // Obsolete UI stays gone.
    await expect(page.getByText(/Import Flyer Text/i)).toHaveCount(0)
    await expect(dealsList(page).getByText('Flipp', { exact: true })).toHaveCount(0)
    await expect(dealsList(page).getByRole('button', { name: /^Delete / })).toHaveCount(0)

    // One synced tile per flyer store; the Hannaford pill narrows to one.
    const tiles = dealsList(page).getByRole('listitem')
    const all = await tiles.count()
    expect(all).toBeGreaterThanOrEqual(2)
    await page.getByRole('button', { name: 'Hannaford', exact: true }).click()
    await expect(tiles).toHaveCount(1)
    await expect(tiles.first()).toContainText('Hannaford')
    await page.getByRole('button', { name: 'All Stores' }).click()
    await expect(tiles).toHaveCount(all)

    // Manual Bakery deal + category filter.
    await page.getByRole('button', { name: /Quick Add|Add Deal/ }).first().click()
    const quickAdd = page.getByRole('form', { name: 'Quick add deal' })
    await quickAdd.getByLabel('Store').selectOption({ label: 'Hannaford' })
    await quickAdd.getByLabel('Item').fill('Sourdough loaf')
    await quickAdd.getByLabel('Price').fill('$2.99')
    await quickAdd.getByLabel('Category').selectOption({ label: 'Bakery' })
    await quickAdd.getByRole('button', { name: 'Add Deal' }).click()
    await expect(dealsList(page).getByText('Sourdough loaf')).toBeVisible()
    await page.getByLabel('Filter by category').selectOption({ label: 'Bakery' })
    await expect(tiles).toHaveCount(1)
    await expect(tiles.first()).toContainText('Sourdough loaf')
    // Only hand-entered deals may be deleted.
    await expect(dealsList(page).getByRole('button', { name: 'Delete Sourdough loaf' })).toBeVisible()
    await page.getByLabel('Filter by category').selectOption({ label: 'All categories' })
    await page.getByLabel('Search deals').fill('sourdough')
    await expect(tiles).toHaveCount(1)
    await page.getByLabel('Search deals').fill('')

    // Add to list → pill flips → item is on the Shopping List under its store.
    await dealsList(page).getByRole('button', { name: 'Add Sourdough loaf to shopping list' }).click()
    await expect(dealsList(page).getByLabel('Sourdough loaf is on the shopping list')).toBeVisible()
    await page.goto('/shopping')
    await expect(check(page, 'Sourdough loaf')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Store for Sourdough loaf' })).toHaveValue(/.+/)
  })
})

test.describe('Shopping List', () => {
  test('build/refresh, dedup across meals, filter, store routing, saved product links, dismiss drawer, capability labels', async ({ page }) => {
    const household = await seedHousehold(page)
    await addMeal(page, 'Beef Tacos', ['ground beef', 'yellow onion'])
    await addMeal(page, 'Turkey Chili', ['ground turkey', 'yellow onion'])
    await planWeek(page)
    await buildShoppingList(page)

    // Dedup: the shared ingredient is one row crediting both dinners.
    await expect(check(page, 'yellow onion')).toHaveCount(1)
    const onionRow = page.getByTestId('item-yellow onion')
    await expect(onionRow).toContainText('Beef Tacos')
    await expect(onionRow).toContainText('Turkey Chili')
    // Rebuilding is idempotent; reload before using the recreated item rows.
    await buildShoppingList(page)
    await page.reload()
    await expect(check(page, 'yellow onion')).toHaveCount(1)
    await expect(check(page, 'ground beef')).toHaveCount(1)

    // Filter
    const filter = page.getByLabel('Filter items, aisle, or recipe')
    await filter.fill('turkey')
    await expect(check(page, 'ground turkey')).toBeVisible()
    await expect(check(page, 'ground beef')).toHaveCount(0)
    await filter.fill('')
    await expect(check(page, 'ground beef')).toBeVisible()

    // Store routing: reassign an item, then one-click move back to the primary store.
    const store = page.getByRole('combobox', { name: 'Store for ground beef' })
    await store.selectOption({ label: 'Aldi' })
    await expect(store).toHaveValue(household.store('Aldi').id)
    await expect(page.getByRole('heading', { name: /Aldi/ })).toBeVisible()
    const primary = household.stores.find((item) => item.is_primary_curbside) ?? household.store('Hannaford')
    await page.getByRole('button', { name: `Move ground beef to ${primary.name}` }).click()
    await expect(store).toHaveValue(primary.id)

    // Capability labels: no store claims an integration it does not have.
    await expect(page.getByRole('region', { name: 'Hannaford items' }).getByText('Manual & Saved Links')).toBeVisible()
    await expect(page.getByText(/Digital Cart/)).toHaveCount(0)

    // Saved product link (product memory)
    await page.getByRole('button', { name: 'Link saved product for ground beef' }).click()
    await page.getByLabel('Product URL for ground beef').fill('https://shop.example.com/p/ground-beef-80-20')
    await page.getByLabel('Product label for ground beef').fill('80/20 family pack')
    await page.getByRole('button', { name: 'Save for future weeks' }).click()
    const saved = page.getByRole('link', { name: 'Open saved product for ground beef' })
    await expect(saved).toHaveAttribute('href', 'https://shop.example.com/p/ground-beef-80-20')
    await expect(saved).toHaveAttribute('target', '_blank')
    await expect(saved).toHaveAttribute('rel', /noopener/)
    await expect(saved).toContainText('80/20 family pack')
    // …and it survives a rebuild of the list.
    await buildShoppingList(page)
    await expect(page.getByRole('link', { name: 'Open saved product for ground beef' })).toBeVisible()
    await page.goto('/settings')
    await expect(page.getByRole('region', { name: 'Saved Store Products' })).toContainText('80/20 family pack')
    await page.goto('/shopping')

    // Check off
    await check(page, 'ground turkey').click()
    await expect(check(page, 'ground turkey')).toHaveAttribute('aria-checked', 'true')

    // Dismiss → "Already at home" drawer → restore
    await page.getByRole('button', { name: 'Dismiss yellow onion (already at home)' }).click()
    await expect(check(page, 'yellow onion')).toHaveCount(0)
    const drawer = page.getByRole('region', { name: 'Already at home' })
    await expect(drawer.getByRole('heading', { name: 'Already at home (1)' })).toBeVisible()
    await drawer.getByRole('button', { name: /Already at home/ }).click()
    await drawer.getByRole('button', { name: 'Restore yellow onion' }).click()
    await expect(check(page, 'yellow onion')).toBeVisible()
    await expect(drawer).toHaveCount(0)

    // Manual item add + remove
    await page.getByRole('button', { name: '+ Add item' }).click()
    const quickAdd = page.getByRole('region', { name: 'Quick add item' })
    await quickAdd.getByLabel('Item name').fill('Paper towels')
    await quickAdd.getByRole('button', { name: 'Add Item' }).click()
    await expect(check(page, 'Paper towels')).toBeVisible()
    await page.getByRole('button', { name: 'Remove Paper towels from list' }).click()
    await expect(check(page, 'Paper towels')).toHaveCount(0)
  })

  test('@mobile UX6-C saved-row controls fit 390px/375px and ten check-offs preserve scroll position', async ({ page }) => {
    await seedHousehold(page, { settings: { default_new_meal_ratio: 0 } })
    const longItem = 'superlongunbrokenorganicchickenbreastfamilypack'
    await addMeal(page, 'UnbrokenFamilyDinnerTitleWithNoSpacesAtAll', [longItem, 'yellow onion'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await addMeal(page, 'Turkey Chili', ['ground turkey', 'black beans'])
    await addMeal(page, 'Pasta Night', ['pasta', 'parmesan cheese'])
    await addMeal(page, 'Salmon Bowls', ['salmon fillets', 'jasmine rice'])
    await planWeek(page)
    await buildShoppingList(page)

    const row = page.getByTestId(`item-${longItem}`)
    await expect(check(page, longItem)).toBeVisible()
    await row.getByRole('combobox', { name: `Store for ${longItem}` }).selectOption({ label: 'Aldi' })
    await expect(row.getByRole('combobox', { name: `Store for ${longItem}` })).not.toHaveValue('')
    await expect(
      page.getByRole('region', { name: 'Aldi items' }).getByRole('checkbox', { name: `Check off ${longItem}` }),
    ).toBeVisible()
    await row.getByRole('button', { name: `Link saved product for ${longItem}` }).click()
    await page.getByLabel(`Product URL for ${longItem}`).fill('https://shop.example.com/p/chicken-family-pack')
    await page.getByLabel(`Product label for ${longItem}`).fill('Family pack')
    await page.getByRole('button', { name: 'Save for future weeks' }).click()
    await expect(row.getByRole('link', { name: `Open saved product for ${longItem}` })).toBeVisible()

    for (const width of [390, 375]) {
      await page.setViewportSize({ width, height: 844 })
      await row.scrollIntoViewIfNeeded()
      const result = await row.evaluate((element, viewportWidth) => {
        const controls = [...element.querySelectorAll('button, select, a')]
        return controls.map((control) => {
          const rect = control.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return {
            label: control.getAttribute('aria-label') ?? control.textContent?.trim() ?? control.tagName,
            right: rect.right,
            height: rect.height,
            hit: hit === control || control.contains(hit),
          }
        }).map((control) => ({
          ...control,
          fits: control.right <= viewportWidth - 16 + 0.5,
        }))
      }, width)
      for (const control of result) {
        expect(control.fits, `${control.label} right edge at ${width}px`).toBe(true)
        expect(control.hit, `${control.label} center hit at ${width}px`).toBe(true)
      }
      expect(Math.min(...result.map((control) => control.height))).toBeGreaterThanOrEqual(40)
    }

    await page.setViewportSize({ width: 390, height: 844 })
    const toggles = page.getByRole('checkbox', { name: /^Check off / })
    await expect(toggles).toHaveCount(10)
    for (let index = 0; index < 10; index += 1) {
      const toggle = toggles.nth(index)
      await toggle.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      const scrollBefore = await page.evaluate(() => window.scrollY)
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      expect(await page.evaluate(() => window.scrollY), `scroll moved after check-off ${index + 1}`).toBe(scrollBefore)
    }
  })
})

test.describe('Staples', () => {
  test('+ Add to List ↔ ✓ On Next List drives the Shopping List; Breakfasts & Lunches tab manages routines', async ({ page }) => {
    await seedHousehold(page)
    await addPerson(page, { name: 'Emma', role: 'kid' })
    await page.goto('/staples')

    const quickAdd = page.getByRole('region', { name: 'Quick add' })
    await quickAdd.getByLabel('Staple name').fill('Cheese sticks')
    await quickAdd.getByLabel('Store').selectOption({ label: 'Hannaford' })
    await quickAdd.getByRole('button', { name: 'Add', exact: true }).click()
    const onList = page.getByRole('button', { name: 'Cheese sticks is on the next list; click to remove' })
    const addToList = page.getByRole('button', { name: 'Add Cheese sticks to shopping list' })
    await expect(onList.or(addToList)).toBeVisible()
    if (await addToList.isVisible()) await addToList.click()
    await expect(onList).toHaveAttribute('aria-pressed', 'true')
    await expect(onList).toHaveText('✓ On Next List')

    await page.goto('/shopping')
    const built = page.waitForResponse((r) => r.url().includes('/shopping-lists/generate'))
    await page.getByRole('button', { name: /^(Build Staples-Only List|Refresh from This Week)$/ }).first().click()
    expect((await built).ok()).toBe(true)
    await expect(check(page, 'Cheese sticks')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Store for Cheese sticks' })).not.toHaveValue('')

    await page.goto('/staples')
    await onList.click()
    await expect(addToList).toHaveText('+ Add to List')

    // Breakfasts & Lunches
    await page.getByRole('tab', { name: 'Breakfasts & Lunches' }).click()
    await expect(page).toHaveURL(/tab=routines/)
    await expect(page.getByRole('tab', { name: 'Breakfasts & Lunches' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: 'Breakfasts & School Lunches' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Quick-Start Presets' })).toBeVisible()
    const preset = page.getByRole('button', { name: /^\+ / }).first()
    const title = ((await preset.textContent()) ?? '').replace(/^\+\s*/, '')
    await preset.click()
    const toggle = page.getByRole('button', { name: `${title} active` }).or(page.getByRole('switch', { name: `${title} active` }))
    await expect(toggle.first()).toBeVisible()
    await expect(page.getByRole('button', { name: `Edit ${title}` }).first()).toBeVisible()
    await page.reload()
    await expect(page.getByRole('tab', { name: 'Breakfasts & Lunches' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: `Delete ${title}` }).first()).toBeVisible()
  })
})

test.describe('Navigation, Insights & themes', () => {
  test('desktop sidebar is sticky, lists every section, and Insights renders', async ({ page }) => {
    await seedHousehold(page)
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await planWeek(page)

    const nav = page.getByRole('navigation', { name: 'Main', exact: true })
    for (const label of ['This Week', 'Shopping List', 'Meals', 'Staples', 'Deals', 'Insights', 'Settings']) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('navigation', { name: 'Main mobile' })).toBeHidden()

    // Sticky: the sidebar stays pinned while a long page scrolls.
    await nav.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Household & Planning Defaults' })).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200)
    const sidebar = page.locator('aside')
    await expect(sidebar).toHaveCSS('position', 'sticky')
    expect(Math.round((await sidebar.boundingBox())!.y)).toBe(0)
    await expect(nav.getByRole('link', { name: 'Insights', exact: true })).toBeInViewport()

    await nav.getByRole('link', { name: 'Insights', exact: true }).click()
    await expect(page).toHaveURL(/\/insights$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByLabel('Lookback window')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)

    for (const label of ['Deals', 'Staples', 'Meals', 'Shopping List', 'This Week']) {
      await nav.getByRole('link', { name: label, exact: true }).click()
      await expect(nav.getByRole('link', { name: label, exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }
  })

  test('Light ↔ Dark theme applies on every page and persists across reloads', async ({ page }) => {
    await seedHousehold(page)
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await planWeek(page)
    const html = page.locator('html')
    const theme = (name: 'Light' | 'Dark') => page.getByRole('button', { name: `${name} theme` }).filter({ visible: true }).first()

    await theme('Dark').click()
    await expect(html).toHaveClass(/\bdark\b/)
    const darkBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    for (const path of ['/', '/shopping', '/meals', '/staples', '/deals', '/insights', '/settings']) {
      await page.goto(path)
      await expect(html).toHaveClass(/\bdark\b/)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }

    await theme('Light').click()
    await expect(html).not.toHaveClass(/\bdark\b/)
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(darkBackground)
    await page.reload()
    await expect(html).not.toHaveClass(/\bdark\b/)
    for (const path of ['/', '/shopping', '/meals', '/staples', '/deals', '/insights']) {
      await page.goto(path)
      await expect(html).not.toHaveClass(/\bdark\b/)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }
  })

  test('@mobile five-tab bottom nav, header Insights/Deals pills, and page content fits a 390px phone on every page', async ({ page }) => {
    await seedHousehold(page, { allergies: ['peanuts'] })
    await addPerson(page, { name: 'Emma', role: 'kid', allergies: ['milk'], block_household_plan: false })
    await addMeal(page, 'Cheddar Quesadillas With A Deliberately Long Family Recipe Title', ['cheddar cheese', 'flour tortillas'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await addMeal(page, 'Turkey Chili', ['ground turkey', 'yellow onion'])
    await planWeek(page)
    await expectContentFits(page)

    const tabs = page.getByRole('navigation', { name: 'Main mobile' })
    await expect(tabs.getByRole('link')).toHaveText(['This Week', 'Meals', 'Shopping', 'Staples', 'Settings'])
    await expect(page.locator('aside')).toBeHidden()
    const box = (await tabs.boundingBox())!
    await expect(tabs).toHaveCSS('position', 'fixed')
    expect(Math.round(box.y + box.height)).toBe(844)
    expect(Math.round(box.width)).toBe(390)

    // The planner controls remain usable at phone width.
    const more = page.getByRole('button', { name: /^More reroll options for / }).first()
    for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      await more.evaluate((button) => button.scrollIntoView({ block: 'center' }))
      await more.click()
      const scrollY = await page.evaluate(() => window.scrollY)
      const sheet = page.getByRole('dialog', { name: /dinner options$/ })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole('heading', { name: /dinner options$/ })).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(sheet.getByRole('button', { name: 'Skip this night' })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(sheet.getByRole('button', { name: /^Close/ })).toBeFocused()
      await expectContentFits(page)
      await sheet.getByRole('button', { name: 'Pick a saved meal…' }).click()
      const picker = page.getByRole('dialog', { name: 'Pick a saved meal' })
      await picker.getByRole('searchbox').fill('tacos')
      await expect(picker.getByRole('button', { name: /Beef Tacos/ })).toBeVisible()
      await picker.getByRole('button', { name: /Back/ }).click()
      await sheet.getByRole('button', { name: /^Close/ }).click()
      await expect(more).toBeFocused()
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollY)
    }

    await tabs.getByRole('link', { name: 'Meals' }).click()
    await expect(page.getByRole('heading', { name: 'Meals', level: 1 })).toBeVisible()
    // Meals library width is covered by Finding #4 below.
    await page.getByRole('link', { name: 'Beef Tacos' }).click()
    await expect(page.getByRole('heading', { name: 'Beef Tacos', level: 1 })).toBeVisible()
    await expectContentFits(page)

    await tabs.getByRole('link', { name: 'Shopping' }).click()
    await page.getByRole('button', { name: /^(Build List|Refresh from This Week)$/ }).first().click()
    await expect(page.getByRole('checkbox', { name: 'Check off ground beef' })).toBeVisible()
    await expectContentFits(page)

    await tabs.getByRole('link', { name: 'Staples' }).click()
    await expect(page.getByRole('tab', { name: 'Pantry Staples' })).toBeVisible()
    await expectContentFits(page)
    await page.getByRole('tab', { name: 'Breakfasts & Lunches' }).click()
    await expectContentFits(page)

    await tabs.getByRole('link', { name: 'Settings' }).click()
    await expect(page.getByRole('region', { name: 'Household & Planning Defaults' })).toBeVisible()
    await expectContentFits(page)

    const header = page.getByRole('banner')
    await header.getByRole('link', { name: 'Insights' }).click()
    await expect(page).toHaveURL(/\/insights$/)
    await expectContentFits(page)
    await header.getByRole('link', { name: 'Deals' }).click()
    await page.getByRole('button', { name: 'Refresh Flyers' }).first().click()
    await expect(dealsList(page).getByText('Ground beef 80/20').first()).toBeVisible()
    await expectContentFits(page)

    // Theme and sign-out live in Settings → Account & Appearance, not the mobile header.
    await expect(header.getByRole('link', { name: 'Insights' })).toBeVisible()
    await expect(header.getByRole('link', { name: 'Deals' })).toBeVisible()
    await expect(header.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
    await expect(header.getByRole('button', { name: /^Theme: / })).toHaveCount(0)
    await tabs.getByRole('link', { name: 'Settings' }).click()
    const account = page.getByRole('region', { name: 'Account & Appearance' })
    await expect(account).toBeVisible()
    await account.getByRole('button', { name: 'Dark theme' }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expectContentFits(page)
    await tabs.getByRole('link', { name: 'This Week' }).click()
    await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible()
    await expectContentFits(page)
  })

  test('@mobile QA-1 Finding #3: signed-in pages never scroll sideways on a 390px phone', async ({ page }) => {
    await seedHousehold(page)
    const tacos = await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await addMeal(page, 'Turkey Chili', ['ground turkey', 'yellow onion'])
    // Populated This Week cards (after planning) must fit too.
    await page.goto('/')
    await page.getByRole('button', { name: 'Plan My Week' }).click()
    await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
    await expectNoHorizontalOverflow(page)
    for (const path of ['/meals', `/meals/${tacos.id}`, '/shopping', '/staples', '/settings', '/insights', '/deals']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await expectNoHorizontalOverflow(page)
    }
  })

  test('@mobile QA-1 Finding #4: Meals quick-add example cards fit a 390px phone', async ({ page }) => {
    await seedHousehold(page)
    await page.goto('/meals')
    await expect(page.getByRole('region', { name: 'Quick add meal' })).toBeVisible()
    await expectContentFits(page)
  })

  test('@mobile onboarding wizard steps and launch screen fit a phone', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.goto('/register')
    await expectNoHorizontalOverflow(page)

    await registerHousehold(page, 'Mobile Onboarding')
    await page.goto('/onboarding')
    await expect(page.getByRole('heading', { name: /Who's around the dinner table\?/ })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Next: Allergies' }).click()

    await expect(page.getByRole('heading', { name: /Any food allergies we should watch out for\?/ })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'No known food allergies' }).click()
    await page.getByRole('button', { name: 'Next: Dinner Tastes' }).click()

    await expect(page.getByRole('heading', { name: "What's your overall meal style?" })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await page.getByRole('button', { name: 'Italian' }).click()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Save & Continue' }).click()

    await expect(page.getByRole('heading', { name: /What basics do you already keep on hand\?/ })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Skip for now' }).click()

    await expect(page.getByRole('heading', { name: /Where do you like to grocery shop\?/ })).toBeVisible()
    await page.getByLabel('ZIP code').fill('04101')
    await page.getByRole('button', { name: 'Find local stores' }).click()
    await page.getByRole('button', { name: /^Hannaford/ }).click()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Build My First Week' }).click()

    await expect(page.getByRole('heading', { name: /Building your first week|All set!/ })).toBeVisible({ timeout: 30_000 })
    await expectNoHorizontalOverflow(page)
  })
})
