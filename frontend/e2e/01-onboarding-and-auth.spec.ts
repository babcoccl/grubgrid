import { PASSWORD, addMeal, expect, seedHousehold, test } from './fixtures'

test.describe('Onboarding & auth', () => {
  test('register, complete all 5 onboarding steps, land on This Week ready to plan', async ({ page }) => {
    const id = crypto.randomUUID().slice(0, 8)
    await page.goto('/register')
    await page.locator('#displayName').fill('Onboarding Tester')
    await page.locator('#householdName').fill(`Onboarding Household ${id}`)
    await page.locator('#email').fill(`e2e-${id}@example.com`)
    await page.locator('#password').fill(PASSWORD)
    await page.locator('button[type=submit]').click()

    // Brand-new households land directly in the onboarding wizard.
    await expect(page).toHaveURL(/\/onboarding$/)
    await expect(page.getByRole('heading', { name: `Set up Onboarding Household ${id}` })).toBeVisible()

    // Visiting This Week before finishing still keeps the allergy gate intact.
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Plan My Week' })).toBeDisabled()
    await expect(page.getByRole('region', { name: 'Finish setup' })).toBeVisible()
    await page.goto('/onboarding')

    // Step 1 — stores & ZIP
    await page.getByLabel('ZIP code').fill('04101')
    await page.getByRole('button', { name: /^Aldi/ }).click()
    await page.getByRole('button', { name: 'Next: Allergies' }).click()

    // Step 2 — required allergy gate
    await expect(page.getByRole('heading', { name: 'Any food allergies in your household?' })).toBeVisible()
    await page.getByRole('button', { name: 'No known allergies' }).click()

    // Step 3 — preferences
    await expect(page.getByRole('heading', { name: 'Food preferences & weekly rhythm' })).toBeVisible()
    await page.getByRole('button', { name: 'Save & Continue' }).click()

    // Step 4 — starter staples
    await expect(page.getByRole('heading', { name: 'Quick-pick family staples' })).toBeVisible()
    await page.getByRole('checkbox').first().check()
    await page.getByRole('button', { name: 'Save Staples & Continue' }).click()

    // Step 5 — first meals
    await expect(page.getByRole('heading', { name: 'Add a few favorite dinners' })).toBeVisible()
    await page.getByLabel('Favorite dinners').fill('Beef tacos\nChicken stir fry')
    await page.getByRole('button', { name: 'Add Dinners & Plan My Week' }).click()

    await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/)
    await expect(page.getByRole('heading', { name: 'This Week', level: 1 })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Finish setup' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Plan My Week' })).toBeEnabled()

    // Everything chosen during onboarding persisted.
    await page.goto('/staples')
    await expect(page.getByText(/^1 active of 1$/)).toBeVisible()
    await page.goto('/meals')
    await expect(page.getByRole('article')).toHaveCount(2)
    await page.goto('/settings')
    await expect(page.getByLabel('ZIP code')).toHaveValue('04101')
  })

  test('sign out then sign back in restores the same household', async ({ page }) => {
    const household = await seedHousehold(page)
    await addMeal(page, 'Session Check Tacos', ['ground beef'])
    await page.goto('/meals')
    await expect(page.getByRole('link', { name: 'Session Check Tacos' })).toBeVisible()

    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/login$/)

    // Signed out: protected routes bounce back to the login form.
    await page.goto('/meals')
    await expect(page).toHaveURL(/\/login$/)

    await page.locator('#email').fill(household.email)
    await page.locator('#password').fill(PASSWORD)
    await page.locator('button[type=submit]').click()
    await expect(page.getByRole('heading', { name: 'This Week', level: 1 })).toBeVisible()
    await expect(page.getByText(household.householdName).first()).toBeVisible()
    await page.goto('/meals')
    await expect(page.getByRole('link', { name: 'Session Check Tacos' })).toBeVisible()
  })

  test('wrong password is rejected with a readable error', async ({ page, hygiene }) => {
    hygiene.allow4xx(/POST .*\/auth\/login$/)
    const household = await seedHousehold(page)
    await page.context().clearCookies()
    await page.goto('/login')
    await page.locator('#email').fill(household.email)
    await page.locator('#password').fill('definitely-wrong-password')
    await page.locator('button[type=submit]').click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('a second household sees none of the first household data', async ({ page, browser, hygiene }) => {
    hygiene.allow4xx(/GET .*\/meals\/[0-9a-f-]+(\/feedback)?$/)
    const first = await seedHousehold(page)
    const secret = await addMeal(page, 'Tenant A Secret Lasagna', ['ricotta'])
    await page.goto('/meals')
    await expect(page.getByRole('link', { name: 'Tenant A Secret Lasagna' })).toBeVisible()

    const otherContext = await browser.newContext()
    const other = await otherContext.newPage()
    hygiene.watch(other)
    const second = await seedHousehold(other, { stores: ['Costco'] })
    await addMeal(other, 'Tenant B Ramen', ['noodles'])

    await other.goto('/meals')
    await expect(other.getByRole('link', { name: 'Tenant B Ramen' })).toBeVisible()
    await expect(other.getByText('Tenant A Secret Lasagna')).toHaveCount(0)
    await expect(other.getByText(second.householdName).first()).toBeVisible()
    await expect(other.getByText(first.householdName)).toHaveCount(0)

    // Direct URL to the other tenant's meal must not leak it.
    await other.goto(`/meals/${secret.id}`)
    await expect(other.getByText('Tenant A Secret Lasagna')).toHaveCount(0)

    await other.goto('/settings')
    await expect(other.getByRole('region', { name: 'Grocery Stores' }).getByText('Costco').first()).toBeVisible()
    await expect(other.getByRole('region', { name: 'Grocery Stores' }).getByRole('list').first().getByText('Hannaford')).toHaveCount(0)

    // And the first household is still intact and unpolluted.
    await page.reload()
    await expect(page.getByRole('link', { name: 'Tenant A Secret Lasagna' })).toBeVisible()
    await expect(page.getByText('Tenant B Ramen')).toHaveCount(0)
    await otherContext.close()
  })
})
