import { expect, expectNoHorizontalOverflow, seedHousehold, test } from './fixtures'

test('@mobile UX6-E settings jump/unsaved guard and onboarding ZIP recovery', async ({ page }) => {
  await seedHousehold(page)

  await page.goto('/settings')
  const sections = page.getByRole('navigation', { name: 'Settings sections' })
  await expect(sections).toBeVisible()
  await expect(sections.getByRole('link')).toHaveCount(6)
  await expectNoHorizontalOverflow(page)

  await page.getByLabel('ZIP code').fill('04102')
  await expect(page.getByText('Unsaved changes in Defaults')).toBeVisible()
  await sections.getByRole('link', { name: 'Family & Allergies' }).click()
  await expect(page.getByRole('region', { name: 'Family & Household Profiles' })).toBeInViewport()

  await page.getByRole('navigation', { name: 'Main mobile' }).getByRole('link', { name: 'Meals' }).click()
  await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toBeVisible()
  await page.getByRole('button', { name: 'Stay on Settings' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByLabel('ZIP code')).toHaveValue('04102')

  await page.getByRole('button', { name: 'Save defaults' }).click()
  await expect(page.getByText('Unsaved changes in Defaults')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Main mobile' }).getByRole('link', { name: 'Meals' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Meals', level: 1 })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto('/onboarding')
  await expect(page.getByRole('heading', { name: /Who's cooking dinner?/ })).toBeVisible()
  await page.getByRole('button', { name: 'Next: Allergies' }).click()
  await expect(page.getByRole('heading', { name: /Allergies and Likes/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save & Confirm Allergies' })).toBeInViewport()
  await page.getByRole('button', { name: 'No known allergies' }).click()
  await expect(page.getByRole('heading', { name: /Favorite meals/ })).toBeVisible()
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await expect(page.getByRole('heading', { name: /Pantry & weekly staples/ })).toBeVisible()
  await page.getByRole('button', { name: 'Skip for now' }).click()

  await expect(page.getByRole('heading', { name: /Where do you shop?/ })).toBeVisible()
  await page.getByLabel('ZIP code').fill('04101')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { name: /Pantry & weekly staples/ })).toBeVisible()
  await page.getByRole('button', { name: 'Save Staples & Continue' }).click()
  await expect(page.getByRole('heading', { name: /Where do you shop?/ })).toBeVisible()
  await expect(page.getByLabel('ZIP code')).toHaveValue('04101')
  await expectNoHorizontalOverflow(page)
})
