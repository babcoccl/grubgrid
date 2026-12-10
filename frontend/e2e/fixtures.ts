import { test as base, expect, type APIResponse, type Page } from '@playwright/test'

export const API_URL = 'http://127.0.0.1:8000'
export const PASSWORD = 'e2e-Passw0rd!'

export interface Hygiene {
  /** Permit a 4xx whose "<METHOD> <url>" matches, for negative-path tests. */
  allow4xx: (pattern: RegExp) => void
  /** Attach the same listeners to another page (e.g. a second browser context). */
  watch: (page: Page) => void
}

// The SPA probes the session on every cold load; signed-out visitors get a 401 by design.
const ALWAYS_ALLOWED_4XX = [/GET .*\/api\/v1\/auth\/me$/]

export const test = base.extend<{ hygiene: Hygiene }>({
  hygiene: [
    async ({ page }, use, testInfo) => {
      const violations: string[] = []
      const allowed = [...ALWAYS_ALLOWED_4XX]
      const watch = (target: Page) => {
        target.on('pageerror', (error) => violations.push(`pageerror: ${error.message}`))
        target.on('console', (message) => {
          if (message.type() !== 'error') return
          // Chromium logs every failed HTTP request; statuses are judged by the response listener.
          if (message.text().startsWith('Failed to load resource')) return
          violations.push(`console.error: ${message.text()}`)
        })
        target.on('response', (response) => {
          const status = response.status()
          if (status < 400) return
          const line = `${response.request().method()} ${response.url()}`
          if (status < 500 && allowed.some((pattern) => pattern.test(line))) return
          violations.push(`HTTP ${status}: ${line}`)
        })
      }
      watch(page)
      await use({ allow4xx: (pattern) => allowed.push(pattern), watch })
      if (violations.length) {
        await testInfo.attach('hygiene-violations', { body: violations.join('\n'), contentType: 'text/plain' })
      }
      expect(violations, 'uncaught page errors / console errors / unexpected 4xx-5xx').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

export interface Household {
  email: string
  householdName: string
}

async function ok(response: APIResponse) {
  expect(response.ok(), `${response.url()} -> ${response.status()} ${await response.text()}`).toBe(true)
  return response
}

/** Calls the API with the page's session cookie; fails loudly on any non-2xx. */
export async function apiCall<T = unknown>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await ok(await page.request.fetch(`${API_URL}/api/v1${path}`, { method, data }))
  return (response.status() === 204 ? undefined : await response.json()) as T
}

/** Registers a brand-new isolated household through the API and signs the page's context in. */
export async function registerHousehold(page: Page, label = 'QA'): Promise<Household> {
  const id = crypto.randomUUID().slice(0, 8)
  const household = { email: `e2e-${id}@example.com`, householdName: `${label} Household ${id}` }
  await apiCall(page, 'POST', '/auth/register', {
    email: household.email,
    password: PASSWORD,
    display_name: `${label} Tester`,
    household_name: household.householdName,
  })
  return household
}

/** No horizontal page overflow: content never wider than the viewport. */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(clientWidth)
}

export interface Store {
  id: string
  name: string
  chain_slug: string
  is_primary_curbside: boolean
}

export interface SeedOptions {
  stores?: string[]
  /** Household-level (hard-blocking) allergies; confirming them unlocks planning. */
  allergies?: string[]
  settings?: Record<string, unknown>
}

/** Registers a household and finishes the onboarding gates (ZIP, stores, allergy confirmation) via API. */
export async function seedHousehold(page: Page, options: SeedOptions = {}) {
  const household = await registerHousehold(page)
  const wanted = options.stores ?? ['Hannaford', 'Aldi', "Shaw's"]
  const presets = await apiCall<Array<Record<string, unknown>>>(page, 'GET', '/households/store-presets')
  await apiCall(page, 'POST', '/households/stores/bulk', {
    stores: presets
      .filter((preset) => wanted.includes(preset.name as string))
      .map(({ name, chain_slug, is_primary_curbside, supports_flyers, search_url_template }) => ({
        name,
        chain_slug,
        is_primary_curbside,
        supports_flyers,
        search_url_template,
      })),
  })
  const stores = await apiCall<Store[]>(page, 'GET', '/households/stores')
  await apiCall(page, 'PATCH', '/households/current', {
    zip_code: '04101',
    allergies: options.allergies ?? [],
    confirm_allergies: true,
    ...options.settings,
  })
  const store = (name: string) => {
    const found = stores.find((item) => item.name === name)
    if (!found) throw new Error(`store ${name} was not seeded`)
    return found
  }
  return { ...household, stores, store }
}

export interface Ingredient {
  display_name: string
  quantity?: number
  unit?: string
  category?: string
  for_kid_variation?: boolean
}

/** Creates a fully specified meal (no AI enrichment) so safety/shopping results are deterministic. */
export async function addMeal(
  page: Page,
  title: string,
  ingredients: Array<string | Ingredient>,
  extra: Record<string, unknown> = {},
) {
  return apiCall<{ id: string; title: string }>(page, 'POST', '/meals', {
    title,
    raw_input: title,
    source_type: 'text_casual',
    auto_enrich: false,
    prep_minutes: 10,
    cook_minutes: 20,
    ingredients: ingredients.map((item) => (typeof item === 'string' ? { display_name: item } : item)),
    ...extra,
  })
}

export async function addPerson(page: Page, person: Record<string, unknown>) {
  return apiCall<{ id: string; name: string }>(page, 'POST', '/households/people', person)
}
