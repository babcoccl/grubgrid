import { PASSWORD, addMeal, expect, expectNoHorizontalOverflow, registerHousehold, seedHousehold, test } from './fixtures'

test.describe('Onboarding & auth', () => {
  test('register, complete all 5 onboarding steps, launch sample week and shopping list', async ({ page }) => {
    const id = crypto.randomUUID().slice(0, 8)
    await page.route('https://logos.example.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#123e7c"/><text x="16" y="21" text-anchor="middle" font-size="14" fill="white">A</text></svg>',
      })
    })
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

    // Step 1 — household: signed-in user is Adult #1, add a kid, choose an appliance, keep Mon-Fri.
    await expect(page.getByPlaceholder('Your name')).toHaveValue('Onboarding Tester')
    await expect(page.getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: 'Fri' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: 'Sat' })).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: /Add family member/ }).click()
    await page.getByPlaceholder('Family member 2').fill('Emma')
    await expect(page.getByRole('button', { name: /Add extra appliances/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Air Fryer', exact: true }).click()
    await page.getByRole('button', { name: 'Next: Allergies' }).click()

    // Step 2 — required allergy gate fast path: explicit toggle, then the shared footer Next button.
    await expect(page.getByRole('heading', { name: 'Any food allergies we should watch out for?' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Next: Dinner Tastes' })).toBeDisabled()
    await page.getByRole('button', { name: 'No known food allergies' }).click()
    await expect(page.getByRole('button', { name: 'No known food allergies' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('heading', { name: 'Any food allergies we should watch out for?' })).toBeVisible()
    await page.getByRole('button', { name: 'Next: Dinner Tastes' }).click()

    // Step 3 — weeknight vibe, cuisine, then the optional blog, URL, and manual favorites.
    await expect(page.getByRole('heading', { name: /What does your family enjoy for dinner\?/ })).toBeVisible()
    await expect(page.getByRole('radio', { name: /Balanced Everyday/ })).toBeChecked()
    await expect(page.getByRole('button', { name: /Kid-Friendly Forks/ })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /Quick weeknights/ }).click()
    await page.getByRole('button', { name: /High-Protein/ }).click()
    await expect(page.getByRole('button', { name: /surprise me/i })).toHaveCount(0)
    await page.getByRole('button', { name: 'Save & Continue' }).click()
    await expect(page.getByText(/Pick at least 1–2 cuisines you enjoy/)).toBeInViewport()
    await page.getByRole('button', { name: 'Mexican / Tex-Mex' }).click()
    // Unified blog picker: theme chips plus the first smart-matched row are visible immediately.
    await expect(page.getByRole('group', { name: 'Filter food blogs by theme' })).toBeVisible()
    const blogs = page.getByRole('group', { name: 'Food blogs', exact: true })
    const blogCards = blogs.locator('button[aria-pressed]')
    await expect(blogCards).toHaveCount(2)
    await page.getByRole('button', { name: 'Show more (23 more)' }).click()
    await expect(blogCards).toHaveCount(25)
    await blogs.getByRole('button', { name: /Budget Bytes/ }).click()
    await expect(blogs.getByRole('button', { name: /Budget Bytes/ })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /Already have specific recipes to import/ }).click()
    await page.getByLabel('Manual favorite meals').fill('Beef tacos\nChicken stir fry')
    // Growing Recipe URLs list: add a valid URL, reject an invalid one.
    await page.getByRole('textbox', { name: 'Recipe URL' }).fill('https://www.budgetbytes.com/chicken-stir-fry')
    await page.getByRole('textbox', { name: 'Recipe URL' }).press('Enter')
    await expect(page.getByRole('list', { name: 'Added recipe URLs' })).toContainText('budgetbytes.com')
    await page.getByRole('textbox', { name: 'Recipe URL' }).fill('not-a-url')
    await page.getByRole('textbox', { name: 'Recipe URL' }).press('Enter')
    await expect(page.getByText(/Enter a full recipe URL/)).toBeVisible()
    await page.getByRole('textbox', { name: 'Recipe URL' }).clear()
    await page.getByRole('button', { name: 'Save & Continue' }).click()

    // Step 4 — staples: standard pantry basics plus one weekly staple.
    await expect(page.getByRole('heading', { name: /What basics do you already keep on hand\?/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Standard Pantry Basics/ })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /Fine-tune individual items/ }).click()
    await expect(page.getByRole('tablist', { name: 'Staple types' })).toBeVisible()
    await expect(page.getByRole('tabpanel')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Olive oil', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Olive oil', exact: true })).toHaveAttribute('aria-pressed', 'true')
    // The offline enrichment fixture uses chicken; marking it on hand proves pantry auto-checking end to end.
    await page.getByLabel('Add custom staple').fill('Chicken')
    await page.getByRole('button', { name: /^Add$/ }).click()
    await page.getByRole('tab', { name: 'Buy regularly' }).click()
    await page.getByRole('button', { name: 'Milk', exact: true }).click()
    await page.getByRole('button', { name: 'Save Staples & Continue' }).click()

    // Step 5 — ZIP store discovery, real logo/capability store card, then animated launch.
    await expect(page.getByRole('heading', { name: /Where do you like to grocery shop\?/ })).toBeVisible()
    await page.getByLabel('ZIP code').fill('04101')
    await page.getByRole('button', { name: 'Find local stores' }).click()
    const aldi = page.getByRole('button', { name: /^Aldi/ })
    await expect(aldi).toBeVisible()
    await expect(aldi.locator('img[data-store-emblem="aldi"]')).toBeVisible()
    await expect(aldi).toContainText('Digital Cart')
    await aldi.click()
    await page.getByRole('button', { name: 'Build My First Week' }).click()

    // The launch pipeline lands on This Week with a populated sample week.
    await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/, { timeout: 60_000 })
    await expect(page.getByRole('heading', { name: 'This Week', level: 1 })).toBeVisible()
    const dinners = page.getByRole('region', { name: "This Week's Dinners" })
    await expect(dinners.getByRole('article').filter({ has: page.getByRole('button', { name: 'Reroll', exact: true }) }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('region', { name: 'Finish setup' })).toHaveCount(0)

    // The shopping list was generated and pantry-on-hand ingredients are auto-checked/marked.
    await page.goto('/shopping')
    await expect(page.getByTestId(/^item-/).first()).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: /Already at home/ }).click()
    await expect(page.getByTestId('dismissed-chicken')).toContainText('In pantry')

    // Both staple modes persisted.
    await page.goto('/staples')
    await expect(page.getByText('Milk').first()).toBeVisible()
    await page.getByRole('tab', { name: 'Always in Pantry' }).click()
    await expect(page.getByText('Olive oil').first()).toBeVisible()

    // The two manual favorites plus the added recipe URL persisted; offline enrichment normalizes their titles to the shared stub title.
    await page.goto('/meals')
    await expect(page.getByRole('article')).toHaveCount(3)

    // ZIP, cuisine, people, and the generated profile are visible in Settings.
    await page.goto('/settings')
    await expect(page.getByLabel('ZIP code')).toHaveValue('04101')
    await expect(page.getByRole('region', { name: 'Preferred Cuisines' }).getByRole('button', { name: 'Mexican / Tex-Mex' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('region', { name: 'Favorite Food Blogs' }).getByRole('button', { name: 'Remove budgetbytes.com' })).toBeVisible()
    const people = page.getByRole('region', { name: 'Family & Household Profiles' })
    await expect(people.getByText('Onboarding Tester')).toBeVisible()
    await expect(people.getByText('Emma')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Household Profile' }).getByText('Cooking persona')).toBeVisible()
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

for (const { tag, width, height } of [
  { tag: '@mobile ', width: 375, height: 667 },
  { tag: '@mobile ', width: 390, height: 844 },
  { tag: '', width: 1440, height: 900 },
]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${tag}ONBOARD-6 every step fits at ${width}px in ${colorScheme} with its details open`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme })
      await registerHousehold(page, 'Fits')
      await page.goto('/onboarding')

      await expect(page.getByRole('button', { name: /Add extra appliances/ })).toHaveCount(0)
      await page.getByRole('button', { name: 'Air Fryer', exact: true }).click()
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: 'Next: Allergies' }).click()

      await page.getByRole('button', { name: /Yes — let's set allergies/ }).click()
      await expect(page.getByLabel(/Kitchen-wide dietary note/)).toHaveCount(0)
      await page.getByRole('button', { name: / allergy peanuts$/ }).click()
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: 'Next: Dinner Tastes' }).click()

      await page.getByRole('button', { name: 'Italian' }).click()
      const onboardingBlogs = page.getByRole('group', { name: 'Food blogs', exact: true })
      const onboardingBlogCards = onboardingBlogs.locator('button[aria-pressed]')
      await expect(onboardingBlogCards).toHaveCount(2)
      await page.getByRole('button', { name: 'Show more (23 more)' }).click()
      await expect(onboardingBlogCards).toHaveCount(25)
      await expect(page.getByRole('button', { name: 'Show less' })).toBeVisible()
      await expect(page.getByLabel('Add food blog domain')).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: /Already have specific recipes to import/ }).click()
      await expect(page.getByLabel('Manual favorite meals')).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: 'Save & Continue' }).click()

      await page.getByRole('button', { name: /Fine-tune individual items/ }).click()
      await expect(page.getByRole('tablist', { name: 'Staple types' })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: 'Save Staples & Continue' }).click()

      await expect(page.getByRole('heading', { name: 'Where do you like to grocery shop?' })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      await page.goto('/settings')
      const blogs = page.getByRole('region', { name: 'Favorite Food Blogs' })
      await expect(blogs.getByRole('group', { name: 'Food blogs', exact: true }).getByRole('button')).toHaveCount(6)
      await blogs.getByRole('button', { name: 'All (25)' }).click()
      await expect(blogs.getByRole('group', { name: 'Food blogs', exact: true }).getByRole('button')).toHaveCount(25)
      await expectNoHorizontalOverflow(page)
    })
  }
}
