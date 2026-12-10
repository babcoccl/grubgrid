import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url: URL) => { status: number; body?: unknown }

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
    enable_kid_forks: true,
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
    const result = handler(body, url)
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
})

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
  it('shows an error banner and retries failed option loading', async () => {
    const user = userEvent.setup()
    let presetFailures = 1
    const calls = mockApi({
      ...commonRoutes(baseSession(null)),
      'GET /api/v1/households/store-presets': () =>
        presetFailures-- > 0
          ? { status: 500, body: { detail: 'Store presets unavailable' } }
          : { status: 200, body: presets },
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
    })
    renderApp('/onboarding')

    expect(await screen.findByText(/Could not load onboarding options/)).toHaveTextContent(
      'Store presets unavailable',
    )
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('button', { name: 'Hannaford' })).toBeInTheDocument()
    expect(
      calls.filter((call) => call.route === 'GET /api/v1/households/store-presets'),
    ).toHaveLength(2)
  })

  it('does not save the hidden Hannaford default when ZIP discovery omits it', async () => {
    const user = userEvent.setup()
    const session = baseSession(null, { zip_code: '97201' })
    const calls = mockApi({
      ...commonRoutes(session),
      'GET /api/v1/households/stores/discover': () => ({ status: 200, body: [presets[1]] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: presets }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
      'PATCH /api/v1/households/current': () => ({ status: 200, body: session.household }),
      'POST /api/v1/households/stores/bulk': (body) => ({
        status: 201,
        body: {
          stores: [],
          created_count: (body as { stores: unknown[] }).stores.length,
          skipped_count: 0,
        },
      }),
    })
    renderApp('/onboarding')

    await user.click(await screen.findByRole('button', { name: /Aldi/ }))
    expect(screen.queryByRole('button', { name: /Hannaford/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Next: Allergies/ }))

    await waitFor(() => expect(calls.some((call) => call.route === 'POST /api/v1/households/stores/bulk')).toBe(true))
    const bulk = calls.find((call) => call.route === 'POST /api/v1/households/stores/bulk')
    const stores = (bulk?.body as { stores: { name: string }[] }).stores
    expect(stores.map((store) => store.name)).toEqual(['Aldi'])
  })

  it('walks through the 5-step wizard and always lands on This Week', async () => {
    const user = userEvent.setup()
    let session = baseSession(null)
    let staples: Schemas['StapleOut'][] = []
    const hannaford = { ...storeOut('s1', 'hannaford', 'Hannaford'), is_primary_curbside: true }
    const aldi = storeOut('s2', 'aldi', 'Aldi')
    const calls = mockApi({
      ...commonRoutes(session),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: presets }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford, aldi] }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: starterPack }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', plan: null },
      }),
      'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
      'PATCH /api/v1/households/current': (body) => {
        const patch = body as Record<string, unknown>
        session = {
          ...session,
          household: {
            ...session.household,
            zip_code: (patch.zip_code as string) ?? session.household.zip_code,
            allergies: (patch.allergies as string[]) ?? session.household.allergies,
            dislikes: (patch.dislikes as string[]) ?? session.household.dislikes,
            allergies_confirmed_at: patch.confirm_allergies
              ? '2030-01-01T00:00:00Z'
              : session.household.allergies_confirmed_at,
          },
        }
        return { status: 200, body: session.household }
      },
      'POST /api/v1/households/stores/bulk': () => ({
        status: 201,
        body: { stores: [hannaford, aldi], created_count: 2, skipped_count: 0 },
      }),
      'POST /api/v1/staples/bulk': (body) => {
        const items = (body as { items: { display_name: string; default_store_id: string | null }[] }).items
        staples = items.map((item, index) =>
          stapleOut({ id: `st${index}`, display_name: item.display_name }),
        )
        return { status: 201, body: { created: staples, skipped_count: 0 } }
      },
      'POST /api/v1/meals/bulk': () => ({
        status: 201,
        body: { created_count: 1, skipped_count: 0, meals: [] },
      }),
    })

    renderApp('/onboarding')

    // Step 1: enter ZIP, toggle Aldi tile, advance
    await user.type(await screen.findByLabelText('ZIP code'), '04101')
    await user.click(screen.getByRole('button', { name: /Aldi/ }))
    await user.click(screen.getByRole('button', { name: /Next: Allergies/ }))
    expect(calls.find((c) => c.route === 'PATCH /api/v1/households/current')?.body).toMatchObject({
      zip_code: '04101',
    })

    // Step 2: no known allergies -> advances to Preferences
    await user.click(await screen.findByRole('button', { name: /No known allergies/ }))
    await waitFor(() =>
      expect(screen.getByText(/Food preferences & weekly rhythm/)).toBeInTheDocument(),
    )

    // Step 3: skip preferences -> advances to Staples
    await user.click(screen.getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.getByText(/Quick-pick family staples/)).toBeInTheDocument())

    // Step 4: check Milk, override its store to Aldi, add freeform Bananas
    await user.click(screen.getByRole('checkbox', { name: 'Milk' }))
    await user.selectOptions(screen.getByLabelText('Store for Milk'), 's2')
    await user.type(screen.getByLabelText('Add custom staple'), 'Bananas')
    await user.click(screen.getByRole('button', { name: /^Add$/ }))
    await user.click(screen.getByRole('button', { name: /Save Staples & Continue/ }))
    await waitFor(() => expect(calls.some((c) => c.route === 'POST /api/v1/staples/bulk')).toBe(true))
    const staplesBulk = calls.find((c) => c.route === 'POST /api/v1/staples/bulk')
    const items = (staplesBulk?.body as { items: { display_name: string; default_store_id: string | null }[] }).items
    expect(items).toHaveLength(2)
    expect(items.find((i) => i.display_name === 'Milk')?.default_store_id).toBe('s2')
    expect(items.find((i) => i.display_name === 'Bananas')?.default_store_id).toBe('s1')

    // Step 5: inspiration chip + finish lands on This Week, never /staples
    await waitFor(() => expect(screen.getByText(/Add a few favorite dinners/)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Beef tacos' }))
    await user.click(screen.getByRole('button', { name: /Add Dinners & Plan My Week/ }))
    const mealsBulk = calls.find((c) => c.route === 'POST /api/v1/meals/bulk')
    expect(mealsBulk?.body).toMatchObject({ auto_enrich: true, entries: ['Beef tacos'] })
    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
  })

  it('shows and dismisses the quick-start banner on This Week', async () => {
    const user = userEvent.setup()
    window.localStorage.removeItem('suppergrid-quickstart-dismissed')
    mockApi({
      ...commonRoutes(baseSession('2030-01-01T00:00:00Z')),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', plan: null },
      }),
      'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
    })
    renderApp('/')
    expect(await screen.findByText('Ready to plan your first week')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dismiss quick start' }))
    expect(screen.queryByText('Ready to plan your first week')).not.toBeInTheDocument()
    expect(window.localStorage.getItem('suppergrid-quickstart-dismissed')).toBe('1')
  })

})

describe('staples page', () => {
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
    expect(screen.getByText('budgetbytes.com')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save Favorite Blogs' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    const patch = calls.find((call) => call.route === 'PATCH /api/v1/households/current')
    expect(patch?.body).toMatchObject({ preferred_recipe_sites: ['budgetbytes.com'] })

    await user.click(screen.getByRole('button', { name: 'Remove budgetbytes.com' }))
    expect(screen.queryByText('budgetbytes.com')).not.toBeInTheDocument()
  })
})
