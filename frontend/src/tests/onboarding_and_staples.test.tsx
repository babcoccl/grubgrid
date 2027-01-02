import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type HandlerResult = { status: number; body?: unknown }
type Handler = (body: unknown, url: URL) => HandlerResult | Promise<HandlerResult>

const baseSession = (
  confirmed: string | null = null,
  overrides: Partial<Schemas['HouseholdOut']> = {},
): Schemas['AuthSessionResponse'] => ({
  user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
  role: 'owner',
  allow_third_party_store_logos: true,
  household: {
    id: 'h1',
    appliances: ['oven', 'stovetop', 'sheet_pan', 'microwave'],
    name: 'The Smiths',
    zip_code: null,
    timezone: 'America/New_York',
    default_dinners_per_week: 5,
    default_new_meal_ratio: 0.35,
    allergies_confirmed_at: confirmed,
    allergies: [],
    dislikes: [],
    dietary_notes: null,
    preferred_cuisines: [],
    preferred_recipe_sites: [],
    enable_kid_forks: true,
    health_focus: 'balanced',
    nutrition_goals: [],
    complete_meals_with_sides: true,
      show_breakfast_lunch_on_week: true,
    ...overrides,
  },
  members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
})

const presets: Schemas['StorePresetOut'][] = [
  {
    chain_slug: 'hannaford',
    cart_integration_type: 'none',
    cart_integration_enabled: false,
    cart_integration_label: 'Manual List + Saved Product Links (Hannaford To Go API not open)',
    digital_cart_server_configured: false,
    name: 'Hannaford',
    is_primary_curbside: true,
    supports_flyers: true,
    search_url_template: 'https://www.hannaford.com/search?keyword={query}',
    note: null,
  },
  {
    chain_slug: 'aldi',
    cart_integration_type: 'instacart_idp',
    cart_integration_enabled: true,
    cart_integration_label: 'Digital Cart via Instacart (Curbside & Delivery)',
    digital_cart_server_configured: true,
    name: 'Aldi',
    is_primary_curbside: false,
    supports_flyers: true,
    search_url_template: 'https://www.aldi.us/results?q={query}',
    note: null,
  },
]

const starterPack: Schemas['StaplePresetOut'][] = [
  {
    display_name: 'Olive oil',
    default_quantity: 1,
    default_unit: 'bottle',
    category: 'pantry',
    staple_group: 'oils_vinegars',
    cadence: 'as_needed',
    stock_mode: 'always_on_hand',
  },
  {
    display_name: 'Salt',
    default_quantity: 1,
    default_unit: 'box',
    category: 'pantry',
    staple_group: 'spices',
    cadence: 'as_needed',
    stock_mode: 'always_on_hand',
  },
  {
    display_name: 'Cheese sticks',
    default_quantity: 1,
    default_unit: 'pack',
    category: 'dairy',
    staple_group: 'school_lunch',
    cadence: 'weekly',
    stock_mode: 'buy_regularly',
  },
  {
    display_name: 'Milk',
    default_quantity: 1,
    default_unit: 'gallon',
    category: 'dairy',
    staple_group: 'breakfast',
    cadence: 'weekly',
    stock_mode: 'buy_regularly',
  },
]

const storeOut = (id: string, slug: string, name: string): Schemas['StoreOut'] => ({
  id,
  name,
  chain_slug: slug,
  cart_integration_type: 'none',
  cart_integration_enabled: false,
  cart_integration_label: 'In-Store Check-Off (No Digital Cart API)',
  digital_cart_server_configured: false,
  external_retailer_key: null,
  is_primary_curbside: false,
  supports_flyers: true,
  search_url_template: null,
  sort_order: 0,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
})

