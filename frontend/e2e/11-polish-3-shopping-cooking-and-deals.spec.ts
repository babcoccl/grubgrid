import type { Page } from '@playwright/test'

import { addMeal, apiCall, expect, expectNoHorizontalOverflow, seedHousehold, test } from './fixtures'

const toggles = (page: Page) => page.getByRole('checkbox', { name: /^Check off / })
const scrollY = (page: Page) => page.evaluate(() => window.scrollY)
const rowTops = (page: Page) => toggles(page).evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().top))

/** One store, 12 needed items, on a list built from this week's plan. */
async function seedTrip(page: Page) {
  await seedHousehold(page, { stores: ['Hannaford'], settings: { default_new_meal_ratio: 0 } })
  await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan My Week' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
  const stores = await apiCall<{ id: string }[]>(page, 'GET', '/households/stores')
  await page.goto('/shopping')
  await page.getByRole('button', { name: 'Build List' }).first().click()
  await expect(page.getByRole('button', { name: '+ Add item' })).toBeVisible()
  const { shopping_list: list } = await apiCall<{ shopping_list: { id: string; items: { id: string }[] } }>(page, 'GET', '/shopping-lists/current')
  for (const item of list.items) await apiCall(page, 'DELETE', `/shopping-lists/${list.id}/items/${item.id}`)
  for (let index = 1; index <= 12; index += 1) {
    await apiCall(page, 'POST', `/shopping-lists/${list.id}/items`, {
      display_name: `Grocery ${String(index).padStart(2, '0')}`,
      category: 'pantry',
      store_id: stores[0]!.id,
    })
  }
  await page.reload()
  await expect(toggles(page)).toHaveCount(12)
}

test('@mobile POLISH-3 first grocery row is above the fold and ten rapid check-offs move nothing', async ({ page }) => {
  await seedTrip(page)
  await expect(page.getByLabel('Item name')).toHaveCount(0)
  await expect(page.getByText('0 of 12 handled · 0 at home')).toBeVisible()
  const first = (await toggles(page).first().boundingBox())!
  const nav = (await page.getByRole('navigation', { name: 'Main mobile' }).boundingBox())!
  expect(first.y + first.height).toBeLessThanOrEqual(nav.y)

  for (const width of [375, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoHorizontalOverflow(page)
  }

  await toggles(page).nth(4).evaluate((row) => row.scrollIntoView({ block: 'center' }))
  const before = { scroll: await scrollY(page), tops: await rowTops(page) }
  expect(before.scroll).toBeGreaterThan(0)
  // Dispatch without auto-scroll and without waiting for responses, so saves and refetches overlap.
  for (let index = 0; index < 10; index += 1) await toggles(page).nth(index).evaluate((row: HTMLElement) => row.click())
  await expect(page.getByText('10 of 12 handled · 0 at home')).toBeVisible()
  await expect(page.getByRole('progressbar', { name: 'Hannaford progress' })).toHaveAttribute('aria-valuetext', '10 of 12')
  expect({ scroll: await scrollY(page), tops: await rowTops(page) }).toEqual(before)
})

test('POLISH-3 Store complete pulses once on the last check-off, and reduced motion is instant', async ({ page }) => {
  await seedTrip(page)
  const pulses = () => page.evaluate(() => (window as unknown as { pulses: number }).pulses)
  const watchPulses = () =>
    page.evaluate(() => {
      const state = window as unknown as { pulses: number }
      state.pulses = 0
      document.addEventListener('animationstart', (event) => {
        if (event.animationName === 'sg-emblem-pulse') state.pulses += 1
      })
    })
  await watchPulses()
  for (let index = 0; index < 12; index += 1) {
    await expect(page.getByText('Store complete')).toHaveCount(0)
    await toggles(page).nth(index).click()
    await expect(toggles(page).nth(index)).toHaveAttribute('aria-checked', 'true')
  }
  await expect(page.getByText('Store complete')).toBeVisible()
  await expect.poll(pulses).toBe(1)

  await page.reload()
  await expect(page.getByText('Store complete')).toBeVisible()
  await watchPulses()
  await page.getByLabel('Hide Done').check()
  await expect(toggles(page)).toHaveCount(0)
  await expect(page.getByText('Store complete')).toBeVisible()
  await page.getByLabel('Hide Done').uncheck()
  await expect(toggles(page)).toHaveCount(12)
  expect(await pulses()).toBe(0)

  const stroke = toggles(page).first().locator('path')
  await expect(stroke).toHaveCSS('stroke-dashoffset', '0px')
  await expect(stroke).toHaveCSS('transition-duration', '0.12s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(stroke).toHaveCSS('transition-duration', '0s')
  await toggles(page).first().click()
  await expect(stroke).toHaveCSS('stroke-dashoffset', '1px')
})

for (const mode of ['', '@mobile ']) {
  test(`${mode}POLISH-3 cooking progress stays pinned mid-recipe without shifting the checklist`, async ({ page }) => {
    await seedHousehold(page)
    const instructions = Array.from({ length: 12 }, () => 'Cook at 400F for 20 minutes, then rest.').join('\n')
    const meal = await addMeal(page, 'Sheet Pan Dinner', ['chicken', 'broccoli', 'potatoes'], {
      components: Array.from({ length: 5 }, (_, index) => ({ role: 'main', name: `Stage ${index + 1}`, instructions, sort_order: index })),
    })
    await page.goto(`/meals/${meal.id}`)
    const bar = page.getByRole('region', { name: 'Cooking progress' })
    const chicken = page.getByRole('checkbox', { name: 'chicken' })
    await chicken.evaluate((row) => row.scrollIntoView({ block: 'center' }))
    const before = (await chicken.boundingBox())!.y
    await chicken.click()
    await expect(bar.getByRole('progressbar', { name: 'Ingredients progress' })).toHaveAttribute('aria-valuetext', '1 of 3')
    expect((await chicken.boundingBox())!.y).toBe(before)

    const stage = page.getByRole('checkbox', { name: /Stage 4/ })
    await stage.evaluate((row) => row.scrollIntoView({ block: 'center' }))
    await stage.click()
    await expect(bar.getByRole('progressbar', { name: 'Steps progress' })).toHaveAttribute('aria-valuetext', '1 of 5')
    await expect(bar).toBeInViewport({ ratio: 1 })
    const top = mode ? (await page.getByRole('banner').boundingBox())!.height : 0
    expect(Math.abs((await bar.boundingBox())!.y - top)).toBeLessThanOrEqual(1)
    await expectNoHorizontalOverflow(page)

    await bar.getByRole('button', { name: 'Reset checklist' }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
  })
}

test('@mobile POLISH-3 Deals collapse secondary filters and keep a stable Add button', async ({ page }) => {
  await seedHousehold(page)
  await page.goto('/deals')
  await page.getByRole('button', { name: 'Refresh Flyers' }).first().click()
  const add = page.getByRole('button', { name: /^Add .* to shopping list$/ }).first()
  await expect(add).toHaveText('Add to List')
  await expect(page.getByLabel('Search deals')).toBeHidden()
  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(page.getByLabel('Search deals')).toBeVisible()
  await expectNoHorizontalOverflow(page)

  const card = page.getByRole('region', { name: 'Deals list' }).getByRole('listitem').first()
  const button = card.getByRole('button', { name: /shopping list$/ })
  const before = (await button.boundingBox())!
  await button.click()
  await expect(button).toHaveText('On List')
  expect((await button.boundingBox())!.width).toBe(before.width)
})
