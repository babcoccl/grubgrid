import type { Page } from '@playwright/test'

import { addMeal, addPerson, expect, seedHousehold, test } from './fixtures'

const KID_NOTE = 'Plain cheese quesadilla for the kids'

const dinners = (page: Page) => page.getByRole('region', { name: "This Week's Dinners" })
const defaults = (page: Page) => page.getByRole('region', { name: 'Household & Planning Defaults' })
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true })

async function planWeek(page: Page, button = 'Plan My Week') {
  await page.getByRole('button', { name: button }).click()
  if (button === 'Regenerate Week') {
    await page.getByRole('button', { name: 'Yes, regenerate' }).click()
  }
  await expect(page.getByRole('status', { name: 'Planning this week' })).toHaveCount(0, { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
}

async function saveDefaults(page: Page) {
  const saved = page.waitForResponse((r) => r.url().endsWith('/households/current') && r.request().method() === 'PATCH')
  await defaults(page).getByRole('button', { name: 'Save defaults' }).click()
  expect((await saved).ok()).toBe(true)
}

test.describe('Settings matrix — toggles, appliances & schedule', () => {
  test('Kid Fork toggle ON shows kid forks everywhere; OFF removes them everywhere', async ({ page }) => {
    await seedHousehold(page)
    const meal = await addMeal(
      page,
      'Cheddar Quesadillas',
      ['cheddar cheese', { display_name: 'plain tortillas', for_kid_variation: true }],
      { kid_variation_notes: KID_NOTE },
    )

    // ON (default)
    await page.goto('/settings')
    const toggle = defaults(page).getByRole('checkbox', { name: /Enable Kid Fork notes/ })
    await expect(toggle).toBeChecked()

    await nav(page, 'This Week').click()
    await planWeek(page)
    const night = dinners(page).getByRole('article').filter({ has: page.getByRole('link', { name: 'Cheddar Quesadillas' }) })
    await night.getByRole('button', { name: 'Kid Fork' }).click()
    await expect(night.getByText(KID_NOTE)).toBeVisible()

    await nav(page, 'Meals').click()
    await expect(page.getByRole('switch', { name: 'Kid Fork Only' })).toBeVisible()
    const card = page.getByRole('article').filter({ has: page.getByRole('link', { name: 'Cheddar Quesadillas' }) })
    await expect(card.getByText(`Kid Fork: ${KID_NOTE}`)).toBeVisible()
    await card.getByRole('button', { name: 'Edit' }).click()
    await expect(page.getByLabel('Kid Variation Notes')).toHaveValue(KID_NOTE)
    await expect(page.getByLabel('Ingredient 2 kid fork')).toBeChecked()

    await page.goto(`/meals/${meal.id}`)
    await expect(page.getByRole('region', { name: 'Kid Fork' })).toContainText(KID_NOTE)
    await expect(page.getByRole('region', { name: 'Ingredients' })).toContainText('kid fork')

    // OFF
    await nav(page, 'Settings').click()
    await toggle.uncheck()
    await saveDefaults(page)

    // Client-side navigation (no reload): the change must propagate immediately.
    await nav(page, 'This Week').click()
    await expect(dinners(page).getByRole('link', { name: 'Cheddar Quesadillas' })).toBeVisible()
    await expect(dinners(page).getByRole('button', { name: 'Kid Fork' })).toHaveCount(0)
    await expect(page.getByRole('main').getByText(KID_NOTE)).toHaveCount(0)

    await nav(page, 'Meals').click()
    await expect(card).toBeVisible()
    await expect(page.getByRole('main').getByText(/Kid Fork/)).toHaveCount(0)
    await expect(page.getByRole('main').getByText(KID_NOTE)).toHaveCount(0)
    await card.getByRole('button', { name: 'Edit' }).click()
    await expect(page.getByLabel('Title')).toBeVisible()
    await expect(page.getByLabel('Kid Variation Notes')).toHaveCount(0)
    await expect(page.getByLabel('Ingredient 2 kid fork')).toHaveCount(0)

    await page.goto(`/meals/${meal.id}`)
    await expect(page.getByRole('heading', { name: 'Cheddar Quesadillas', level: 1 })).toBeVisible()
    await expect(page.getByRole('main').getByText(/kid fork/i)).toHaveCount(0)
    await expect(page.getByRole('main').getByText(KID_NOTE)).toHaveCount(0)

    // And it survives a reload, then turns back on.
    await page.goto('/settings')
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await saveDefaults(page)
    await nav(page, 'This Week').click()
    await expect(night.getByRole('button', { name: 'Kid Fork' })).toBeVisible()
  })

  test('Breakfast & School Lunch toggle shows the footer above the feedback bar; OFF hides it', async ({ page }) => {
    await seedHousehold(page)
    await addPerson(page, { name: 'Emma', role: 'kid' })
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])

    await page.goto('/')
    await planWeek(page)
    const night = dinners(page).getByRole('article').filter({ has: page.getByRole('link', { name: 'Beef Tacos' }) })
    const footer = night.getByLabel('Breakfast and school lunch')
    const feedback = night.getByLabel('Meal feedback')
    await expect(footer).toBeVisible()
    await expect(footer).toContainText('Breakfast')
    await expect(footer).toContainText('Lunches')
    const footerBox = (await footer.boundingBox())!
    const feedbackBox = (await feedback.boundingBox())!
    const cardBox = (await night.boundingBox())!
    // Footer sits above the feedback bar, and the feedback bar is the bottommost block of the card.
    expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(feedbackBox.y + 1)
    expect(cardBox.y + cardBox.height - (feedbackBox.y + feedbackBox.height)).toBeLessThan(24)
    // "Quiet": two short lines with 40px edit controls, not a full editor.
    expect(footerBox.height).toBeLessThan(96)

    await nav(page, 'Settings').click()
    const toggle = defaults(page).getByRole('checkbox', { name: /Show Breakfast & School Lunch on This Week/ })
    await expect(toggle).toBeChecked()
    await toggle.uncheck()
    await saveDefaults(page)

    await nav(page, 'This Week').click()
    await expect(night).toBeVisible()
    await expect(dinners(page).getByLabel('Breakfast and school lunch')).toHaveCount(0)
    await expect(dinners(page).getByRole('button', { name: /Edit (breakfast|lunches) for/ })).toHaveCount(0)
    await expect(feedback).toBeVisible()
    const cardAfter = (await night.boundingBox())!
    const feedbackAfter = (await feedback.boundingBox())!
    expect(cardAfter.y + cardAfter.height - (feedbackAfter.y + feedbackAfter.height)).toBeLessThan(24)

    await page.reload()
    await expect(night).toBeVisible()
    await expect(dinners(page).getByLabel('Breakfast and school lunch')).toHaveCount(0)
  })

  test('appliances + weekly schedule drive leftovers, schedule chip and planner warnings', async ({ page }) => {
    await seedHousehold(page, { settings: { appliances: ['oven', 'stovetop', 'instant_pot'], default_new_meal_ratio: 0 } })
    for (const title of ['Instant Pot Chili', 'Instant Pot Carnitas', 'Instant Pot Risotto', 'Instant Pot Stew', 'Instant Pot Curry', 'Instant Pot Ribs']) {
      await addMeal(page, title, ['onion', 'stock'], { prep_minutes: 20, cook_minutes: 40, tags: { cooking_methods: ['instant pot'] } })
    }

    await page.goto('/settings')
    const appliances = page.getByRole('region', { name: 'Kitchen Appliances' })
    const instantPot = appliances.getByRole('button', { name: 'Instant Pot / Pressure Cooker' })
    await expect(instantPot).toHaveAttribute('aria-pressed', 'true')
    const applianceSaved = page.waitForResponse((r) => r.url().endsWith('/households/current') && r.request().method() === 'PATCH')
    await instantPot.click()
    expect((await applianceSaved).ok()).toBe(true)
    await expect(instantPot).toHaveAttribute('aria-pressed', 'false')

    const schedule = page.getByRole('region', { name: 'Weekly Cooking Schedule' })
    await schedule.getByRole('button', { name: /^Tuesday/ }).click()
    await schedule.getByRole('radio', { name: '30m' }).check()
    await schedule.getByLabel('Tuesday schedule label').fill('Soccer night')
    await schedule.getByRole('button', { name: /^Wednesday/ }).click()
    await schedule.getByRole('radio', { name: 'Leftovers' }).check()
    await schedule.getByRole('button', { name: /^Monday/ }).click()
    // An unowned appliance is no longer offered as a nightly preference.
    await expect(schedule.getByRole('radio', { name: /Instant Pot/ })).toHaveCount(0)
    await schedule.getByRole('radio', { name: 'Oven', exact: true }).check()
    await schedule.getByRole('button', { name: 'Save Schedule' }).click()
    await expect(schedule.getByText('Saved', { exact: true })).toBeVisible()

    await page.reload()
    await expect(instantPot).toHaveAttribute('aria-pressed', 'false')
    await expect(schedule.getByRole('radio', { name: 'Oven', exact: true })).toBeChecked()
    await schedule.getByRole('button', { name: 'Tuesday · ≤30m' }).click()
    await expect(schedule.getByRole('radio', { name: '30m' })).toBeChecked()
    await expect(schedule.getByLabel('Tuesday schedule label')).toHaveValue('Soccer night')
    await schedule.getByRole('button', { name: 'Wednesday · Leftovers' }).click()
    await expect(schedule.getByRole('radio', { name: 'Leftovers' })).toBeChecked()

    await nav(page, 'This Week').click()
    await planWeek(page)
    // Regenerate too: the schedule must hold on every generation, not just the first.
    await planWeek(page, 'Regenerate Week')

    const wednesday = dinners(page).getByRole('article', { name: 'Wednesday dinner' })
    await expect(wednesday).toContainText('Leftovers')
    await expect(wednesday.getByRole('link')).toHaveCount(0)

    const tuesday = dinners(page).getByRole('article', { name: 'Tuesday dinner' })
    await expect(tuesday).toContainText('Soccer night · ≤30m')
    await expect(tuesday.locator('a[href^="/meals/"]')).toHaveCount(1)

    await expect(dinners(page).getByText(/requires unowned specialized appliance: instant pot\./).first()).toBeVisible()
    await expect(dinners(page).getByText(/Tuesday dinner '.+' needs about \d+ active minutes, over the 30-minute budget\./)).toBeVisible()
  })

  test('planning defaults: dinners/week 5 → 3, new-meal ratio and favorite blogs persist and drive This Week', async ({ page }) => {
    await seedHousehold(page)
    for (const title of ['Beef Tacos', 'Sheet Pan Chicken', 'Veggie Curry', 'Pasta Bake', 'Fried Rice', 'Turkey Chili']) {
      await addMeal(page, title, ['onion'])
    }
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Customize this week' })).toContainText('5 dinners')

    await page.goto('/settings')
    const count = defaults(page).getByRole('textbox', { name: 'Dinners per week (1–7)' })
    await expect(count).toHaveValue('5')
    await count.fill('3')
    const ratio = defaults(page).getByLabel('New meal ratio')
    await expect(ratio).toHaveValue('35')
    for (let step = 0; step < 5; step += 1) await ratio.press('ArrowRight')
    await expect(ratio).toHaveValue('60')
    await expect(defaults(page).getByText('60% — Mostly new ideas')).toBeVisible()
    await saveDefaults(page)

    const blogs = page.getByRole('region', { name: 'Favorite Food Blogs' })
    await blogs.getByLabel('Favorite food blog domain').fill('budgetbytes.com')
    await blogs.getByRole('button', { name: 'Add Blog' }).click()
    await blogs.getByRole('button', { name: 'Save Favorite Blogs' }).click()
    await expect(blogs.getByText(/saved/i)).toBeVisible()

    await page.reload()
    await expect(count).toHaveValue('3')
    await expect(defaults(page).getByLabel('New meal ratio')).toHaveValue('60')
    await expect(defaults(page).getByText('60% — Mostly new ideas')).toBeVisible()
    await expect(blogs.getByRole('button', { name: 'Remove budgetbytes.com' })).toBeVisible()

    await nav(page, 'This Week').click()
    await expect(page.getByRole('button', { name: 'Customize this week' })).toContainText('3 dinners')
    await planWeek(page)
    await expect(dinners(page).getByRole('article').filter({ has: page.getByRole('button', { name: 'Reroll', exact: true }) })).toHaveCount(3)
  })

  test('settings expose the new-meal ratio slider and allergy chip state', async ({ page }) => {
    await seedHousehold(page, { allergies: ['peanuts'], settings: { default_new_meal_ratio: 0.6 } })
    await page.goto('/settings')
    // Kitchen Appliances chips already expose pressed state; allergy chips must too.
    await expect(defaults(page).getByLabel('New meal ratio')).toHaveValue('60')
    await expect(defaults(page).getByText('60% — Mostly new ideas')).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Allergies & Food Preferences' }).getByRole('button', { name: 'peanuts', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
  })
})
