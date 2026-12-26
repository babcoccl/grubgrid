import type { Page } from '@playwright/test'

import { addMeal, apiCall, expect, expectNoHorizontalOverflow, seedHousehold, test } from './fixtures'

type PlanResponse = { plan: { id: string; slots: { id: string; slot_date: string; day_of_week: number }[] } }

const PREP = 'Thaw the meat overnight.'

/** Plans a week, then puts `mealId` on tonight so the test does not depend on the weekday it runs. */
async function planWithTonight(page: Page, mealId: string) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan My Week' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
  const { household } = await apiCall<{ household: { timezone: string } }>(page, 'GET', '/auth/me')
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: household.timezone }).format(new Date())
  const { plan } = await apiCall<PlanResponse>(page, 'GET', '/meal-plans/current')
  const slot = plan.slots.find((item) => item.slot_date === today)!
  await apiCall(page, 'PATCH', `/meal-plans/${plan.id}/slots/${slot.id}`, { meal_id: mealId })
  await page.reload()
}

async function seedMeals(page: Page) {
  const extra = (protein: string) => ({ tags: { proteins: [protein] }, pre_prep_notes: PREP })
  const tonight = await addMeal(page, 'Roast Pork Tenderloin', ['pork tenderloin'], extra('pork'))
  await addMeal(page, 'Sheet Pan Chicken', ['chicken thighs'], extra('chicken'))
  await addMeal(page, 'Lemon Salmon', ['salmon'], extra('salmon'))
  await addMeal(page, 'Veggie Curry', ['chickpeas'], extra('vegetarian'))
  await addMeal(page, 'Pasta Bake', ['pasta'], { pre_prep_notes: PREP })
  return tonight
}

for (const mode of ['', '@mobile ']) {
  test(`${mode}POLISH-2 one plate follows a dish through reserved frames, with Tonight above the fold`, async ({ page }) => {
    await seedHousehold(page)
    const meal = await seedMeals(page)
    await planWithTonight(page, meal.id)

    const band = page.getByRole('button', { name: /^Jump to Tonight: Roast Pork Tenderloin/ })
    await expect(band).toBeVisible()
    const bandBox = (await band.boundingBox())!
    expect(bandBox.height).toBeGreaterThanOrEqual(96)
    expect(bandBox.y + bandBox.height).toBeLessThan(page.viewportSize()!.height - 80)

    const prep = page.getByRole('region', { name: 'Pre-prep reminders' })
    await expect(prep.getByRole('listitem')).toHaveCount(1)
    await prep.getByRole('button', { name: /^All \d prep notes$/ }).click()
    expect(await prep.getByRole('listitem').count()).toBeGreaterThan(1)
    await expectNoHorizontalOverflow(page)

    const tonight = page.locator('#tonight-slot-card')
    const media = tonight.getByTestId('meal-media')
    expect((await media.boundingBox())!.height).toBe(96)
    const artwork = await tonight.getByTestId('meal-plate').innerHTML()
    await band.click()
    await expect(tonight).toBeInViewport()

    await page.goto('/meals')
    const card = page.getByRole('article').filter({ has: page.getByRole('link', { name: meal.title }) })
    const header = (await card.getByTestId('meal-media').boundingBox())!
    expect(header.height).toBe(144)
    expect((await card.boundingBox())!.width - header.width).toBeLessThanOrEqual(2)
    expect(await card.getByTestId('meal-plate').innerHTML()).toBe(artwork)
    await expectNoHorizontalOverflow(page)

    await card.getByRole('link', { name: meal.title }).click()
    const detail = page.getByRole('region', { name: 'Recipe overview' })
    const frame = (await detail.getByTestId('meal-media').boundingBox())!
    expect(frame.width).toBeLessThanOrEqual(320)
    expect(frame.width / frame.height).toBeCloseTo(4 / 3, 1)
    expect(await detail.getByTestId('meal-plate').innerHTML()).toBe(artwork)
    await expectNoHorizontalOverflow(page)
  })
}

test('POLISH-2 reroll keeps the card and focus, and reduced motion skips the settle and stagger', async ({ page }) => {
  await seedHousehold(page)
  const meal = await seedMeals(page)
  await planWithTonight(page, meal.id)

  const tonight = page.locator('#tonight-slot-card')
  await expect(tonight.getByRole('link', { name: meal.title })).toBeVisible()
  await tonight.evaluate((card) => card.setAttribute('data-same-card', 'yes'))
  const reroll = tonight.getByRole('button', { name: 'Reroll', exact: true })
  await reroll.click()
  await expect(tonight.getByRole('link', { name: meal.title })).toHaveCount(0)
  await expect(tonight).toHaveAttribute('data-same-card', 'yes')
  await expect(reroll).toBeFocused()
  const settle = tonight.locator('.sg-reveal-up')
  await expect(settle).toHaveCSS('animation-duration', '0.26s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(settle).toHaveCSS('animation-duration', '0s')

  await page.getByRole('button', { name: 'Regenerate Week' }).click()
  await page.getByRole('button', { name: 'Yes, regenerate' }).click()
  const revealed = page.locator('article.sg-reveal-up')
  await expect(revealed).toHaveCount(3, { timeout: 30_000 })
  const delays = () => revealed.evaluateAll((cards) => cards.map((card) => getComputedStyle(card).animationDelay))
  expect(await delays()).toEqual(['0s', '0s', '0s'])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect(await delays()).toEqual(['0s', '0.06s', '0.12s'])
})
