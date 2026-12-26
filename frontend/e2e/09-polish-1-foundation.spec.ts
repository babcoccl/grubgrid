import { addMeal, expect, seedHousehold, test } from './fixtures'

test('@mobile POLISH-1 fonts are self-hosted and motion collapses under reduced motion', async ({ page }) => {
  const externalFonts: string[] = []
  page.on('request', (request) => {
    const isFont = request.resourceType() === 'font' || /fonts\.(googleapis|gstatic)\.com/.test(request.url())
    if (isFont && new URL(request.url()).hostname !== '127.0.0.1') externalFonts.push(request.url())
  })
  await page.setViewportSize({ width: 375, height: 667 })
  await seedHousehold(page)
  await addMeal(page, 'Cheddar Quesadillas With A Deliberately Long Family Recipe Title', ['cheddar cheese'])
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan My Week' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate Week' })).toBeVisible({ timeout: 30_000 })
  await page.goto('/insights')
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveCSS('font-family', /^"DM Sans Variable"/)
  await expect(page.locator('body')).toHaveCSS('font-family', /^"DM Sans Variable"/)
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => [...document.fonts].filter((font) => font.status === 'loaded').length)).toBe(1)
  expect(externalFonts).toEqual([])

  // The shell clips horizontal overflow, so check each card instead of the document width.
  await expect(page.getByText('Cheddar Quesadillas With A Deliberately Long Family Recipe Title')).toBeVisible()
  const rightEdges = await page.locator('.card').evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().right))
  expect(Math.max(...rightEdges)).toBeLessThanOrEqual(375)

  const motion = () =>
    page.evaluate(() => {
      const host = document.createElement('div')
      host.innerHTML = '<div class="skeleton-shimmer"></div><button class="btn"></button><p class="sg-reveal-up"></p><i class="sg-icon-pop"></i>'
      document.body.append(host)
      const [skeleton, button, reveal, pop] = [...host.children] as [Element, Element, Element, Element]
      const result = {
        shimmer: getComputedStyle(skeleton, '::after').display,
        press: getComputedStyle(button).transitionDuration,
        reveal: getComputedStyle(reveal).animationDuration,
        pop: getComputedStyle(pop).animationDuration,
      }
      host.remove()
      return result
    })
  expect(await motion()).toEqual({ shimmer: 'block', press: '0.15s', reveal: '0.26s', pop: '0.26s' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await motion()).toEqual({ shimmer: 'none', press: '0s', reveal: '0s', pop: '0s' })
})
