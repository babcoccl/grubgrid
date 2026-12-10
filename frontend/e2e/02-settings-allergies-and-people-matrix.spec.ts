import type { Page } from '@playwright/test'

import { addMeal, addPerson, expect, seedHousehold, test } from './fixtures'

const SAFETY_PILLS = /allergen$|^Allergen conflict$|^Verify label$|: verify /

async function planWeek(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan My Week' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
}

const dinners = (page: Page) => page.getByRole('region', { name: "This Week's Dinners" })
const mealCard = (page: Page, title: string) =>
  page.getByRole('article').filter({ has: page.getByRole('link', { name: title, exact: true }) })

test.describe('Settings matrix — allergies & people', () => {
  test('regime 1: no allergies configured shows zero safety badges anywhere', async ({ page }) => {
    await seedHousehold(page)
    const cheddar = await addMeal(page, 'Cheddar Quesadillas', ['cheddar cheese', 'flour tortillas'])
    await addMeal(page, 'Peanut Noodles', ['peanut butter', 'soy sauce', 'rice noodles'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])

    await page.goto('/settings')
    await expect(page.getByRole('region', { name: 'Allergies & Food Preferences' })).toContainText('Confirmed: No allergies')

    await page.goto('/meals')
    await expect(page.getByRole('article')).toHaveCount(3)
    await expect(page.getByRole('main').getByRole('button', { name: SAFETY_PILLS })).toHaveCount(0)

    await page.goto(`/meals/${cheddar.id}`)
    await expect(page.getByRole('heading', { name: 'Cheddar Quesadillas', level: 1 })).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: SAFETY_PILLS })).toHaveCount(0)

    await planWeek(page)
    await expect(dinners(page).getByRole('link', { name: 'Cheddar Quesadillas' })).toBeVisible()
    await expect(dinners(page).getByRole('button', { name: SAFETY_PILLS })).toHaveCount(0)
  })

  test('regime 2: non-blocking per-person allergy keeps the meal and names the person in a red alert', async ({ page }) => {
    await seedHousehold(page)
    const cheddar = await addMeal(page, 'Cheddar Quesadillas', ['cheddar cheese', 'corn masa'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])

    // Add Emma through the Settings UI with hard-block left OFF (the default).
    await page.goto('/settings')
    const people = page.getByRole('region', { name: 'Family & Household Profiles' })
    await people.getByLabel('Name').fill('Emma')
    await people.getByLabel('Role').selectOption({ label: 'Kid' })
    await people.getByRole('button', { name: 'Person allergy milk' }).click()
    await expect(people.getByRole('checkbox', { name: /Hard-block meals from weekly plans/ })).not.toBeChecked()
    await people.getByRole('button', { name: 'Add Person' }).click()
    await expect(people.getByText('Flags meals')).toBeVisible()
    await page.reload()
    await expect(people.getByText('Emma', { exact: true })).toBeVisible()

    const pill = { name: 'Emma: milk allergen' }
    await page.goto('/meals')
    await expect(mealCard(page, 'Cheddar Quesadillas').getByRole('button', pill)).toBeVisible()
    await expect(mealCard(page, 'Beef Tacos').getByRole('button', { name: SAFETY_PILLS })).toHaveCount(0)
    // Non-blocking: no household-level conflict badge and the meal stays Active.
    await expect(page.getByRole('main').getByRole('button', { name: 'Allergen conflict' })).toHaveCount(0)

    await page.goto(`/meals/${cheddar.id}`)
    const detailPill = page.getByRole('main').getByRole('button', pill)
    await expect(detailPill).toBeVisible()
    // Bold red, and expanding it explains which ingredient triggered it.
    await expect(detailPill).toHaveClass(/bg-red-600/)
    await expect(detailPill).toHaveCSS('font-weight', '700')
    await detailPill.click()
    await expect(page.getByRole('main').getByText(/cheddar cheese.*milk/)).toBeVisible()

    await planWeek(page)
    const night = dinners(page).getByRole('article').filter({ has: page.getByRole('link', { name: 'Cheddar Quesadillas' }) })
    await expect(night).toHaveCount(1)
    await expect(night.getByRole('button', pill)).toBeVisible()
    await expect(dinners(page).getByRole('button', { name: 'Allergen conflict' })).toHaveCount(0)
  })

  test('regime 3a: household-level peanut allergy flags the meal and excludes it from plans', async ({ page }) => {
    await seedHousehold(page)
    const peanut = await addMeal(page, 'Peanut Noodles', ['peanut butter', 'rice'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await addMeal(page, 'Sheet Pan Chicken', ['chicken thighs', 'broccoli'])

    await page.goto('/settings')
    const allergies = page.getByRole('region', { name: 'Allergies & Food Preferences' })
    await allergies.getByRole('button', { name: 'peanuts', exact: true }).click()
    const saved = page.waitForResponse((r) => r.url().endsWith('/households/current') && r.request().method() === 'PATCH')
    await allergies.getByRole('button', { name: 'Save & Confirm Allergies' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(allergies).toContainText('Allergies confirmed')
    await page.reload()
    await expect(allergies.getByRole('button', { name: 'peanuts', exact: true })).toHaveClass(/border-emerald-600/)

    await page.goto('/meals')
    await page.getByRole('tab', { name: 'All' }).click()
    await expect(mealCard(page, 'Peanut Noodles').getByRole('button', { name: 'Allergen conflict' })).toBeVisible()
    await expect(mealCard(page, 'Beef Tacos').getByRole('button', { name: SAFETY_PILLS })).toHaveCount(0)

    await page.goto(`/meals/${peanut.id}`)
    const badge = page.getByRole('main').getByRole('button', { name: 'Allergen conflict' })
    await expect(badge).toBeVisible()
    await badge.click()
    await expect(page.getByRole('main').getByText(/peanut butter/).last()).toBeVisible()

    await planWeek(page)
    await expect(dinners(page).getByRole('link', { name: 'Beef Tacos' })).toBeVisible()
    await expect(dinners(page).getByRole('link', { name: 'Peanut Noodles' })).toHaveCount(0)
  })

  test.fixme('QA-1 Finding #1: hard-blocked allergen meal is still offered by "Pick a saved meal…"', async ({ page }) => {
    await seedHousehold(page, { allergies: ['peanuts'] })
    await addMeal(page, 'Peanut Noodles', ['peanut butter', 'rice'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await planWeek(page)
    await page.getByRole('button', { name: 'More reroll options for Monday' }).click()
    await page.getByRole('menuitem', { name: 'Pick a saved meal…' }).click()
    const picker = page.getByRole('combobox', { name: 'Pick a saved meal for Monday' })
    await expect(picker.getByRole('option', { name: 'Beef Tacos' })).toHaveCount(1)
    await expect(picker.getByRole('option', { name: 'Peanut Noodles' })).toHaveCount(0)
  })

  test('regime 3b: per-person hard-block opt-in excludes the meal from plans', async ({ page }) => {
    await seedHousehold(page)
    await addMeal(page, 'Peanut Noodles', ['peanut butter', 'rice'])
    await addMeal(page, 'Beef Tacos', ['ground beef', 'taco shells'])
    await addMeal(page, 'Sheet Pan Chicken', ['chicken thighs', 'broccoli'])

    await page.goto('/settings')
    const people = page.getByRole('region', { name: 'Family & Household Profiles' })
    await people.getByLabel('Name').fill('Noah')
    await people.getByRole('button', { name: 'Person allergy peanuts' }).click()
    await people.getByRole('checkbox', { name: /Hard-block meals from weekly plans/ }).check()
    await people.getByRole('button', { name: 'Add Person' }).click()
    await expect(people.getByText('Noah', { exact: true })).toBeVisible()
    await expect(people.getByText('Flags meals')).toHaveCount(0)

    await page.goto('/meals')
    await page.getByRole('tab', { name: 'All' }).click()
    await expect(mealCard(page, 'Peanut Noodles').getByRole('button', { name: 'Noah: peanuts allergen' })).toBeVisible()

    await planWeek(page)
    await expect(dinners(page).getByRole('link', { name: 'Beef Tacos' })).toBeVisible()
    await expect(dinners(page).getByRole('link', { name: 'Peanut Noodles' })).toHaveCount(0)
  })

  test('regime 4: hidden-source soy sauce alerts wheat; gluten-free soy sauce does not', async ({ page }) => {
    await seedHousehold(page)
    await addPerson(page, { name: 'Liam', role: 'kid', allergies: ['wheat'], block_household_plan: false })
    const regular = await addMeal(page, 'Classic Stir Fry', ['broccoli', 'soy sauce', 'rice'])
    const glutenFree = await addMeal(page, 'Celiac Stir Fry', ['broccoli', 'gluten-free soy sauce', 'rice'])

    await page.goto('/meals')
    await expect(mealCard(page, 'Classic Stir Fry').getByRole('button', { name: 'Liam: wheat allergen' })).toBeVisible()
    await expect(mealCard(page, 'Celiac Stir Fry').getByRole('button', { name: /wheat allergen/ })).toHaveCount(0)

    await page.goto(`/meals/${regular.id}`)
    const pill = page.getByRole('main').getByRole('button', { name: 'Liam: wheat allergen' })
    await pill.click()
    await expect(page.getByRole('main').getByText('traditional soy sauce is brewed with wheat')).toBeVisible()

    await page.goto(`/meals/${glutenFree.id}`)
    await expect(page.getByRole('heading', { name: 'Celiac Stir Fry', level: 1 })).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: /wheat allergen/ })).toHaveCount(0)

    await planWeek(page)
    await expect(
      dinners(page).getByRole('article').filter({ has: page.getByRole('link', { name: 'Classic Stir Fry' }) }).getByRole('button', { name: 'Liam: wheat allergen' }),
    ).toBeVisible()
    await expect(
      dinners(page).getByRole('article').filter({ has: page.getByRole('link', { name: 'Celiac Stir Fry' }) }).getByRole('button', { name: /wheat allergen/ }),
    ).toHaveCount(0)
  })
})
