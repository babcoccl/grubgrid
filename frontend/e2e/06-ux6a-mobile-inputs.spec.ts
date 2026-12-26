import { addMeal, apiCall, expect, seedHousehold, test } from './fixtures'

const defaults = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: 'Household & Planning Defaults' })

test.describe('UX6-A mobile numeric inputs', () => {
  test('@mobile dinner steppers keep clean drafts, preserve exceptions, and validate ZIP', async ({ page }) => {
    await seedHousehold(page)

    await page.goto('/settings')
    const settingsCount = defaults(page).getByRole('textbox', { name: 'Dinners per week (1–7)' })
    await expect(settingsCount).toHaveValue('5')
    for (const name of ['Decrease Dinners per week (1–7)', 'Increase Dinners per week (1–7)']) {
      const box = (await defaults(page).getByRole('button', { name }).boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
    await settingsCount.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Backspace')
    await expect(settingsCount).toHaveValue('')
    await page.keyboard.type('4')
    await expect(settingsCount).toHaveValue('4')

    let householdPatches = 0
    page.on('request', (request) => {
      if (request.url().endsWith('/households/current') && request.method() === 'PATCH') householdPatches += 1
    })
    await defaults(page).getByLabel('ZIP code').fill('x123456')
    await defaults(page).getByRole('button', { name: 'Save defaults' }).click()
    await expect(defaults(page).getByText('Enter a 5-digit US ZIP code (or leave blank).')).toBeVisible()
    await page.waitForTimeout(300)
    expect(householdPatches).toBe(0)

    await defaults(page).getByLabel('ZIP code').fill('04101')
    const saved = page.waitForResponse((r) => r.url().endsWith('/households/current') && r.request().method() === 'PATCH')
    await defaults(page).getByRole('button', { name: 'Save defaults' }).click()
    expect((await saved).ok()).toBe(true)

    await page.goto('/')
    await page.getByRole('button', { name: 'Customize this week' }).click()
    await page.getByRole('button', { name: /^Tuesday/ }).click()
    await page.getByRole('radio', { name: 'Eat Out' }).check()
    await page.getByRole('button', { name: /^Wednesday/ }).click()
    await page.getByRole('radio', { name: 'Leftovers' }).check()
    const plannerCount = page.getByRole('textbox', { name: 'Dinners this week' })
    for (const name of ['Decrease Dinners this week', 'Increase Dinners this week']) {
      const box = (await page.getByRole('button', { name }).boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
    await plannerCount.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Backspace')
    await expect(plannerCount).toHaveValue('')
    await page.keyboard.type('4')
    await expect(plannerCount).toHaveValue('4')
    await expect(page.getByRole('button', { name: 'Tuesday · Eat Out' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Wednesday · Leftovers' })).toBeVisible()

    await page.getByRole('button', { name: 'Increase Dinners this week' }).click()
    await page.getByRole('button', { name: 'Increase Dinners this week' }).click()
    await expect(plannerCount).toHaveValue('6')
    await expect(
      page.getByText('You have 2 nights set to Eat Out or Leftovers — change a day below to plan more dinners.'),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tuesday · Eat Out' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Wednesday · Leftovers' })).toBeVisible()
  })

  test('@mobile malformed minutes and quantities show inline errors without API writes', async ({ page }) => {
    await seedHousehold(page)
    await addMeal(page, 'Beef Tacos', ['ground beef'])
    await apiCall(page, 'POST', '/staples', {
      display_name: 'Milk',
      default_quantity: 1,
      default_unit: 'gallon',
      category: 'dairy',
      staple_group: 'breakfast',
      cadence: 'weekly',
      stock_mode: 'buy_regularly',
      is_active: true,
    })

    await page.goto('/meals')
    await page.getByRole('article').getByRole('button', { name: 'Edit' }).click()
    let mealPatches = 0
    page.on('request', (request) => {
      if (/\/api\/v1\/meals\/[^/]+$/.test(request.url()) && request.method() === 'PATCH') mealPatches += 1
    })
    await page.getByLabel('Prep Minutes').fill('abc')
    await expect(page.getByText('Enter whole minutes (0–1440).')).toBeVisible()
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await page.waitForTimeout(300)
    expect(mealPatches).toBe(0)

    await page.goto('/shopping')
    await page.getByRole('button', { name: 'Build Staples-Only List' }).click()
    await expect(page.getByRole('button', { name: 'Refresh from This Week' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: '+ Add item' }).click()
    await page.getByLabel('Item name').fill('Flour')
    await page.getByLabel('Quantity').fill('abc')
    await expect(page.getByText(/Enter a positive quantity/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add Item', exact: true })).toBeDisabled()
    await page.getByLabel('Quantity').fill('3/4')
    const createItem = page.waitForRequest((r) => r.url().includes('/shopping-lists/') && r.url().endsWith('/items') && r.method() === 'POST')
    await page.getByRole('button', { name: 'Add Item', exact: true }).click()
    expect((await createItem).postDataJSON()).toMatchObject({ quantity: 0.75 })

    await page.goto('/staples')
    await page.getByLabel('Staple name').fill('Eggs')
    await page.getByLabel('Quantity').fill('bad')
    await expect(page.getByText(/Enter a non-negative quantity/)).toBeVisible()
    await expect(page.getByRole('button', { name: /^Add$/ })).toBeDisabled()

    await page.getByRole('button', { name: 'Edit Milk' }).click()
    const milkRow = page.getByText('Milk').locator('xpath=ancestor::li[1]')
    const stapleQuantity = milkRow.getByLabel('Quantity')
    await stapleQuantity.fill('bad')
    await expect(milkRow.getByText(/Enter a non-negative quantity/)).toBeVisible()
    await expect(milkRow.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await stapleQuantity.fill('')
    const staplePatch = page.waitForRequest((r) => /\/api\/v1\/staples\/[^/]+$/.test(new URL(r.url()).pathname) && r.method() === 'PATCH')
    await milkRow.getByRole('button', { name: 'Save changes' }).click()
    expect((await staplePatch).postDataJSON()).toMatchObject({ default_quantity: null })

    await page.goto('/staples?tab=routines')
    await page.getByRole('button', { name: /New Routine/ }).click()
    await page.getByLabel('Title').fill('Breakfast')
    await page.getByLabel('Item 1 name').fill('Oatmeal')
    await page.getByLabel('Item 1 quantity').fill('abc')
    await expect(page.getByText(/Enter a positive quantity/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save routine' })).toBeDisabled()
  })
})
