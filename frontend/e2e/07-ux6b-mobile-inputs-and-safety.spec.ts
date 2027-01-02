import {
  addMeal,
  addPerson,
  expect,
  expectNoHorizontalOverflow,
  registerHousehold,
  seedHousehold,
  test,
} from './fixtures'

const generateTraffic = (url: string) => new URL(url).pathname.endsWith('/api/v1/meal-plans/generate')

test.describe('UX6-B mobile inputs, layout containment, and destructive safety', () => {
  test('@mobile three long onboarding recipe URLs keep Add and 44px remove controls inside 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await registerHousehold(page, 'UX6B URLs')
    await page.goto('/onboarding')

    await expect(page.getByRole('heading', { name: /Who's around the dinner table\?/ })).toBeVisible()
    await page.getByRole('button', { name: 'Next: Allergies' }).click()
    await expect(page.getByRole('heading', { name: /Any food allergies we should watch out for\?/ })).toBeVisible()
    await page.getByRole('button', { name: 'No known food allergies' }).click()
    await page.getByRole('button', { name: 'Next: Dinner Tastes' }).click()
    await expect(page.getByRole('heading', { name: "What's your overall meal style?" })).toBeVisible()
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await page.getByRole('button', { name: 'Italian' }).click()
    await page.getByRole('button', { name: 'Next', exact: true }).click()

    await page.getByRole('button', { name: /Already have specific recipes to import/ }).click()
    const input = page.getByRole('textbox', { name: 'Recipe URL' })
    for (const index of [1, 2, 3]) {
      await input.fill(`https://recipes.example.com/an-extremely-long-family-recipe-url-path-${index}/with-many-descriptive-segments-that-would-previously-force-horizontal-clipping`)
      await input.press('Enter')
    }

    const list = page.getByRole('list', { name: 'Added recipe URLs' })
    await expect(list.getByRole('listitem')).toHaveCount(3)
    const addButton = input.locator('xpath=ancestor::form[1]').getByRole('button', { name: 'Add' })
    const addBox = (await addButton.boundingBox())!
    expect(addBox.x).toBeGreaterThanOrEqual(0)
    expect(addBox.x + addBox.width).toBeLessThanOrEqual(375)

    const removeButtons = page.getByRole('button', { name: /^Remove https:\/\// })
    await expect(removeButtons).toHaveCount(3)
    for (const button of await removeButtons.all()) {
      const box = (await button.boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
    await expectNoHorizontalOverflow(page)
  })

  test('@mobile editable text stays 16px, ingredient names get a full row, and destructive actions confirm', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await seedHousehold(page)
    const meal = await addMeal(page, 'Beef Tacos', [
      { display_name: 'extra finely shredded sharp cheddar cheese with a very long ingredient name', quantity: 2, unit: 'cups' },
    ])

    await page.goto('/settings')
    const controls = page.locator('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([readonly]), select, textarea')
    await controls.nth(10).waitFor()
    const fontSizes = await controls.evaluateAll((elements) =>
      elements
        .filter((element) => Boolean(element.getClientRects().length))
        .map((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
    )
    expect(fontSizes.length).toBeGreaterThan(10)
    expect(Math.min(...fontSizes)).toBeGreaterThanOrEqual(16)

    await page.goto(`/meals/${meal.id}`)
    await page.getByRole('button', { name: 'Edit Meal' }).click()
    const nameBox = (await page.getByLabel('Ingredient 1 name').boundingBox())!
    const quantityBox = (await page.getByLabel('Ingredient 1 quantity').boundingBox())!
    const unitBox = (await page.getByLabel('Ingredient 1 unit').boundingBox())!
    expect(nameBox.width).toBeGreaterThan(quantityBox.width + unitBox.width)
    expect(Math.abs(quantityBox.width - unitBox.width)).toBeLessThan(2)
    const removeBox = (await page.getByRole('button', { name: 'Remove ingredient 1' }).boundingBox())!
    expect(removeBox.height).toBeGreaterThanOrEqual(40)

    await addPerson(page, { name: 'Noah', role: 'kid' })
    await page.goto('/settings')
    const people = page.getByRole('region', { name: 'Family & Household Profiles' })
    const noahDelete = people.getByRole('button', { name: 'Delete' }).last()
    await noahDelete.click()
    await expect(people.getByText('Remove Noah?')).toBeVisible()
    await people.getByRole('button', { name: 'Cancel' }).click()
    await expect(people.getByText('Noah')).toBeVisible()
    await noahDelete.click()
    await people.getByRole('button', { name: 'Confirm' }).click()
    await expect(people.getByText('Noah')).toHaveCount(0)

    await page.goto('/')
    let generateRequests = 0
    page.on('request', (request) => {
      if (generateTraffic(request.url()) && request.method() === 'POST') generateRequests += 1
    })
    const firstGenerate = page.waitForResponse((response) => generateTraffic(response.url()) && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Plan My Week' }).click()
    expect((await firstGenerate).ok()).toBe(true)
    expect(generateRequests).toBe(1)
    await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Regenerate Week' }).click()
    await expect(page.getByText(/Replace this week's \d+ planned dinners with a fresh lineup\?/)).toBeVisible()
    await page.waitForTimeout(300)
    expect(generateRequests).toBe(1)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText(/Replace this week's/)).toHaveCount(0)

    await page.getByRole('button', { name: 'Regenerate Week' }).click()
    const secondGenerate = page.waitForResponse((response) => generateTraffic(response.url()) && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Yes, regenerate' }).click()
    expect((await secondGenerate).ok()).toBe(true)
    expect(generateRequests).toBe(2)

    await page.goto('/settings')
    const account = page.getByRole('region', { name: 'Account & Appearance' })
    await account.getByRole('button', { name: 'Sign out' }).click()
    await expect(account.getByText('Sign out of SupperGrid?')).toBeVisible()
    await account.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
    await account.getByRole('button', { name: 'Sign out' }).click()
    await account.getByRole('button', { name: 'Confirm sign out' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })
})