function stapleOut(overrides: Partial<Schemas['StapleOut']>): Schemas['StapleOut'] {
  return {
    id: 'st1',
    canonical_name: 'milk',
    display_name: 'Milk',
    default_quantity: 1,
    default_unit: 'gallon',
    category: 'dairy',
    staple_group: 'breakfast',
    cadence: 'weekly',
    stock_mode: 'buy_regularly',
    default_store_id: null,
    is_active: true,
    preferred_product_url: null,
    notes: null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    ...overrides,
  }
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}${url.search}`)
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body })
    const result = await handler(body, url)
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return calls
}

function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <App />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

const commonRoutes = (session: Schemas['AuthSessionResponse']) => ({
  'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
  'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
  'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
  'GET /api/v1/households/recipe-sites': () => ({ status: 200, body: recipeSiteCatalog }),
})

const recipeSite = (
  domain: string,
  name: string,
  category: Schemas['RecipeSitePresetOut']['category'],
  category_label: string,
  vibe_tags: string[],
  cuisine_tags: string[],
): Schemas['RecipeSitePresetOut'] => ({ domain, name, category, category_label, description: `${name} makes great dinners.`, vibe_tags, cuisine_tags })

const recipeSiteCatalog = [
  recipeSite('recipetineats.com', 'RecipeTin Eats', 'quick_easy', 'Quick & Easy', ['balanced', 'quick_weeknights'], ['italian']),
  recipeSite('damndelicious.net', 'Damn Delicious', 'quick_easy', 'Quick & Easy', ['balanced', 'quick_weeknights'], ['italian']),
  recipeSite('budgetbytes.com', 'Budget Bytes', 'kid_friendly', 'Kid-Friendly & Budget', ['balanced', 'kid_friendly'], ['italian']),
  recipeSite('onceuponachef.com', 'Once Upon a Chef', 'comfort_classics', 'Comfort & Chef-Tested', ['balanced'], ['italian']),
  recipeSite('smittenkitchen.com', 'Smitten Kitchen', 'comfort_classics', 'Comfort & Chef-Tested', ['balanced'], ['italian']),
  recipeSite('thewoksoflife.com', 'The Woks of Life', 'asian', 'Asian & Pacific', ['balanced'], ['asian']),
  recipeSite('skinnytaste.com', 'Skinnytaste', 'healthy', 'Healthy & Whole-Food', ['healthy'], []),
  recipeSite('mexicoinmykitchen.com', 'Mexico in My Kitchen', 'global', 'Mediterranean, Latin & Indian', [], ['mexican']),
]


const applianceCatalog: Schemas['AppliancePresetOut'][] = [
  { slug: 'oven', label: 'Oven', category: 'essential' },
  { slug: 'stovetop', label: 'Stovetop / Range', category: 'essential' },
  { slug: 'sheet_pan', label: 'Sheet Pan', category: 'essential' },
  { slug: 'microwave', label: 'Microwave', category: 'essential' },
  { slug: 'air_fryer', label: 'Air Fryer', category: 'countertop' },
]

const cuisineCatalog: Schemas['CuisinePresetOut'][] = [
  { slug: 'mexican', label: 'Mexican / Tex-Mex' },
  { slug: 'italian', label: 'Italian' },
]

function personOut(
  id: string,
  name: string,
  role: 'adult' | 'kid' = 'adult',
  overrides: Partial<Schemas['HouseholdPersonOut']> = {},
): Schemas['HouseholdPersonOut'] {
  return {
    id,
    household_id: 'h1',
    name,
    role,
    linked_user_id: null,
    allergies: [],
    block_household_plan: false,
    dislikes: [],
    likes: [],
    notes: null,
    is_active: true,
    sort_order: 0,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    ...overrides,
  }
}

function launchMeal(status: string): Schemas['PlanSlotMealOut'] {
  return {
    id: 'meal-launch',
    title: 'Launch Tacos',
    source_type: 'text_casual',
    source_url: null,
    status: 'active',
    prep_minutes: 10,
    cook_minutes: 20,
    kid_variation_notes: null,
    pre_prep_notes: null,
    tags: { proteins: [], cuisines: [], cooking_methods: [], effort_level: null },
    ingredient_count: 2,
    enrichment_status: status,
    recipe_summary: 'Cook and serve.',
  }
}

function launchPlan(status = 'ready'): Schemas['MealPlanOut'] {
  const meal = launchMeal(status)
  return {
    id: 'plan-launch',
    week_start_date: '2030-01-06',
    status: 'draft',
    locked_at: null,
    generation_summary: { dinners_requested: 1, favorites_count: 1, new_meals_count: 0, deals_considered: 0, warnings: [] },
    slots: [{
      id: 'slot-launch',
      day_of_week: 1,
      slot_date: '2030-01-07',
      meal_period: 'dinner',
      slot_type: 'planned_meal',
      meal_id: meal.id,
      meal,
      custom_kid_notes: null,
      custom_pre_prep_notes: null,
      reasoning_badge: null,
      matched_deals: [],
    }],
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
  }
}

function onboardingApi(session: Schemas['AuthSessionResponse'], options: { launchStatus?: string } = {}) {
  const state = {
    session: structuredClone(session),
    people: [] as Schemas['HouseholdPersonOut'][],
    stores: [] as Schemas['StoreOut'][],
    staples: [] as Schemas['StapleOut'][],
    plan: null as Schemas['MealPlanOut'] | null,
    personCount: 0,
  }
  const routes: Record<string, Handler> = {
    'GET /api/v1/auth/me': () => ({ status: 200, body: state.session }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
    'GET /api/v1/households/people': () => ({ status: 200, body: state.people }),
    'GET /api/v1/households/recipe-sites': () => ({ status: 200, body: recipeSiteCatalog }),
    'GET /api/v1/households/appliances/catalog': () => ({ status: 200, body: applianceCatalog }),
    'GET /api/v1/households/schedule': () => ({
      status: 200,
      body: Array.from({ length: 7 }, (_, day) => ({
        day_of_week: day,
        default_slot_type: 'skip',
        max_active_minutes: day === 1 ? 25 : null,
        preferred_appliances: day === 1 ? ['air_fryer'] : [],
        allow_pre_prep: day !== 1,
        schedule_label: day === 1 ? 'Late bedtime' : null,
      })),
    }),
    'GET /api/v1/households/cuisines': () => ({ status: 200, body: cuisineCatalog }),
    'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
    'GET /api/v1/staples': () => ({ status: 200, body: state.staples }),
    'GET /api/v1/households/stores': () => ({ status: 200, body: state.stores }),
    'GET /api/v1/households/stores/discover': () => ({
      status: 200,
      body: [{ ...presets[1], logo_url: 'https://example.com/aldi-logo.png' }],
    }),
    'GET /api/v1/meal-plans/current': () => ({ status: 200, body: { week_start_date: '2030-01-06', plan: state.plan } }),
    'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
    'GET /api/v1/meals': () => ({ status: 200, body: [] }),
    'GET /api/v1/routines': () => ({ status: 200, body: [] }),
    'PATCH /api/v1/households/current': (body) => {
      const patch = body as Record<string, unknown>
      state.session = {
        ...state.session,
        household: {
          ...state.session.household,
          ...patch,
          allergies_confirmed_at: patch.confirm_allergies ? '2030-01-01T00:00:00Z' : state.session.household.allergies_confirmed_at,
        },
      }
      delete (state.session.household as Record<string, unknown>).confirm_allergies
      return { status: 200, body: state.session.household }
    },
    'PUT /api/v1/households/schedule': (body) => ({ status: 200, body: (body as { days: unknown[] }).days }),
    'POST /api/v1/households/people': (body) => {
      state.personCount += 1
      const request = body as { name: string; role: 'adult' | 'kid'; linked_user_id?: string | null; sort_order?: number }
      const person = personOut(`p${state.personCount}`, request.name, request.role, {
        linked_user_id: request.linked_user_id ?? null,
        sort_order: request.sort_order ?? 0,
      })
      state.people.push(person)
      routes[`PATCH /api/v1/households/people/${person.id}`] = (patchBody) => {
        Object.assign(person, patchBody as object)
        return { status: 200, body: person }
      }
      routes[`DELETE /api/v1/households/people/${person.id}`] = () => {
        state.people = state.people.filter((item) => item.id !== person.id)
        return { status: 204 }
      }
      return { status: 201, body: person }
    },
    'POST /api/v1/households/stores/bulk': (body) => {
      const request = body as { stores: Array<Record<string, unknown>> }
      const created = request.stores.map((store, index) => ({
        ...storeOut(`store-${index + 1}`, String(store.chain_slug), String(store.name)),
        logo_url: (store.logo_url as string | null) ?? null,
        is_primary_curbside: Boolean(store.is_primary_curbside),
      }))
      state.stores.push(...created)
      return { status: 201, body: { stores: created, created_count: created.length, skipped_count: 0 } }
    },
    'POST /api/v1/meals/bulk': (body) => ({ status: 201, body: { created: [], entries: (body as { entries: unknown[] }).entries } }),
    'POST /api/v1/staples/bulk': (body) => ({ status: 201, body: { created: [], skipped_count: 0, items: (body as { items: unknown[] }).items } }),
    'POST /api/v1/households/profile/generate': () => ({ status: 200, body: { deterministic: {}, llm_brief: {} } }),
    'POST /api/v1/deals/refresh': () => ({ status: 200, body: { week_start_date: '2030-01-06', refreshed_count: 1, cached_count: 0, deals_stored: 1, warnings: [] } }),
    'POST /api/v1/meal-plans/generate': () => {
      state.plan = launchPlan(options.launchStatus ?? 'ready')
      return { status: 201, body: state.plan }
    },
    'POST /api/v1/shopping-lists/generate': () => ({ status: 201, body: { id: 'shopping-1' } }),
  }
  return { routes, state }
}

async function completeHouseholdStep(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByDisplayValue('Alex')
  await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))
  await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
}

async function completeAllergyStep(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /No known food allergies/ }))
  const next = screen.getByRole('button', { name: 'Next: Dinner Tastes' })
  await waitFor(() => expect(next).toBeEnabled())
  await user.click(next)
  await screen.findByRole('heading', { name: /What's your overall meal style\?/ })
}

const clickNext = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Next' }))

/** From Pane 1, walks Style, Priorities and Cuisines to the blogs pane. */
async function reachBlogsPane(user: ReturnType<typeof userEvent.setup>, cuisine = 'Italian') {
  await screen.findByRole('heading', { name: /What's your overall meal style\?/ })
  await clickNext(user)
  await clickNext(user)
  const chip = await screen.findByRole('button', { name: cuisine })
  if (chip.getAttribute('aria-pressed') === 'false') await user.click(chip)
  await clickNext(user)
  await screen.findByRole('heading', { name: /Any food blogs or favorite recipes/ })
}

async function completeFavoritesStep(user: ReturnType<typeof userEvent.setup>) {
  await reachBlogsPane(user)
  await user.click(screen.getByRole('button', { name: 'Save & Continue' }))
  await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })
}

async function completeStaplesStep(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Skip for now' }))
  await screen.findByRole('heading', { name: /Where do you like to grocery shop\?/ })
}

async function reachStoresStep(user: ReturnType<typeof userEvent.setup>) {
  await completeHouseholdStep(user)
  await completeAllergyStep(user)
  await completeFavoritesStep(user)
  await completeStaplesStep(user)
}

describe('dashboard onboarding prompt', () => {
  it('shows the setup prompt when allergies are unconfirmed, hides it when confirmed', async () => {
    mockApi({ ...commonRoutes(baseSession(null)) })
    const { unmount } = renderApp('/')
    expect(await screen.findByText(/Finish setting up The Smiths/)).toBeInTheDocument()
    unmount()

    mockApi({ ...commonRoutes(baseSession('2030-01-01T00:00:00Z')) })
    renderApp('/')
    await screen.findByRole('heading', { name: 'This Week' })
    expect(screen.queryByText(/Finish setting up/)).not.toBeInTheDocument()
  })
})

describe('onboarding flow', () => {
  it('Step 1 saves family members, appliances, and Mon-Fri dinner nights', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await screen.findByDisplayValue('Alex')
    await user.click(screen.getByRole('button', { name: /Add family member/ }))
    const emmaInput = await screen.findByPlaceholderText('Family member 2')
    await user.type(emmaInput, 'Emma')
    const emmaRow = emmaInput.closest('div')
    expect(emmaRow).not.toBeNull()
    await user.click(within(emmaRow!).getByRole('button', { name: 'Kid' }))
    expect(screen.queryByText(/Standard kitchen assumed/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add extra appliances/ })).not.toBeInTheDocument()
    const applianceGroup = screen.getByRole('group', { name: 'Kitchen appliances' })
    for (const label of ['Oven', 'Stovetop / Range', 'Sheet Pan', 'Microwave']) {
      expect(within(applianceGroup).getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
    }
    const airFryer = within(applianceGroup).getByRole('button', { name: 'Air Fryer' })
    expect(airFryer).toHaveAttribute('aria-pressed', 'false')
    await user.click(airFryer)
    expect(airFryer).toHaveAttribute('aria-pressed', 'true')

    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) {
      expect(screen.getByRole('button', { name: day })).toHaveAttribute('aria-pressed', 'true')
    }
    expect(screen.getByRole('button', { name: 'Sun' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))

    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    const peoplePosts = calls.filter((call) => call.route === 'POST /api/v1/households/people')
    expect(peoplePosts.map((call) => call.body)).toEqual([
      expect.objectContaining({ name: 'Alex', role: 'adult', linked_user_id: 'u1' }),
      expect.objectContaining({ name: 'Emma', role: 'kid' }),
    ])
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body).toMatchObject({
      appliances: ['oven', 'stovetop', 'sheet_pan', 'microwave', 'air_fryer'],
      default_dinners_per_week: 5,
    })
    const scheduleCall = calls.find((call) => call.route === 'PUT /api/v1/households/schedule')
    const days = (scheduleCall?.body as { days: { day_of_week: number; default_slot_type: string }[] }).days
    expect(days.filter((day) => day.default_slot_type === 'planned_meal').map((day) => day.day_of_week)).toEqual([1, 2, 3, 4, 5])
    expect(days.filter((day) => day.default_slot_type === 'skip').map((day) => day.day_of_week)).toEqual([0, 6])
    expect(days.find((day) => day.day_of_week === 1)).toMatchObject({
      max_active_minutes: 25,
      preferred_appliances: ['air_fryer'],
      allow_pre_prep: false,
      schedule_label: 'Late bedtime',
    })
  })

  it('does not delete an existing person when their name is cleared', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    const alex = personOut('p-alex', 'Alex', 'adult', { linked_user_id: 'u1', sort_order: 0 })
    const emma = personOut('p-emma', 'Emma', 'kid', { sort_order: 1 })
    state.people = [alex, emma]
    routes['DELETE /api/v1/households/people/p-alex'] = () => ({ status: 204 })
    const calls = mockApi(routes)
    renderApp('/onboarding')

    const alexInput = await screen.findByDisplayValue('Alex')
    await user.clear(alexInput)
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Name every saved family member, or remove them first.')
    expect(calls.some((call) => call.route === 'DELETE /api/v1/households/people/p-alex')).toBe(false)
    expect(calls.some((call) => call.route === 'PUT /api/v1/households/schedule')).toBe(false)
  })

  it('does not duplicate created family members when retrying a partial save failure', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    let emmaAttempts = 0
    routes['POST /api/v1/households/people'] = (body) => {
      const request = body as { name: string; role: 'adult' | 'kid'; linked_user_id?: string | null; sort_order?: number }
      if (request.name === 'Emma' && emmaAttempts++ === 0) return { status: 500, body: { detail: 'temporary failure' } }
      state.personCount += 1
      const person = personOut(`p${state.personCount}`, request.name, request.role, {
        linked_user_id: request.linked_user_id ?? null,
        sort_order: request.sort_order ?? 0,
      })
      state.people.push(person)
      routes[`PATCH /api/v1/households/people/${person.id}`] = (patchBody) => {
        Object.assign(person, patchBody as object)
        return { status: 200, body: person }
      }
      return { status: 201, body: person }
    }
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await screen.findByDisplayValue('Alex')
    await user.click(screen.getByRole('button', { name: /Add family member/ }))
    await user.type(await screen.findByPlaceholderText('Family member 2'), 'Emma')
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('temporary failure')
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))

    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    const posts = calls.filter((call) => call.route === 'POST /api/v1/households/people').map((call) => (call.body as { name: string }).name)
    expect(posts).toEqual(['Alex', 'Emma', 'Emma'])
    expect(calls.filter((call) => call.route === 'PATCH /api/v1/households/people/p1')).toHaveLength(1)
    expect(state.people.filter((person) => person.name === 'Alex')).toHaveLength(1)
  })

  it('preserves existing leftovers and eat-out dinner types on re-entry', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    routes['GET /api/v1/households/schedule'] = () => ({
      status: 200,
      body: Array.from({ length: 7 }, (_, day) => ({
        day_of_week: day,
        default_slot_type: day === 1 ? 'planned_meal' : day === 2 ? 'leftovers' : day === 3 ? 'eat_out' : 'skip',
        max_active_minutes: null,
        preferred_appliances: [],
        allow_pre_prep: true,
        schedule_label: null,
      })),
    })
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await screen.findByDisplayValue('Alex')
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))

    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    const scheduleCall = calls.find((call) => call.route === 'PUT /api/v1/households/schedule')
    const days = (scheduleCall?.body as { days: { day_of_week: number; default_slot_type: string }[] }).days
    expect(days.find((day) => day.day_of_week === 2)?.default_slot_type).toBe('leftovers')
    expect(days.find((day) => day.day_of_week === 3)?.default_slot_type).toBe('eat_out')
  })

  it('Step 2 confirms no allergies through the toggle and Next button', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await completeHouseholdStep(user)

    const next = screen.getByRole('button', { name: 'Next: Dinner Tastes' })
    expect(next).toBeDisabled()
    const button = screen.getByRole('button', { name: /No known food allergies/ })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await user.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { name: /Any food allergies we should watch out for\?/ })).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current' && Boolean((call.body as Record<string, unknown>).confirm_allergies))).toBe(false)

    await waitFor(() => expect(next).toBeEnabled())
    await user.click(next)

    await screen.findByRole('heading', { name: /What's your overall meal style\?/ })
    const personPatch = calls.find((call) => call.route === 'PATCH /api/v1/households/people/p1')
    expect(personPatch?.body).toMatchObject({ allergies: [], block_household_plan: false })
    const householdPatches = calls.filter((call) => call.route === 'PATCH /api/v1/households/current')
    expect(householdPatches.at(-1)?.body).toMatchObject({ allergies: [], confirm_allergies: true })
  })

  it('Step 2 keeps cleared allergies cleared when navigating back', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    renderApp('/onboarding')
    await completeHouseholdStep(user)

    await user.click(screen.getByRole('button', { name: /Yes — let's set allergies/ }))
    await user.click(await screen.findByRole('button', { name: 'Alex allergy peanuts' }))
    await user.type(screen.getByLabelText(/Kitchen-wide allergies/), 'milk')
    await user.click(screen.getByRole('button', { name: /No known food allergies/ }))
    expect(screen.getByRole('heading', { name: /Any food allergies we should watch out for\?/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next: Dinner Tastes' }))
    await screen.findByRole('heading', { name: /What's your overall meal style\?/ })

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    expect(screen.queryByRole('button', { name: 'Alex allergy peanuts' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Yes — let's set allergies/ }))
    expect(screen.getByRole('button', { name: 'Alex allergy peanuts' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByLabelText(/Kitchen-wide allergies/)).toHaveValue('')
  })

  it('does not restore an allergy draft when a save finishes after sign out', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    routes['POST /api/v1/auth/logout'] = () => ({ status: 204 })
    const originalHouseholdPatch = routes['PATCH /api/v1/households/current']!
    mockApi(routes)
    renderApp('/onboarding')
    await completeHouseholdStep(user)

    let patchPending = false
    let finishPatch: () => void = () => {}
    routes['PATCH /api/v1/households/current'] = (body, url) => new Promise<HandlerResult>((resolve) => {
      patchPending = true
      finishPatch = () => resolve(originalHouseholdPatch(body, url))
    })
    await user.click(screen.getByRole('button', { name: /Yes — let's set allergies/ }))
    await user.click(await screen.findByRole('button', { name: 'Alex allergy peanuts' }))
    await user.click(screen.getByRole('button', { name: 'Next: Dinner Tastes' }))

    await waitFor(() => expect(patchPending).toBe(true))
    expect(screen.getByRole('button', { name: 'Alex allergy peanuts' })).toBeDisabled()
    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument())

    finishPatch()
    await act(async () => {})
    expect(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1')).toBeNull()
  })

  it('Step 2 saves per-member allergens and kitchen blocking', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await completeHouseholdStep(user)

    expect(await screen.findByRole('heading', { name: 'Any food allergies we should watch out for?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next: Dinner Tastes' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /Yes — let's set allergies/ }))
    const memberCard = screen.getByRole('heading', { name: 'Alex' }).closest('article')
    expect(memberCard).not.toBeNull()
    expect(within(memberCard!).getByText('Allergies', { selector: 'h4' })).toBeInTheDocument()
    expect(screen.queryByLabelText(/likes/i)).not.toBeInTheDocument()

    expect(screen.queryByLabelText(/Kitchen-wide dietary note/)).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Alex allergy peanuts' }))
    await user.click(screen.getByRole('checkbox', { name: /Keep out of all family meals/ }))
    await user.type(screen.getByLabelText('Custom allergen for Alex'), 'mustard')
    await user.click(screen.getByRole('button', { name: 'Next: Dinner Tastes' }))

    await screen.findByRole('heading', { name: /What's your overall meal style\?/ })
    const personPatch = calls.find((call) => call.route === 'PATCH /api/v1/households/people/p1')
    expect(personPatch?.body).toMatchObject({
      allergies: ['peanuts', 'mustard'],
      block_household_plan: true,
    })
    const householdPatches = calls.filter((call) => call.route === 'PATCH /api/v1/households/current')
    expect(householdPatches.at(-1)?.body).toMatchObject({ confirm_allergies: true })
    expect(householdPatches.at(-1)?.body).not.toHaveProperty('dietary_notes')

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    expect(screen.getByRole('button', { name: 'mustard' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Custom allergen for Alex')).toHaveValue('')
  })

  it('Step 2 initializes yes for a returning household with saved member allergies', async () => {
    const { routes, state } = onboardingApi(baseSession(null))
    state.people = [personOut('p-alex', 'Alex', 'adult', { allergies: ['peanuts'] })]
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 2 }))
    mockApi(routes)
    renderApp('/onboarding')

    const yes = await screen.findByRole('button', { name: /Yes — let's set allergies/ })
    await waitFor(() => expect(yes).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: 'Alex allergy peanuts' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('Step 2 initializes none for a returning household with confirmed empty allergies', async () => {
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 2 }))
    mockApi(routes)
    renderApp('/onboarding')

    const none = await screen.findByRole('button', { name: /No known food allergies/ })
    await waitFor(() => expect(none).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: /Yes — let's set allergies/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('Step 2 does not persist an inferred choice over newer Settings allergies', async () => {
    const { routes, state } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    const alex = personOut('p-alex', 'Alex', 'adult')
    state.people = [alex]
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 2 }))
    mockApi(routes)
    const first = renderApp('/onboarding')

    const none = await screen.findByRole('button', { name: /No known food allergies/ })
    await waitFor(() => expect(none).toHaveAttribute('aria-pressed', 'true'))
    await waitFor(() => {
      const stored = JSON.parse(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1') ?? '{}') as { allergies?: { members: unknown[] } & Record<string, unknown> }
      expect(stored.allergies?.members).toHaveLength(1)
      expect(stored.allergies).not.toHaveProperty('allergyChoice')
    })
    first.unmount()

    alex.allergies = ['peanuts']
    alex.block_household_plan = true
    const second = renderApp('/onboarding')
    const yes = await screen.findByRole('button', { name: /Yes — let's set allergies/ })
    await waitFor(() => expect(yes).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: 'Alex allergy peanuts' })).toHaveAttribute('aria-pressed', 'true')
    second.unmount()

    alex.allergies = []
    alex.block_household_plan = false
    renderApp('/onboarding')
    const noneAgain = await screen.findByRole('button', { name: /No known food allergies/ })
    await waitFor(() => expect(noneAgain).toHaveAttribute('aria-pressed', 'true'))
    await waitFor(() => {
      const stored = JSON.parse(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1') ?? '{}') as { allergies?: { members?: Array<{ allergies: string[] }> } }
      expect(stored.allergies?.members?.[0]?.allergies).toEqual([])
    })
  })

  it('Step 2 restores an explicitly deselected choice after a reload', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const alex = personOut('p-alex', 'Alex', 'adult', { allergies: ['peanuts'] })
    const peopleResolvers: Array<(result: HandlerResult) => void> = []
    routes['GET /api/v1/households/people'] = () => new Promise<HandlerResult>((resolve) => {
      peopleResolvers.push(resolve)
    })
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 2 }))
    mockApi(routes)
    const first = renderApp('/onboarding')

    const yes = await screen.findByRole('button', { name: /Yes — let's set allergies/ })
    await user.click(yes)
    expect(yes).toHaveAttribute('aria-pressed', 'true')
    await user.click(yes)
    expect(yes).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => {
      const stored = JSON.parse(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1') ?? '{}') as { allergies?: { allergyChoice?: 'none' | 'yes' | null } }
      expect(stored.allergies?.allergyChoice).toBeNull()
    })
    first.unmount()

    renderApp('/onboarding')
    await screen.findByRole('button', { name: /Yes — let's set allergies/ })
    await waitFor(() => expect(peopleResolvers.length).toBeGreaterThan(1))
    for (const resolve of peopleResolvers) resolve({ status: 200, body: [alex] })
    await waitFor(() => {
      const stored = JSON.parse(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1') ?? '{}') as { allergies?: { members?: unknown[] } }
      expect(stored.allergies?.members).toHaveLength(1)
    })
    expect(screen.getByRole('button', { name: /Yes — let's set allergies/ })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: /No known food allergies/ })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Next: Dinner Tastes' })).toBeDisabled()
  })

  it.each([
    ['none', /No known food allergies/],
    ['yes', /Yes — let's set allergies/],
  ])('Step 2 restores the %s toggle after a reload', async (_choice, buttonName) => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    const first = renderApp('/onboarding')

    await completeHouseholdStep(user)
    await user.click(screen.getByRole('button', { name: buttonName }))
    expect(screen.getByRole('button', { name: buttonName })).toHaveAttribute('aria-pressed', 'true')
    first.unmount()

    renderApp('/onboarding')
    expect(await screen.findByRole('button', { name: buttonName })).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['the no-allergies toggle', true],
    ['the yes-allergies toggle', false],
  ])('Step 2 leaves likes and dislikes from Settings untouched through %s', async (_label, chooseNone) => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    const alex = personOut('p-alex', 'Alex', 'adult', { likes: ['Thai basil', 'tacos'], dislikes: ['mushrooms'], allergies: ['peanuts'] })
    state.people = [alex]
    routes['PATCH /api/v1/households/people/p-alex'] = (body) => {
      Object.assign(alex, body as object)
      return { status: 200, body: alex }
    }
    // A pre-ONBOARD-6 draft can still hold older taste text; it must not win over Settings.
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({
      step: 2,
      allergies: {
        members: [{ id: 'p-alex', name: 'Alex', role: 'adult', allergies: ['peanuts'], block_household_plan: false, likes: [], dislikes: [] }],
        likesText: { 'p-alex': '' }, dislikesText: { 'p-alex': '' }, customAllergies: {}, kitchenAllergies: '', notes: '',
      },
    }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    // Saved allergies open the "Yes" path on their own.
    expect(await screen.findByRole('button', { name: 'Alex allergy peanuts' })).toHaveAttribute('aria-pressed', 'true')
    expect(calls.some((call) => call.route.startsWith('PATCH'))).toBe(false)
    if (chooseNone) await user.click(screen.getByRole('button', { name: /No known food allergies/ }))
    const next = screen.getByRole('button', { name: 'Next: Dinner Tastes' })
    await waitFor(() => expect(next).toBeEnabled())
    await user.click(next)
    await screen.findByRole('heading', { name: /What's your overall meal style\?/ })
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/people/p-alex')?.body).toMatchObject({ likes: ['Thai basil', 'tacos'], dislikes: ['mushrooms'] })
  })

  it.each([
    ['the no-allergies toggle', true],
    ['the yes-allergies toggle', false],
  ])('Step 2 preserves Settings dietary notes through %s', async (_label, chooseNone) => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null, { dietary_notes: 'vegetarian Mondays' }))
    const alex = personOut('p-alex', 'Alex', 'adult')
    state.people = [alex]
    routes['PATCH /api/v1/households/people/p-alex'] = (body) => {
      Object.assign(alex, body as object)
      return { status: 200, body: alex }
    }
    // Legacy drafts could still contain `notes`; ONBOARD-8 must ignore it rather than echoing it back.
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({
      step: 2,
      allergies: {
        members: [{ id: 'p-alex', name: 'Alex', role: 'adult', allergies: [], block_household_plan: false, likes: [], dislikes: [] }],
        customAllergies: {},
        kitchenAllergies: '',
        notes: '',
        showAllergies: true,
      },
    }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    expect(screen.queryByLabelText(/Kitchen-wide dietary note/)).not.toBeInTheDocument()
    if (chooseNone) await user.click(screen.getByRole('button', { name: /No known food allergies/ }))
    const next = screen.getByRole('button', { name: 'Next: Dinner Tastes' })
    await waitFor(() => expect(next).toBeEnabled())
    await user.click(next)
    await screen.findByRole('heading', { name: /What's your overall meal style\?/ })

    const householdPatch = calls.find((call) => call.route === 'PATCH /api/v1/households/current')
    expect(householdPatch?.body).not.toHaveProperty('dietary_notes')
    expect(state.session.household.dietary_notes).toBe('vegetarian Mondays')
  })

  it('Step 3 wires the weeknight vibe to health focus, goals, kid forks, and a Mon–Fri 30-minute cap', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    state.people = [personOut('p1', 'Alex'), personOut('p2', 'Emma', 'kid')]
    let schedule = Array.from({ length: 7 }, (_, day) => ({
      day_of_week: day,
      default_slot_type: day === 3 ? 'leftovers' : 'planned_meal',
      max_active_minutes: day === 1 ? 25 : day === 2 ? 45 : day === 4 ? 30 : day === 6 ? 90 : null,
      preferred_appliances: [],
      allow_pre_prep: true,
      schedule_label: day === 1 ? 'Late bedtime' : null,
    }))
    const original = structuredClone(schedule)
    routes['GET /api/v1/households/schedule'] = () => ({ status: 200, body: schedule })
    routes['PUT /api/v1/households/schedule'] = (body) => {
      schedule = (body as { days: typeof schedule }).days
      return { status: 200, body: schedule }
    }
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3 }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    const styles = await screen.findByRole('radiogroup', { name: /overall meal style/ })
    expect(within(styles).getByRole('radio', { name: /Balanced Everyday/ })).toBeChecked()
    await user.click(within(styles).getByRole('radio', { name: /Health-Forward/ }))
    await clickNext(user)
    await waitFor(() => expect(screen.getByRole('button', { name: /Kid-Friendly Forks/ })).toHaveAttribute('aria-pressed', 'true'))
    await user.click(screen.getByRole('button', { name: /Quick weeknights/ }))
    await user.click(screen.getByRole('button', { name: /High-Protein/ }))
    await user.click(screen.getByRole('button', { name: /Budget-Friendly/ }))
    await clickNext(user)
    await user.click(await screen.findByRole('button', { name: 'Italian' }))
    await clickNext(user)
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand/ })

    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body).toEqual({
      health_focus: 'healthy',
      nutrition_goals: ['high_protein', 'budget_friendly'],
      enable_kid_forks: true,
      preferred_cuisines: ['italian'],
      preferred_recipe_sites: [],
    })
    // Leftovers and weekend nights stay as they were, and a tighter limit is never loosened.
    expect(schedule.map((day) => day.max_active_minutes)).toEqual([null, 25, 30, null, 30, 30, 90])
    expect(schedule.map(({ default_slot_type, schedule_label }) => [default_slot_type, schedule_label]))
      .toEqual(original.map(({ default_slot_type, schedule_label }) => [default_slot_type, schedule_label]))

    // Changing your mind restores the earlier limits.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('button', { name: '2. Priorities' }))
    await user.click(await screen.findByRole('button', { name: /Quick weeknights/, pressed: true }))
    await user.click(screen.getByRole('button', { name: '4. Blogs' }))
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand/ })
    expect(schedule).toEqual(original)
  })

  it('Step 3 respects a kid-forks opt-out and leaves the schedule alone when quick weeknights is untouched', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession('2030-01-01T00:00:00Z', { enable_kid_forks: false, preferred_cuisines: ['mexican'] }))
    state.people = [personOut('p2', 'Emma', 'kid')]
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3 }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await reachBlogsPane(user, 'Mexican / Tex-Mex')
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand/ })
    expect(calls.some((call) => call.route === 'PUT /api/v1/households/schedule')).toBe(false)
    expect(state.session.household.enable_kid_forks).toBe(false)
  })

  it('Step 3 nudges for a cuisine instead of moving on with none picked', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3, favoriteMeals: { subStep: 3 } }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    const mexican = await screen.findByRole('button', { name: 'Mexican / Tex-Mex' })
    expect(screen.queryByRole('button', { name: /surprise me/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument()
    expect(screen.getByText('Pick at least 2 styles for great variety')).toBeInTheDocument()
    await clickNext(user)
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at least 1–2 cuisines you enjoy')
    expect(screen.getByRole('heading', { name: /Which cuisines & dinner styles/ })).toHaveFocus()

    await user.click(mexican)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Italian' }))
    expect(screen.getByText('Great mix — 2 selected')).toBeInTheDocument()
    await clickNext(user)
    expect(screen.getByRole('heading', { name: /Any food blogs or favorite recipes/ })).toHaveFocus()
    expect(calls.some((call) => call.route.startsWith('PATCH'))).toBe(false)
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand/ })
  })

  it('Step 3 offers Skip without a cuisine only when recipes were added, and never saves with neither', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({
      step: 3,
      favoriteMeals: { subStep: 3, recipeUrlList: [], recipeUrlInput: '', manualMeals: 'Beef tacos', selectedBlogs: [], customBlog: '', selectedCuisines: [] },
    }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await user.click(await screen.findByRole('button', { name: 'Skip' }))
    await user.clear(screen.getByLabelText('Manual favorite meals'))
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    expect(screen.getByRole('heading', { name: /Which cuisines & dinner styles/ })).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at least 1–2 cuisines you enjoy')
    expect(calls.some((call) => call.route.startsWith('PATCH'))).toBe(false)
  })

  describe('Step 3 meal style auto-advance', () => {
    afterEach(() => vi.useRealTimers())

    const openStep3 = async () => {
      const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
      window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3 }))
      mockApi(routes)
      renderApp('/onboarding')
      await screen.findByRole('radiogroup')
      vi.useFakeTimers()
    }
    const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

    it('selects the tapped card, then slides to priorities after 220ms', async () => {
      await openStep3()
      fireEvent.click(screen.getByText('Health-Forward & Whole-Food'))
      expect(screen.getByRole('radio', { name: /Health-Forward/ })).toBeChecked()
      wait(219)
      expect(screen.getByRole('radiogroup')).toBeInTheDocument()
      wait(1)
      expect(screen.getByRole('heading', { name: /What matters most on weeknights/ })).toHaveFocus()
      expect(document.querySelector<HTMLElement>('.sg-substep-enter')!.style.getPropertyValue('--sg-step-x')).toBe('36px')
      fireEvent.click(screen.getByRole('button', { name: /High-Protein/ }))
      wait(1000)
      expect(screen.getByRole('heading', { name: /What matters most on weeknights/ })).toBeInTheDocument()
    })

    it('never advances twice when Next follows a tap, nor after leaving the step', async () => {
      await openStep3()
      fireEvent.click(screen.getByText('Balanced Everyday'))
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      fireEvent.click(screen.getByRole('button', { name: 'Back' }))
      wait(1000)
      expect(screen.getByRole('radiogroup')).toBeInTheDocument()
      fireEvent.click(screen.getByText('Balanced Everyday'))
      fireEvent.click(screen.getByRole('button', { name: 'Back' }))
      wait(1000)
      expect(screen.getByRole('heading', { name: /Any food allergies/ })).toBeInTheDocument()
    })

    it('does not advance when a radio is picked from the keyboard', async () => {
      await openStep3()
      // Arrow keys click the radio input itself.
      fireEvent.click(screen.getByRole('radio', { name: /Flexible/ }))
      expect(screen.getByRole('radio', { name: /Flexible/ })).toBeChecked()
      wait(1000)
      expect(screen.getByRole('radiogroup')).toBeInTheDocument()
    })

    it('advances at once under reduced motion', async () => {
      await openStep3()
      const original = window.matchMedia
      vi.stubGlobal('matchMedia', (query: string) => ({ ...original(query), matches: query.includes('prefers-reduced-motion') }))
      try {
        fireEvent.click(screen.getByText('Balanced Everyday'))
        wait(0)
        expect(screen.getByRole('heading', { name: /What matters most on weeknights/ })).toBeInTheDocument()
      } finally {
        vi.stubGlobal('matchMedia', original)
      }
    })
  })

  it('Step 3 keeps every answer across Back, progress pills, and a reload', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3 }))
    mockApi(routes)
    const first = renderApp('/onboarding')

    await user.click(await screen.findByRole('radio', { name: /Flexible/ }))
    expect(screen.getByRole('button', { name: '1. Style' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByRole('button', { name: '2. Priorities' })).toBeDisabled()
    await clickNext(user)
    await user.click(screen.getByRole('button', { name: /Budget-Friendly/ }))
    await clickNext(user)
    await user.click(await screen.findByRole('button', { name: 'Italian' }))
    await clickNext(user)

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: 'Italian' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelector<HTMLElement>('.sg-substep-enter')!.style.getPropertyValue('--sg-step-x')).toBe('-36px')
    await user.click(screen.getByRole('button', { name: 'Italian' }))
    await user.click(screen.getByRole('button', { name: '4. Blogs' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at least 1–2 cuisines you enjoy')
    await user.click(screen.getByRole('button', { name: '1. Style' }))
    expect(screen.getByRole('radio', { name: /Flexible/ })).toBeChecked()
    await user.click(screen.getByRole('button', { name: '2. Priorities' }))
    first.unmount()

    renderApp('/onboarding')
    const heading = await screen.findByRole('heading', { name: /What matters most on weeknights/ })
    expect(heading).not.toHaveFocus()
    expect(document.querySelector('.sg-substep-enter')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Budget-Friendly/ })).toHaveAttribute('aria-pressed', 'true')
    // Panes visited before the reload stay reachable from the progress strip.
    expect(screen.getByRole('button', { name: '4. Blogs' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '3. Cuisines' }))
    expect(screen.getByRole('heading', { name: /Which cuisines & dinner styles/ })).toBeInTheDocument()
  })

  it('Step 3 saves cuisines, normalized blog domains, recipe URLs, and favorite meals', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await completeHouseholdStep(user)
    await completeAllergyStep(user)

    await reachBlogsPane(user, 'Mexican / Tex-Mex')
    await user.click(await screen.findByRole('button', { name: /Already have specific recipes/ }))
    await user.click(await screen.findByRole('button', { name: 'Browse all 8 blogs by theme' }))
    const blogInput = screen.getByLabelText('Add food blog domain')
    await user.type(blogInput, 'https://www.budgetbytes.com/some-recipe')
    await user.click(within(blogInput.closest('form')!).getByRole('button', { name: 'Add' }))
    expect(screen.getByText('Recipe URLs', { selector: 'label' })).toBeInTheDocument()
    expect(screen.queryByText(/to scrape/)).not.toBeInTheDocument()

    // invalid URLs show an inline error and are not added
    const urlInput = screen.getByLabelText('Recipe URL')
    const urlForm = urlInput.closest('form')!
    const urlAddButton = () => within(urlForm).getByRole('button', { name: 'Add' })
    await user.type(urlInput, 'not-a-url')
    await user.click(urlAddButton())
    expect(await screen.findByText(/Enter a full recipe URL/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Added recipe URLs' })).not.toBeInTheDocument()

    // valid URLs append rows to the growing list
    await user.clear(urlInput)
    await user.type(urlInput, 'https://www.budgetbytes.com/tacos')
    await user.click(urlAddButton())
    const addedList = await screen.findByRole('list', { name: 'Added recipe URLs' })
    expect(within(addedList).getByText(/budgetbytes\.com\/tacos/)).toBeInTheDocument()

    // removing a URL deletes its row cleanly
    await user.type(urlInput, 'https://www.seriouseats.com/ramen')
    await user.click(urlAddButton())
    expect(within(addedList).getByText(/seriouseats\.com\/ramen/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove https://www.seriouseats.com/ramen' }))
    expect(screen.queryByText(/seriouseats\.com\/ramen/)).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('Manual favorite meals'), 'Beef tacos — plain beef for kids')
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))

    await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })
    const householdPatches = calls.filter((call) => call.route === 'PATCH /api/v1/households/current')
    expect(householdPatches.at(-1)?.body).toMatchObject({
      preferred_cuisines: ['mexican'],
      preferred_recipe_sites: ['budgetbytes.com'],
    })
    expect(calls.find((call) => call.route === 'POST /api/v1/meals/bulk')?.body).toEqual({
      entries: ['https://www.budgetbytes.com/tacos', 'Beef tacos — plain beef for kids'],
      auto_enrich: true,
    })
  })

  it('Step 3 unifies blog filters, smart sorting, expansion, hidden selections, and custom domains', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3 }))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await reachBlogsPane(user)
    const blogs = () => screen.getByRole('group', { name: 'Food blogs' })
    const filterChips = () => screen.getByRole('group', { name: 'Filter food blogs by theme' })
    const cardButtons = () => within(blogs()).queryAllByRole('button').filter((button) => button.hasAttribute('aria-pressed'))
    const names = () => cardButtons().map((card) => card.querySelector('.font-bold')?.textContent)
    await within(blogs()).findByText('RecipeTin Eats')
    expect(names()).toHaveLength(6)
    expect(names().slice(0, 2)).toEqual(['RecipeTin Eats', 'Damn Delicious'])
    expect(within(blogs()).getByText('RecipeTin Eats makes great dinners.')).toBeInTheDocument()

    expect(within(filterChips()).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    for (const theme of ['Quick & Easy', 'Healthy & Whole-Food', 'Kid-Friendly & Budget', 'Comfort & Chef-Tested', 'Asian & Pacific', 'Mediterranean, Latin & Indian']) {
      expect(within(filterChips()).getByRole('button', { name: theme })).toBeInTheDocument()
    }

    // Changing earlier answers re-ranks the recommendations.
    await user.click(screen.getByRole('button', { name: '3. Cuisines' }))
    await user.click(screen.getByRole('button', { name: 'Italian' }))
    await user.click(screen.getByRole('button', { name: 'Mexican / Tex-Mex' }))
    await user.click(screen.getByRole('button', { name: '1. Style' }))
    await user.click(screen.getByRole('radio', { name: /Health-Forward/ }))
    await user.click(screen.getByRole('button', { name: '4. Blogs' }))
    expect(names().slice(0, 2)).toEqual(['Mexico in My Kitchen', 'Skinnytaste'])

    await user.click(within(filterChips()).getByRole('button', { name: 'Healthy & Whole-Food' }))
    expect(names()).toEqual(['Skinnytaste'])
    expect(screen.getByRole('button', { name: 'Add a food blog' })).toHaveAttribute('aria-expanded', 'false')
    await user.click(within(filterChips()).getByRole('button', { name: 'All' }))
    expect(names()).toHaveLength(6)

    const expander = screen.getByRole('button', { name: 'Browse all 8 blogs by theme' })
    expect(expander).toHaveAttribute('aria-expanded', 'false')
    await user.click(within(blogs()).getByRole('button', { name: /Skinnytaste/ }))
    await user.click(expander)
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
    expect(cardButtons()).toHaveLength(8)
    expect(screen.getByLabelText('Add food blog domain')).toBeInTheDocument()

    for (const [theme, count] of [['Quick & Easy', 2], ['Healthy & Whole-Food', 1], ['Kid-Friendly & Budget', 1], ['Comfort & Chef-Tested', 2], ['Mediterranean, Latin & Indian', 1], ['Asian & Pacific', 1]] as const) {
      await user.click(within(filterChips()).getByRole('button', { name: theme }))
      expect(cardButtons()).toHaveLength(count)
    }
    await user.click(within(filterChips()).getByRole('button', { name: 'All' }))
    await user.click(within(blogs()).getByRole('button', { name: /The Woks of Life/ }))
    await user.click(screen.getByRole('button', { name: 'Show less' }))
    await waitFor(() => expect(cardButtons()).toHaveLength(6))
    const selectedPills = screen.getByRole('list', { name: 'Selected food blogs' })
    expect(within(selectedPills).getByRole('button', { name: 'Remove thewoksoflife.com' })).toBeInTheDocument()
    expect(within(selectedPills).queryByRole('button', { name: 'Remove skinnytaste.com' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Browse all 8 blogs by theme' }))
    await user.type(screen.getByLabelText('Add food blog domain'), 'https://www.grandmas.example.com/pie{enter}')
    await user.click(screen.getByRole('button', { name: 'Remove grandmas.example.com' }))
    await user.type(screen.getByLabelText('Add food blog domain'), 'kitchen.example.com{enter}')

    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand/ })
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body).toMatchObject({
      preferred_recipe_sites: ['skinnytaste.com', 'thewoksoflife.com', 'kitchen.example.com'],
    })
  })

  it('Step 3 stops at the 20-blog limit instead of dropping picks on save', async () => {
    const user = userEvent.setup()
    const saved = Array.from({ length: 20 }, (_, index) => `blog${index}.example.com`)
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z', { preferred_recipe_sites: saved }))
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3, favoriteMeals: { subStep: 4 } }))
    mockApi(routes)
    renderApp('/onboarding')

    const card = await screen.findByRole('button', { name: /RecipeTin Eats/ })
    expect(card).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Remove blog0.example.com' }))
    expect(card).toBeEnabled()
  })

  it('Step 4 saves pantry-on-hand and buy-regularly staples with accurate stock modes', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await completeHouseholdStep(user)
    await completeAllergyStep(user)
    await completeFavoritesStep(user)

    const pantryCard = screen.getByRole('button', { name: /Standard Pantry Basics/ })
    const weeklyCard = screen.getByRole('button', { name: /Common Weekly Regulars/ })
    await waitFor(() => expect(pantryCard).toHaveAttribute('aria-pressed', 'true'))
    expect(weeklyCard).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('tablist', { name: 'Staple types' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Fine-tune individual items (2 selected)' }))
    // cards and chips stay in sync both ways
    await user.click(screen.getByRole('button', { name: 'Salt' }))
    expect(pantryCard).toHaveAttribute('aria-pressed', 'mixed')
    expect(screen.getByRole('button', { name: 'Fine-tune individual items (1 selected)' })).toBeInTheDocument()
    await user.click(pantryCard)
    expect(screen.getByRole('button', { name: 'Salt' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(pantryCard)
    expect(screen.getByRole('button', { name: 'Olive oil' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('tablist', { name: 'Staple types' })).toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Always in my pantry' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('button', { name: 'Select all standard basics' }))
    expect(screen.getByRole('button', { name: 'Olive oil' })).toHaveAttribute('aria-pressed', 'true')
    // live per-tab selection count badge appears on the pantry tab
    expect(within(screen.getByRole('tab', { name: /Always in my pantry/ })).getByText('2')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Buy regularly' }))
    // switching tabs swaps panel contents cleanly
    expect(screen.queryByRole('button', { name: 'Olive oil' })).not.toBeInTheDocument()
    await user.click(weeklyCard)
    expect(screen.getByRole('button', { name: 'Milk' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Cheese sticks' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(screen.getByRole('tab', { name: /Buy regularly/ })).getByText('1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Save Staples & Continue/ }))

    await screen.findByRole('heading', { name: /Where do you like to grocery shop\?/ })
    const bulk = calls.find((call) => call.route === 'POST /api/v1/staples/bulk')
    const items = (bulk?.body as { items: { display_name: string; stock_mode: string }[] }).items
    expect(items).toEqual([
      expect.objectContaining({ display_name: 'Olive oil', stock_mode: 'always_on_hand' }),
      expect.objectContaining({ display_name: 'Salt', stock_mode: 'always_on_hand' }),
      expect.objectContaining({ display_name: 'Milk', stock_mode: 'buy_regularly' }),
    ])
  })

  it('Step 4 does not preselect the pantry preset when staples already exist', async () => {
    const { routes, state } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    state.staples = [stapleOut({})]
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 4 }))
    mockApi(routes)
    renderApp('/onboarding')

    const pantryCard = await screen.findByRole('button', { name: /Standard Pantry Basics/ })
    await waitFor(() => expect(pantryCard).toBeEnabled())
    expect(pantryCard).toHaveAttribute('aria-pressed', 'false')
  })

  it('Step 5 discovers stores by ZIP, renders real logos, and saves selected stores', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)

    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    const aldi = await screen.findByRole('button', { name: /Aldi/ })
    expect(aldi.querySelector('img[data-store-emblem="aldi"]')).toHaveAttribute('src', 'https://example.com/aldi-logo.png')
    expect(within(aldi).getByText(/Digital Cart/)).toBeInTheDocument()
    await user.click(aldi)
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))

    await waitFor(() => expect(calls.some((call) => call.route === 'POST /api/v1/households/stores/bulk')).toBe(true))
    const bulk = calls.find((call) => call.route === 'POST /api/v1/households/stores/bulk')
    expect((bulk?.body as { stores: unknown[] }).stores).toEqual([
      expect.objectContaining({ chain_slug: 'aldi', logo_url: 'https://example.com/aldi-logo.png', is_primary_curbside: true }),
    ])
    expect(calls.filter((call) => call.route === 'PATCH /api/v1/households/current').at(-1)?.body).toMatchObject({ zip_code: '04101' })
  })

  it('prunes stale discovered stores when changing ZIPs', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: presets }
      if (zip === '78701') return { status: 200, body: [heb, presets[1]] }
      return { status: 200, body: [] }
    }
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)

    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Hannaford/ }))
    await user.click(screen.getByRole('button', { name: /^Aldi/ }))

    await user.clear(screen.getByLabelText('ZIP code'))
    await user.type(screen.getByLabelText('ZIP code'), '78701')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    expect(await screen.findByRole('button', { name: /H-E-B/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^Aldi/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('does not prune selections on a same-ZIP refetch after changing ZIPs', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    let austinStores = [heb, presets[1]]
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: presets }
      if (zip === '78701') return { status: 200, body: austinStores }
      return { status: 200, body: [] }
    }
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)

    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /^Aldi/ }))
    await user.clear(screen.getByLabelText('ZIP code'))
    await user.type(screen.getByLabelText('ZIP code'), '78701')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    expect(await screen.findByRole('button', { name: /^Aldi/ })).toHaveAttribute('aria-pressed', 'true')

    austinStores = [heb]
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Aldi/ })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeDisabled()
    austinStores = [heb, presets[1]]
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    expect(await screen.findByRole('button', { name: /^Aldi/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeEnabled()
  })

  it('prunes hydrated stores that do not exist in the new ZIP', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null, { zip_code: '04101' }))
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    state.stores = [storeOut('store-hannaford', 'hannaford', 'Hannaford')]
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: presets }
      if (zip === '78701') return { status: 200, body: [heb] }
      return { status: 200, body: [] }
    }
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)

    const hannaford = await screen.findByRole('button', { name: /Hannaford/ })
    await waitFor(() => expect(hannaford).toHaveAttribute('aria-pressed', 'true'))
    await user.clear(screen.getByLabelText('ZIP code'))
    await user.type(screen.getByLabelText('ZIP code'), '78701')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))

    expect(await screen.findByRole('button', { name: /H-E-B/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })
    await user.click(screen.getByRole('button', { name: 'Save Staples & Continue' }))
    await screen.findByRole('heading', { name: /Where do you like to grocery shop\?/ })
    expect(screen.getByLabelText('ZIP code')).toHaveValue('78701')
    expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: /H-E-B/ }))
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeEnabled()
  })

  it('does not rehydrate pruned stores after Back and Continue without a household ZIP', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    state.stores = [storeOut('store-hannaford', 'hannaford', 'Hannaford')]
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: presets }
      if (zip === '78701') return { status: 200, body: [heb] }
      return { status: 200, body: [] }
    }
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)

    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    const hannaford = await screen.findByRole('button', { name: /Hannaford/ })
    await waitFor(() => expect(hannaford).toHaveAttribute('aria-pressed', 'true'))
    await user.clear(screen.getByLabelText('ZIP code'))
    await user.type(screen.getByLabelText('ZIP code'), '78701')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    expect(await screen.findByRole('button', { name: /H-E-B/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })
    await user.click(screen.getByRole('button', { name: 'Save Staples & Continue' }))
    await screen.findByRole('heading', { name: /Where do you like to grocery shop\?/ })
    expect(screen.getByLabelText('ZIP code')).toHaveValue('78701')
    expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeDisabled()
  })

  it('preserves an explicitly typed custom store when changing ZIPs', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: presets }
      if (zip === '78701') return { status: 200, body: [heb, presets[1]] }
      return { status: 200, body: [] }
    }
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)

    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Hannaford/ }))
    await user.type(screen.getByLabelText('Custom store name'), 'Local Co-op')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('button', { name: 'Local Co-op' })).toHaveAttribute('aria-pressed', 'true')

    await user.clear(screen.getByLabelText('ZIP code'))
    await user.type(screen.getByLabelText('ZIP code'), '78701')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    expect(await screen.findByRole('button', { name: /H-E-B/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Local Co-op' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeEnabled()
  })

  it('ignores legacy customStores drafts after switching to a ZIP without those chains', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession('2030-01-01T00:00:00Z', { zip_code: '04101' }))
    const marketBasket = { ...presets[0], chain_slug: 'market_basket', name: 'Market Basket' }
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: [marketBasket] }
      if (zip === '78701') return { status: 200, body: [heb] }
      return { status: 200, body: [] }
    }
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({
      step: 5,
      stores: {
        zip: '04101',
        selectedStoreIds: ['market_basket'],
        customStores: [{ name: 'Market Basket', slug: 'market_basket' }],
        customStore: '',
        lastDiscoveredZip: '04101',
      },
    }))
    mockApi(routes)
    renderApp('/onboarding')

    const marketBasketChip = await screen.findByRole('button', { name: /Market Basket/ })
    await waitFor(() => expect(marketBasketChip).toHaveAttribute('aria-pressed', 'true'))
    await user.clear(screen.getByLabelText('ZIP code'))
    await user.type(screen.getByLabelText('ZIP code'), '78701')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))

    expect(await screen.findByRole('button', { name: /H-E-B/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Market Basket/ })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeDisabled()
  })

  it('prunes a hydrated store with a blank initial ZIP when first discovery resolves without it', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession('2030-01-01T00:00:00Z'))
    const heb = { ...presets[0], chain_slug: 'heb', name: 'H-E-B' }
    state.stores = [storeOut('store-market-basket', 'market_basket', 'Market Basket')]
    routes['GET /api/v1/households/stores/discover'] = (_body, url) => {
      const zip = url.searchParams.get('zip_code')
      if (zip === '04101') return { status: 200, body: [heb] }
      return { status: 200, body: [] }
    }
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 5 }))
    mockApi(routes)
    renderApp('/onboarding')

    const marketBasketChip = await screen.findByRole('button', { name: /Market Basket/ })
    await waitFor(() => expect(marketBasketChip).toHaveAttribute('aria-pressed', 'true'))
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))

    expect(await screen.findByRole('button', { name: /H-E-B/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Market Basket/ })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Build My First Week' })).toBeDisabled()
  })

  it('hydrates existing people and stores on re-entry without creating duplicates', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null, { zip_code: '04101' }))
    const existingPerson = personOut('p-existing', 'Alex', 'adult', { linked_user_id: 'u1' })
    const existingStore = storeOut('store-existing', 'aldi', 'Aldi')
    state.people = [existingPerson]
    state.stores = [existingStore]
    routes['PATCH /api/v1/households/people/p-existing'] = (body) => {
      Object.assign(existingPerson, body as object)
      return { status: 200, body: existingPerson }
    }
    routes['PATCH /api/v1/households/stores/store-existing'] = (body) => {
      Object.assign(existingStore, body as object)
      return { status: 200, body: existingStore }
    }
    const calls = mockApi(routes)
    renderApp('/onboarding')

    expect(await screen.findByDisplayValue('Alex')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    expect(calls.some((call) => call.route === 'POST /api/v1/households/people')).toBe(false)
    expect(calls.some((call) => call.route === 'PATCH /api/v1/households/people/p-existing')).toBe(true)

    await completeAllergyStep(user)
    await completeFavoritesStep(user)
    await completeStaplesStep(user)
    const aldi = await screen.findByRole('button', { name: /Aldi/ })
    await waitFor(() => expect(aldi).toHaveAttribute('aria-pressed', 'true'))
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))
    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/households/stores/store-existing')).toBe(true))
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/stores/store-existing')?.body).toMatchObject({ is_primary_curbside: true })
  })

  it('launch screen runs the generation pipeline, polls enrichment, creates shopping, and lands on This Week', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Aldi/ }))
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))

    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    const order = [
      'POST /api/v1/households/profile/generate',
      'POST /api/v1/deals/refresh',
      'POST /api/v1/meal-plans/generate',
      'POST /api/v1/shopping-lists/generate',
    ].map((route) => calls.findIndex((call) => call.route === route))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(calls.some((call) => call.route === 'GET /api/v1/meal-plans/current')).toBe(true)
  })

  it('launch preserves an existing current week instead of regenerating it', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    state.plan = launchPlan()
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Aldi/ }))
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))

    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'POST /api/v1/meal-plans/generate')).toBe(false)
    expect(calls.some((call) => call.route === 'POST /api/v1/shopping-lists/generate')).toBe(true)
  })

  it('warns on allergy-blocked existing dinners and only replaces the week explicitly', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    const blockedPlan = launchPlan()
    blockedPlan.slots = blockedPlan.slots.map((slot, index) => index === 0
      ? { ...slot, safety: { status: 'blocked_allergen' as const, detected_top9: ['peanuts'], hits: [], person_alerts: [] } }
      : slot)
    state.plan = blockedPlan
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Aldi/ }))
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))

    expect(await screen.findByText('Allergy-blocked dinner needs review: Launch Tacos.')).toBeInTheDocument()
    expect(screen.getByText('Skipped until allergy-blocked dinners are replaced on This Week.')).toBeInTheDocument()
    const replaceButton = screen.getByRole('button', { name: 'Replace with a safe week' })
    expect(screen.getByRole('button', { name: 'Continue to This Week now' })).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'POST /api/v1/meal-plans/generate')).toBe(false)
    expect(calls.some((call) => call.route === 'POST /api/v1/shopping-lists/generate')).toBe(false)

    await user.click(replaceButton)
    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    const generateCall = calls.find((call) => call.route === 'POST /api/v1/meal-plans/generate')
    expect(generateCall?.body).toMatchObject({ replace_locked: true })
    expect(calls.some((call) => call.route === 'POST /api/v1/shopping-lists/generate')).toBe(true)
  })

  it('never shows Continue to This Week now during normal active generation', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    routes['POST /api/v1/deals/refresh'] = () => new Promise<HandlerResult>(() => {})
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Aldi/ }))

    vi.useFakeTimers()
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Build My First Week' }))
      await act(async () => {})
      expect(screen.getByRole('heading', { name: 'Building your first week' })).toBeInTheDocument()
      // even well past the old 25s mark, normal active generation never reveals the early-exit button
      act(() => vi.advanceTimersByTime(30_000))
      expect(screen.queryByRole('button', { name: 'Continue to This Week now' })).not.toBeInTheDocument()
      expect(screen.getByText('This usually takes less than a minute.')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Building your first week' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('launch screen shows Continue to This Week now when recipe enrichment fails', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null), { launchStatus: 'failed' })
    const calls = mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Aldi/ }))
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))

    const continueButton = await screen.findByRole('button', { name: 'Continue to This Week now' })
    expect(screen.getByText(/could not be prepared yet/)).toBeInTheDocument()
    await user.click(continueButton)
    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'POST /api/v1/shopping-lists/generate')).toBe(false)
  })

  it('launch screen shows Continue to This Week now on a fatal pipeline error', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    routes['POST /api/v1/meal-plans/generate'] = () => ({ status: 500, body: { detail: 'planner exploded' } })
    mockApi(routes)
    renderApp('/onboarding')
    await reachStoresStep(user)
    await user.type(screen.getByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Find local stores' }))
    await user.click(await screen.findByRole('button', { name: /Aldi/ }))
    await user.click(screen.getByRole('button', { name: 'Build My First Week' }))

    const continueButton = await screen.findByRole('button', { name: 'Continue to This Week now' })
    expect(screen.getByText(/planner exploded|Could not generate/)).toBeInTheDocument()
    await user.click(continueButton)
    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
  })

  it('leads an unplanned first week with one Plan My Week action', async () => {
    mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', plan: null },
      }),
      'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
    })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'No dinner plan for this week yet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plan My Week' })).toBeEnabled()
    expect(screen.getByRole('link', { name: 'Add Favorite Meals' })).toHaveAttribute('href', '/meals')
  })
})

describe('staples page', () => {
  it('separates an empty list from filters that hide everything', async () => {
    const user = userEvent.setup()
    mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/staples': () => ({ status: 200, body: [stapleOut({ id: 'st1', display_name: 'Milk' })] }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
    })
    renderApp('/staples')

    await screen.findByText('Milk')
    await user.type(screen.getByLabelText('Search staples'), 'zz')
    expect(screen.getByText('No staples match your filters')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByText('Milk')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Always in Pantry' }))
    await user.click(screen.getByRole('button', { name: 'Open Starter Pack' }))
    expect(screen.getByRole('dialog', { name: 'Starter pack' })).toBeInTheDocument()
  })

  it('quick-adds a staple, filters by group, toggles active, opens starter pack', async () => {
    const user = userEvent.setup()
    let staples: Schemas['StapleOut'][] = [stapleOut({})]
    const calls = mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/staples': () => ({ status: 200, body: staples }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'POST /api/v1/staples': (body) => {
        const request = body as { display_name: string; staple_group: string }
        staples = [
          ...staples,
          stapleOut({
            id: 'st-new',
            display_name: request.display_name,
            canonical_name: request.display_name.toLowerCase(),
            staple_group: request.staple_group as Schemas['StapleOut']['staple_group'],
          }),
        ]
        return { status: 201, body: staples.at(-1) }
      },
      'PATCH /api/v1/staples/st1': (body) => {
        staples = staples.map((s) =>
          s.id === 'st1' ? { ...s, is_active: (body as { is_active: boolean }).is_active } : s,
        )
        return { status: 200, body: staples.find((s) => s.id === 'st1') }
      },
      'POST /api/v1/staples/st1/add-to-list': () => {
        staples = staples.map((s) => (s.id === 'st1' ? { ...s, is_active: true } : s))
        return { status: 200, body: staples.find((s) => s.id === 'st1') }
      },
    })
    renderApp('/staples')

    // quick add
    await user.type(await screen.findByLabelText('Staple name'), 'Eggs')
    await user.click(screen.getByRole('button', { name: /^Add$/ }))
    await waitFor(() => expect(calls.some((c) => c.route === 'POST /api/v1/staples')).toBe(true))
    expect(await screen.findAllByText('Eggs')).not.toEqual([])

    // UX2-C: no group/cadence filter tabs or toggle slider
    expect(screen.queryByRole('tab', { name: 'Pantry Core' })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Cadence')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Group')).not.toBeInTheDocument()

    // active staple shows "On Next List"; clicking deactivates it
    await user.click(screen.getByRole('button', { name: 'Milk is on the next list; click to remove' }))
    await waitFor(() =>
      expect(calls.some((c) => c.route === 'PATCH /api/v1/staples/st1')).toBe(true),
    )

    // inactive staple offers "+ Add to List" which hits the add-to-list endpoint
    expect(await screen.findByRole('button', { name: 'Add Milk to shopping list' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add Milk to shopping list' }))
    await waitFor(() =>
      expect(calls.some((c) => c.route === 'POST /api/v1/staples/st1/add-to-list')).toBe(true),
    )

    // starter pack drawer shows Added indicator for existing items
    await user.click(screen.getByRole('button', { name: /Quick-Pick Starter Staples/ }))
    expect(await screen.findByRole('button', { name: /Milk· Added/ })).toBeInTheDocument()
  })

  it('edits inline inside the clicked staple card, groups sections, and assigns stores in one click', async () => {
    const user = userEvent.setup()
    const hannaford = { ...storeOut('s1', 'hannaford', 'Hannaford'), is_primary_curbside: true }
    let staples: Schemas['StapleOut'][] = [stapleOut({})]
    const calls = mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/staples': () => ({ status: 200, body: staples }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'PATCH /api/v1/staples/st1': (body) => {
        const patch = body as {
          display_name?: string
          default_store_id?: string
          clear_default_store?: boolean
        }
        staples = staples.map((s) =>
          s.id === 'st1'
            ? {
                ...s,
                display_name: patch.display_name ?? s.display_name,
                default_store_id: patch.clear_default_store
                  ? null
                  : (patch.default_store_id ?? s.default_store_id),
              }
            : s,
        )
        return { status: 200, body: staples.find((s) => s.id === 'st1') }
      },
    })
    renderApp('/staples')

    // Inline editing renders inside the exact Milk <li>, not below the list.
    await user.click(await screen.findByRole('button', { name: 'Edit Milk' }))
    const milkRow = screen.getByText('Milk').closest('li')
    expect(milkRow).not.toBeNull()
    expect(within(milkRow!).getByLabelText('Name')).toHaveValue('Milk')
    expect(within(milkRow!).getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
    await user.clear(within(milkRow!).getByLabelText('Name'))
    await user.type(within(milkRow!).getByLabelText('Name'), 'Whole Milk')
    await user.click(within(milkRow!).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument())
    expect(await screen.findByText('Whole Milk')).toBeInTheDocument()

    // One-click inline store assignment immediately patches default_store_id.
    await user.selectOptions(screen.getByLabelText('Store for Whole Milk'), 's1')
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PATCH /api/v1/staples/st1' &&
            (call.body as { default_store_id?: string }).default_store_id === 's1',
        ),
      ).toBe(true),
    )

    // UX2-C: grouping is Category (default) or Store — no Purpose mode.
    expect(screen.getByRole('heading', { name: 'Dairy & Eggs' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Purpose' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Store' }))
    expect(await screen.findByRole('heading', { name: 'Hannaford' })).toBeInTheDocument()
    const storeSection = screen.getByRole('button', { name: /Hannaford/ })
    await user.click(storeSection)
    await waitFor(() => expect(storeSection).toHaveAttribute('aria-expanded', 'false'))
    expect(screen.queryByText('Whole Milk')).not.toBeInTheDocument()
  })


  it('preserves edit drafts across collapse and does not overwrite row store assignment', async () => {
    const user = userEvent.setup()
    const hannaford = { ...storeOut('s1', 'hannaford', 'Hannaford'), is_primary_curbside: true }
    let staples: Schemas['StapleOut'][] = [stapleOut({})]
    const calls = mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/staples': () => ({ status: 200, body: staples }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'PATCH /api/v1/staples/st1': (body) => {
        const patch = body as {
          display_name?: string
          default_store_id?: string
          clear_default_store?: boolean
        }
        staples = staples.map((s) =>
          s.id === 'st1'
            ? {
                ...s,
                display_name: patch.display_name ?? s.display_name,
                default_store_id: patch.clear_default_store
                  ? null
                  : (patch.default_store_id ?? s.default_store_id),
              }
            : s,
        )
        return { status: 200, body: staples.find((s) => s.id === 'st1') }
      },
    })
    renderApp('/staples')

    await user.click(await screen.findByRole('button', { name: 'Edit Milk' }))
    const milkRow = screen.getByText('Milk').closest('li')!
    await user.selectOptions(within(milkRow).getByLabelText('Store for Milk'), 's1')
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PATCH /api/v1/staples/st1' &&
            (call.body as { default_store_id?: string }).default_store_id === 's1',
        ),
      ).toBe(true),
    )

    await user.clear(within(milkRow).getByLabelText('Name'))
    await user.type(within(milkRow).getByLabelText('Name'), 'Milk draft')
    await user.click(screen.getByRole('heading', { name: 'Dairy & Eggs' }))
    await waitFor(() => expect(screen.queryByLabelText('Name')).not.toBeInTheDocument())
    await user.click(screen.getByRole('heading', { name: 'Dairy & Eggs' }))
    expect(await screen.findByLabelText('Name')).toHaveValue('Milk draft')

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PATCH /api/v1/staples/st1' &&
            (call.body as { display_name?: string }).display_name === 'Milk draft',
        ),
      ).toBe(true),
    )
    const saveCall = [...calls].reverse().find((call) => call.route === 'PATCH /api/v1/staples/st1')
    expect(saveCall?.body).not.toHaveProperty('default_store_id')
    expect(saveCall?.body).toMatchObject({ clear_default_store: false })
  })



  it('switches between Buy Regularly and Always in Pantry tabs and quick-picks pantry basics', async () => {
    const user = userEvent.setup()
    const pantryPack: Schemas['StaplePresetOut'][] = [
      ...starterPack,
      {
        display_name: 'Olive oil',
        default_quantity: 1,
        default_unit: 'bottle',
        category: 'pantry',
        staple_group: 'oils_vinegars',
        cadence: 'as_needed',
        stock_mode: 'always_on_hand',
      },
      {
        display_name: 'Salt',
        default_quantity: 1,
        default_unit: 'container',
        category: 'pantry',
        staple_group: 'spices',
        cadence: 'as_needed',
        stock_mode: 'always_on_hand',
      },
    ]
    let staples: Schemas['StapleOut'][] = [
      stapleOut({}),
      stapleOut({
        id: 'st-oil',
        canonical_name: 'olive oil',
        display_name: 'Olive oil',
        stock_mode: 'always_on_hand',
        cadence: 'as_needed',
        category: 'pantry',
      }),
    ]
    const calls = mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/staples': () => ({ status: 200, body: staples }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: pantryPack }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'POST /api/v1/staples': (body) => {
        const request = body as { display_name: string; stock_mode: string; cadence: string }
        staples = [
          ...staples,
          stapleOut({
            id: 'st-new',
            display_name: request.display_name,
            canonical_name: request.display_name.toLowerCase(),
            stock_mode: request.stock_mode as Schemas['StapleOut']['stock_mode'],
            cadence: request.cadence,
          }),
        ]
        return { status: 201, body: staples.at(-1) }
      },
      'POST /api/v1/staples/bulk': (body) => {
        const items = (body as { items: { display_name: string; stock_mode: string }[] }).items
        staples = [
          ...staples,
          ...items.map((item, index) =>
            stapleOut({
              id: `st-bulk-${index}`,
              display_name: item.display_name,
              canonical_name: item.display_name.toLowerCase(),
              stock_mode: item.stock_mode as Schemas['StapleOut']['stock_mode'],
              cadence: 'as_needed',
              category: 'pantry',
            }),
          ),
        ]
        return { status: 201, body: { created: staples, skipped_count: 0 } }
      },
    })
    renderApp('/staples')

    // Default tab: Buy Regularly shows Milk, hides Olive oil.
    expect(await screen.findByText('Milk')).toBeInTheDocument()
    expect(screen.queryByText('Olive oil')).not.toBeInTheDocument()

    // Switch to the pantry tab.
    await user.click(screen.getByRole('tab', { name: 'Always in Pantry' }))
    expect(await screen.findByText('Olive oil')).toBeInTheDocument()
    expect(screen.queryByText('Milk')).not.toBeInTheDocument()
    expect(screen.getByText(/Auto-marked/)).toBeInTheDocument()

    // Quick add on pantry tab defaults to always_on_hand + as_needed.
    await user.type(screen.getByLabelText('Staple name'), 'Cumin')
    await user.click(screen.getByRole('button', { name: /^Add$/ }))
    await waitFor(() => expect(calls.some((c) => c.route === 'POST /api/v1/staples')).toBe(true))
    const createCall = calls.find((c) => c.route === 'POST /api/v1/staples')
    expect(createCall?.body).toMatchObject({ stock_mode: 'always_on_hand', cadence: 'as_needed' })
    expect(await screen.findByText('Cumin')).toBeInTheDocument()

    // Quick-pick pantry basics: select all, bulk add.
    await user.click(screen.getByRole('button', { name: /Quick-pick pantry basics/ }))
    await user.click(await screen.findByRole('button', { name: 'Select all basics' }))
    await user.click(screen.getByRole('button', { name: /Add \d+ selected staples/ }))
    await waitFor(() => expect(calls.some((c) => c.route === 'POST /api/v1/staples/bulk')).toBe(true))
    const bulkCall = calls.find((c) => c.route === 'POST /api/v1/staples/bulk')
    const bulkItems = (bulkCall?.body as { items: { display_name: string; stock_mode: string }[] }).items
    // Olive oil is already tracked, so only Salt is new; all are always_on_hand.
    expect(bulkItems.length).toBeGreaterThan(0)
    expect(bulkItems.every((item) => item.stock_mode === 'always_on_hand')).toBe(true)
    expect(bulkItems.map((item) => item.display_name)).toContain('Salt')
    expect(bulkItems.map((item) => item.display_name)).not.toContain('Olive oil')
    expect(bulkItems.map((item) => item.display_name)).not.toContain('Milk')
  })

})

describe('settings page', () => {
  it('updates allergies/dislikes and adds/removes a regional preset store', async () => {
    const user = userEvent.setup()
    const session = baseSession('2030-01-01T00:00:00Z')
    let stores: Schemas['StoreOut'][] = []
    const calls = mockApi({
      ...commonRoutes(session),
      'GET /api/v1/households/stores': () => ({ status: 200, body: stores }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: presets }),
      'POST /api/v1/households/stores': (body) => {
        const request = body as { name: string; chain_slug?: string }
        const store = storeOut('s-new', request.chain_slug ?? 'custom', request.name)
        stores = [...stores, store]
        return { status: 201, body: store }
      },
      'DELETE /api/v1/households/stores/s-new': () => {
        stores = []
        return { status: 204 }
      },
      'PATCH /api/v1/households/current': () => ({ status: 200, body: session.household }),
    })
    renderApp('/settings')

    // confirm allergies via chips + save
    await user.click(await screen.findByRole('button', { name: 'peanuts' }))
    await user.click(screen.getByRole('button', { name: 'Save & Confirm Allergies' }))
    await waitFor(() =>
      expect(calls.some((c) => c.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    const allergyCall = calls.find((c) => c.route === 'PATCH /api/v1/households/current')
    expect(allergyCall?.body).toMatchObject({ allergies: ['peanuts'], confirm_allergies: true })

    // add preset store via quick-add chip
    await user.click(screen.getByRole('button', { name: /Hannaford/ }))
    await waitFor(() =>
      expect(calls.some((c) => c.route === 'POST /api/v1/households/stores')).toBe(true),
    )
    expect(await screen.findByText('Hannaford')).toBeInTheDocument()

    // remove it
    await user.click(screen.getByRole('button', { name: 'Delete Hannaford' }))
    await waitFor(() =>
      expect(calls.some((c) => c.route === 'DELETE /api/v1/households/stores/s-new')).toBe(true),
    )
  })

  it('picks favorite food blogs from the themed directory and tracks unsaved changes', async () => {
    const user = userEvent.setup()
    const session = baseSession('2030-01-01T00:00:00Z', { preferred_cuisines: ['mexican'], enable_kid_forks: false })
    const calls = mockApi({
      ...commonRoutes(session),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: presets }),
      'PATCH /api/v1/households/current': (body) => ({ status: 200, body: { ...session.household, ...(body as object) } }),
    })
    renderApp('/settings')

    const blogs = await screen.findByRole('region', { name: 'Favorite Food Blogs' })
    const cards = await within(blogs).findByRole('group', { name: 'Food blogs' })
    await waitFor(() => expect(within(cards).getAllByRole('button')).toHaveLength(6))
    expect(within(blogs).getByRole('button', { name: 'Recommended' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(cards).getAllByRole('button')[0]).toHaveTextContent('Mexico in My Kitchen makes great dinners.')

    await user.click(within(blogs).getByRole('button', { name: 'All (8)' }))
    expect(within(cards).getAllByRole('button')).toHaveLength(8)
    await user.click(within(blogs).getByRole('button', { name: 'Healthy & Whole-Food' }))
    expect(within(cards).getAllByRole('button')).toHaveLength(1)

    expect(within(blogs).queryByText(/unsaved/i)).not.toBeInTheDocument()
    await user.click(within(cards).getByRole('button', { name: /Skinnytaste/ }))
    expect(within(blogs).getByText(/unsaved/i)).toBeInTheDocument()
    await user.click(within(blogs).getByRole('button', { name: 'Save Favorite Blogs' }))
    await waitFor(() => expect(within(blogs).queryByText(/unsaved/i)).not.toBeInTheDocument())
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body).toEqual({ preferred_recipe_sites: ['skinnytaste.com'] })
  })

  it('adds and removes favorite food blogs', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: presets }),
      'PATCH /api/v1/households/current': () => ({
        status: 200,
        body: {
          ...baseSession('2030-01-01T00:00:00Z').household,
          preferred_recipe_sites: ['budgetbytes.com'],
        },
      }),
    })
    renderApp('/settings')

    await user.type(await screen.findByLabelText('Favorite food blog domain'), 'BudgetBytes.com')
    await user.click(screen.getByRole('button', { name: 'Add Blog' }))
    expect(screen.getByRole('button', { name: 'Remove budgetbytes.com' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save Favorite Blogs' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    const patch = calls.find((call) => call.route === 'PATCH /api/v1/households/current')
    expect(patch?.body).toMatchObject({ preferred_recipe_sites: ['budgetbytes.com'] })

    await user.click(screen.getByRole('button', { name: 'Remove budgetbytes.com' }))
    expect(screen.queryByRole('button', { name: 'Remove budgetbytes.com' })).not.toBeInTheDocument()
  })
})

describe('UX6-E onboarding draft recovery', () => {
  it('generates distinct family member keys across simulated reloads', async () => {
    vi.resetModules()
    const first = (await import('../components/onboarding/wizardUtils')).newWizardPersonKey()
    vi.resetModules()
    const second = (await import('../components/onboarding/wizardUtils')).newWizardPersonKey()
    expect(second).not.toBe(first)
  })

  it('does not overwrite confirmed allergy data when Household is saved again', async () => {
    const user = userEvent.setup()
    const { routes, state } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await completeHouseholdStep(user)
    await user.click(screen.getByRole('button', { name: /Yes — let's set allergies/ }))
    await user.click(await screen.findByRole('button', { name: 'Alex allergy peanuts' }))
    await user.click(screen.getByRole('button', { name: 'Next: Dinner Tastes' }))
    await screen.findByRole('heading', { name: /What's your overall meal style\?/ })
    expect(state.people[0]?.allergies).toEqual(['peanuts'])

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Who's around the dinner table\?/ })
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })

    const lastRosterPatch = calls.filter((call) => call.route === 'PATCH /api/v1/households/people/p1').at(-1)
    expect(lastRosterPatch?.body).not.toHaveProperty('allergies')
    expect(state.people[0]?.allergies).toEqual(['peanuts'])
  })

  it('reconciles the allergy roster after family members are added or removed', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    renderApp('/onboarding')

    await screen.findByDisplayValue('Alex')
    await user.click(screen.getByRole('button', { name: /Add family member/ }))
    await user.type(await screen.findByPlaceholderText('Family member 2'), 'Emma')
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    await completeAllergyStep(user)

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Who's around the dinner table\?/ })
    await user.click(screen.getByRole('button', { name: /Add family member/ }))
    await user.type(await screen.findByPlaceholderText('Family member 3'), 'Noah')
    await user.click(screen.getByRole('button', { name: 'Remove Emma' }))
    await user.click(screen.getByRole('button', { name: 'Next: Allergies' }))

    await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })
    await user.click(screen.getByRole('button', { name: /Yes — let's set allergies/ }))
    expect(await screen.findByText('Noah')).toBeInTheDocument()
    expect(screen.getByText('Alex')).toBeInTheDocument()
    expect(screen.queryByText('Emma')).not.toBeInTheDocument()
  })

  it('names the active step and slides by direction without disturbing drafts', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 2 }))
    renderApp('/onboarding')

    // A restored draft renders in place: no slide, no focus jump.
    const allergies = await screen.findByRole('heading', { name: 'Any food allergies we should watch out for?' })
    expect(screen.getByText('Step 2 of 5 · Allergies')).toBeInTheDocument()
    expect(allergies).not.toHaveFocus()
    expect(document.querySelector('.sg-step-enter')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: "Who's around the dinner table?" })).toHaveFocus()
    expect(screen.getByText('Step 1 of 5 · Household')).toBeInTheDocument()
    const slide = document.querySelector<HTMLElement>('.sg-step-enter')!
    expect(slide.style.getPropertyValue('--sg-step-x')).toBe('-36px')
    // The sticky footer opts out of the slide.
    expect((await screen.findByRole('button', { name: 'Next: Allergies' })).closest('[data-step-footer]')).toBeInTheDocument()
  })

  it('preserves allergy edits made while the resumed roster is loading', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    let resolvePeople: (result: HandlerResult) => void = () => {}
    routes['GET /api/v1/households/people'] = () => new Promise((resolve) => {
      resolvePeople = resolve
    })
    mockApi(routes)
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({
      step: 2,
      allergies: {
        members: [{ id: 'p1', wizard_key: 'p1', linked_user_id: null, name: 'Alex', role: 'adult', allergies: [], block_household_plan: false, likes: [], dislikes: [] }],
        likesText: {},
        dislikesText: {},
        customAllergies: {},
        kitchenAllergies: '',
        notes: '',
      },
    }))
    renderApp('/onboarding')

    await user.click(await screen.findByRole('button', { name: /Yes — let's set allergies/ }))
    await user.click(await screen.findByRole('button', { name: 'Alex allergy peanuts' }))
    expect(screen.getByRole('button', { name: 'Alex allergy peanuts' })).toHaveAttribute('aria-pressed', 'true')
    resolvePeople({ status: 200, body: [personOut('p1', 'Alex')] })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Alex allergy peanuts' })).toHaveAttribute('aria-pressed', 'true'))
  })

  it('does not persist an empty pre-hydration household draft when leaving the wizard', async () => {
    const { routes } = onboardingApi(baseSession(null))
    let peopleCalls = 0
    routes['GET /api/v1/households/people'] = () => {
      peopleCalls += 1
      if (peopleCalls === 1) return new Promise<HandlerResult>(() => {})
      return { status: 200, body: [] }
    }
    mockApi(routes)
    const first = renderApp('/onboarding')
    await screen.findByRole('heading', { name: /Who's around the dinner table\?/ })
    first.unmount()

    renderApp('/onboarding')
    expect(await screen.findByDisplayValue('Alex')).toBeInTheDocument()
  })

  it('restores Step 3 with recipe URLs and manual meals after a reload', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    const first = renderApp('/onboarding')

    await completeHouseholdStep(user)
    await completeAllergyStep(user)
    await reachBlogsPane(user)
    await user.click(screen.getByRole('button', { name: /Already have specific recipes/ }))
    await user.type(await screen.findByLabelText('Recipe URL'), 'https://example.com/tacos{enter}')
    await user.type(screen.getByLabelText('Manual favorite meals'), 'Beef tacos')
    expect(screen.getByRole('list', { name: 'Added recipe URLs' }).textContent).toContain('https://example.com/tacos')
    first.unmount()

    renderApp('/onboarding')
    expect(await screen.findByRole('heading', { name: /Any food blogs or favorite recipes/ })).toBeInTheDocument()
    expect(screen.getByText('Picked up where you left off.')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Added recipe URLs' }).textContent).toContain('https://example.com/tacos')
    expect(screen.getByLabelText('Manual favorite meals')).toHaveValue('Beef tacos')
  })

  it('clamps an unconfirmed saved Step 5 draft back to the Step 2 allergy gate', async () => {
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 5 }))
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    renderApp('/onboarding')

    expect(await screen.findByRole('heading', { name: /Any food allergies we should watch out for\?/ })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Where do you like to grocery shop\?/ })).not.toBeInTheDocument()
  })

  it('does not import the same favorites again when saving Step 3 after Back', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    const calls = mockApi(routes)
    renderApp('/onboarding')

    await completeHouseholdStep(user)
    await completeAllergyStep(user)
    await reachBlogsPane(user)
    await user.click(screen.getByRole('button', { name: /Already have specific recipes/ }))
    await user.type(await screen.findByLabelText('Recipe URL'), 'https://example.com/tacos{enter}')
    await user.type(screen.getByLabelText('Manual favorite meals'), 'Beef tacos')
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /Any food blogs or favorite recipes/ })
    expect(screen.getByRole('list', { name: 'Added recipe URLs' }).textContent).toContain('https://example.com/tacos')
    expect(screen.getByLabelText('Manual favorite meals')).toHaveValue('Beef tacos')
    await user.click(screen.getByRole('button', { name: /Save & Continue/ }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })

    expect(calls.filter((call) => call.route === 'POST /api/v1/meals/bulk')).toHaveLength(1)
  })

  it('preserves the Step 5 ZIP after Back and Continue', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    renderApp('/onboarding')

    await reachStoresStep(user)
    await user.type(await screen.findByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: /What basics do you already keep on hand\?/ })
    await user.click(screen.getByRole('button', { name: 'Save Staples & Continue' }))

    await screen.findByRole('heading', { name: /Where do you like to grocery shop\?/ })
    expect(screen.getByLabelText('ZIP code')).toHaveValue('04101')
  })

  it('clears the tab-session draft when onboarding completes', async () => {
    const user = userEvent.setup()
    const { routes } = onboardingApi(baseSession(null))
    mockApi(routes)
    renderApp('/onboarding')

    await reachStoresStep(user)
    expect(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1')).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Finish without sample week' }))

    await waitFor(() => expect(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1')).toBeNull())
  })
})

describe('expired session recovery', () => {
  const unauthorized = (detail: string): HandlerResult => ({ status: 401, body: { detail } })

  it('sends an expired session to sign-in with a notice and resumes the draft afterwards', async () => {
    const user = userEvent.setup()
    const session = baseSession('2030-01-01T00:00:00Z')
    const { routes } = onboardingApi(session)
    const cuisines = routes['GET /api/v1/households/cuisines']!
    // Several protected requests expire together; the notice still appears once.
    routes['GET /api/v1/households/cuisines'] = () => unauthorized('Authentication required')
    routes['GET /api/v1/households/schedule'] = () => unauthorized('Authentication required')
    routes['POST /api/v1/auth/login'] = (body) =>
      (body as { password: string }).password === 'right-password' ? { status: 200, body: session } : unauthorized('Invalid email or password')
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3, favoriteMeals: { subStep: 3 } }))
    mockApi(routes)
    const first = renderApp('/onboarding')

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByText('Your session expired — please sign in again.')).toHaveAttribute('role', 'status')
    expect(screen.queryByText(/Could not load cuisines/)).not.toBeInTheDocument()
    expect(window.sessionStorage.getItem('suppergrid:session-expired')).toBeNull()

    await user.type(screen.getByLabelText('Email'), 'alex@example.com')
    await user.type(screen.getByLabelText('Password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')

    routes['GET /api/v1/households/cuisines'] = cuisines
    routes['GET /api/v1/households/schedule'] = () => ({ status: 200, body: [] })
    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'right-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument())
    first.unmount()

    renderApp('/onboarding')
    expect(await screen.findByRole('heading', { name: /Which cuisines & dinner styles/ })).toBeInTheDocument()
  })

  it('shows no expiry notice on a signed-out visit or a wrong password', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /api/v1/auth/me': () => unauthorized('Not authenticated'),
      'POST /api/v1/auth/login': () => unauthorized('Invalid email or password'),
    })
    renderApp('/onboarding')

    await user.type(await screen.findByLabelText('Email'), 'alex@example.com')
    await user.type(screen.getByLabelText('Password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')
    expect(screen.queryByText(/Your session expired/)).not.toBeInTheDocument()
    expect(window.sessionStorage.getItem('suppergrid:session-expired')).toBeNull()
  })
})
