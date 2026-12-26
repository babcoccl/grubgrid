import { addMeal, apiCall, expect, registerHousehold, seedHousehold, test } from './fixtures'
import type { Page } from '@playwright/test'

const PHONES = [{ width: 390, height: 844 }, { width: 375, height: 667 }]

/** The shell clips overflow, so measure visible cards and controls instead of the document width. */
async function expectFits(page: Page) {
  const width = page.viewportSize()!.width
  const wide = await page.locator('main :is(.card, .btn, .input, h1, h2, [role=tablist])').evaluateAll(
    (nodes, limit) => nodes
      .map((node) => ({ text: node.textContent?.slice(0, 40), rect: node.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && (rect.right > limit + 0.5 || rect.left < -0.5))
      .map(({ text }) => text),
    width,
  )
  expect(wide, `overflow on ${page.url()}`).toEqual([])
}

async function expectPillBehind(page: Page, tablist: string, option: string) {
  const list = page.getByRole('tablist', { name: tablist }).or(page.getByRole('group', { name: tablist }))
  const target = list.getByText(option, { exact: true })
  const pill = list.locator('> span[aria-hidden]')
  await expect.poll(async () => {
    const [a, b] = await Promise.all([pill.boundingBox(), target.boundingBox()])
    return Math.max(Math.abs(a!.x - b!.x), Math.abs(a!.y - b!.y), Math.abs(a!.width - b!.width), Math.abs(a!.height - b!.height))
  }).toBeLessThan(1.5)
}

for (const viewport of PHONES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`@mobile POLISH-5 empty and filled screens fit ${viewport.width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme })
      await page.goto('/register')
      await expect(page.getByRole('heading', { name: 'SupperGrid', level: 1 })).toBeVisible()
      await expectFits(page)

      await seedHousehold(page)
      for (const [path, title, action] of [
        ['/', 'No dinner plan for this week yet', 'Plan My Week'],
        ['/meals', 'Build your family rotation', 'Start with an example'],
        ['/shopping', 'No meal plan for this week yet', "Plan This Week's Dinners"],
        ['/staples', 'Never forget the regulars', 'Open Starter Pack'],
        ['/deals', 'No deals yet this week', 'Refresh Flyers'],
        ['/insights', 'Your kitchen story starts here', 'Add Meals'],
      ] as const) {
        await page.goto(path)
        const card = page.locator('section', { has: page.getByRole('heading', { name: title }) }).last()
        await expect(card).toBeVisible()
        await expect(card.getByRole('button', { name: action }).or(card.getByRole('link', { name: action }))).toBeVisible()
        await expectFits(page)
      }

      const meal = await addMeal(page, 'Cheddar Quesadillas With A Deliberately Long Family Recipe Title', ['cheddar cheese'])
      await apiCall(page, 'POST', '/staples', {
        display_name: 'Lunchbox Cheese Sticks', staple_group: 'pantry_core', cadence: 'weekly',
        stock_mode: 'buy_regularly', is_active: true, category: 'dairy',
      })
      await page.goto('/staples')
      await expect(page.getByText('Lunchbox Cheese Sticks')).toBeVisible()
      await expectFits(page)
      await page.goto('/meals')
      await page.getByLabel('Search meals').fill('zzz')
      await page.getByRole('button', { name: 'Clear filters' }).click()
      await expect(page.getByRole('link', { name: /Cheddar Quesadillas/ }).first()).toBeVisible()
      await page.goto('/insights')
      await expect(page.getByLabel('Kid-Fork Ready')).toContainText('of 1 meals')
      await expectFits(page)
      expect(meal.id).toBeTruthy()
    })
  }
}

test('@mobile POLISH-5 pills land on the chosen option without moving hitboxes', async ({ page }) => {
  await seedHousehold(page)
  await addMeal(page, 'Beef Tacos', ['ground beef'])

  await page.goto('/staples')
  const pantry = page.getByRole('tab', { name: 'Always in Pantry' })
  const before = await pantry.boundingBox()
  await expectPillBehind(page, 'Stock mode', 'Buy Regularly')
  await pantry.click()
  expect(await pantry.boundingBox()).toEqual(before)
  await expectPillBehind(page, 'Stock mode', 'Always in Pantry')

  await page.goto('/meals')
  await page.getByRole('tab', { name: 'Archived' }).click()
  await expectPillBehind(page, 'Filter by status', 'Archived')

  await page.goto('/insights')
  await page.getByRole('button', { name: '16 weeks' }).click()
  await expectPillBehind(page, 'Lookback window', '16 weeks')

  const nav = page.getByRole('navigation', { name: 'Main mobile' })
  await nav.getByRole('link', { name: 'Meals' }).click()
  await nav.getByRole('link', { name: 'Settings' }).click()
  await expect.poll(async () => {
    const [lozenge, link] = await Promise.all([
      nav.locator('span[aria-hidden]').boundingBox(),
      nav.getByRole('link', { name: 'Settings' }).boundingBox(),
    ])
    return Math.abs(lozenge!.x - link!.x)
  }).toBeLessThan(1)
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link').nth(1).click()
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link').nth(1)).toHaveAttribute('aria-current', 'location')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/staples')
  await page.getByRole('tab', { name: 'Always in Pantry' }).click()
  await expect(page.getByRole('tablist', { name: 'Stock mode' }).locator('> span')).toHaveCSS('transition-duration', '0s')
})

for (const viewport of PHONES) {
  test(`@mobile POLISH-5 onboarding slides its body and keeps the footer still at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerHousehold(page)
    await page.goto('/onboarding')
    await expect(page.getByText('Step 1 of 5 · Household')).toBeVisible()
    await page.getByRole('button', { name: 'Next: Allergies' }).click()
    const heading = page.getByRole('heading', { name: 'Any food allergies we should watch out for?' })
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport()
    await expect(page.getByText('Step 2 of 5 · Allergies')).toBeVisible()
    const animated = (selector: string) => page.locator(selector).evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).animationName))
    expect(new Set(await animated('.sg-step-enter > section > :not([data-step-footer])'))).toEqual(new Set(['sg-step-enter']))
    expect(await animated('.sg-step-enter > section > [data-step-footer]')).toEqual(['none'])
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('heading', { name: /Who's around the dinner table/ })).toBeFocused()
    await expectFits(page)
  })
}

test('POLISH-5 desktop empties, insights and staples render without overflow', async ({ page }) => {
  await seedHousehold(page)
  await addMeal(page, 'Beef Tacos', ['ground beef'])
  for (const path of ['/', '/meals', '/shopping', '/staples', '/deals', '/insights']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expectFits(page)
  }
  await page.goto('/staples')
  await expectPillBehind(page, 'Stock mode', 'Buy Regularly')
})
