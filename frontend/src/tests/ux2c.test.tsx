import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url?: URL) => { status: number; body?: unknown }

const weekStart = '2030-01-06'

const hannaford: Schemas['StoreOut'] = {
  id: 'store-hannaford',
  name: 'Hannaford',
  chain_slug: 'hannaford',
  cart_integration_type: 'none',
  cart_integration_enabled: false,
  cart_integration_label: 'Manual List + Saved Product Links',
  digital_cart_server_configured: false,
  external_retailer_key: null,
  is_primary_curbside: true,
  supports_flyers: true,
  search_url_template: 'https://www.hannaford.com/search?keyword={query}',
  sort_order: 0,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
}

const aldi: Schemas['StoreOut'] = {
  ...hannaford,
  id: 'store-aldi',
  name: 'Aldi',
  chain_slug: 'aldi',
  is_primary_curbside: false,
}

function session(): Schemas['AuthSessionResponse'] {
  return {
    user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
    role: 'owner',
    allow_third_party_store_logos: true,
    household: {
      id: 'h1',
      appliances: ['oven'],
      name: 'The Smiths',
      zip_code: '04043',
      timezone: 'America/New_York',
      default_dinners_per_week: 5,
      default_new_meal_ratio: 0.35,
      allergies_confirmed_at: '2030-01-01T00:00:00Z',
      allergies: [],
      dislikes: [],
      dietary_notes: null,
      enable_kid_forks: true,
      health_focus: 'balanced',
      nutrition_goals: [],
      complete_meals_with_sides: true,
      show_breakfast_lunch_on_week: true,
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function item(partial: Partial<Schemas['ShoppingListItemOut']>): Schemas['ShoppingListItemOut'] {
  return {
    id: partial.id ?? `item-${partial.canonical_name ?? 'x'}`,
    store_id: hannaford.id,
    store_name: 'Hannaford',
    store_slug: 'hannaford',
    is_primary_curbside: true,
    store_search_url: null,
    canonical_name: 'item',
    display_name: 'Item',
    quantity: null,
    unit: null,
    quantity_display: null,
    category: 'pantry',
    source_type: 'meal',
    source_meal_ids: [],
    source_meal_titles: [],
    deal_badge: null,
    status: 'needed',
    in_pantry: false,
    preferred_product_url: null,
    sort_order: 0,
    ...partial,
  } as Schemas['ShoppingListItemOut']
}

function makeList(items: Schemas['ShoppingListItemOut'][]): Schemas['ShoppingListOut'] {
  const count = (status: string) => items.filter((entry) => entry.status === status).length
  return {
    id: 'list-1',
    meal_plan_id: 'plan-1',
    title: 'Weekly Shopping List',
    week_start_date: weekStart,
    status: 'draft',
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    items,
    counts: {
      needed: count('needed'),
      have_at_home: count('have_at_home'),
      in_cart: count('in_cart'),
      purchased: count('purchased'),
      total: items.length,
    },
  }
}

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
    const route = `${request.method} ${new URL(request.url).pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}`)
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body })
    const result = handler(body, new URL(request.url))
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

describe('UX2-C shopping list page', () => {
  it('filters rows live and keeps saved-product links while dropping search buttons', async () => {
    const user = userEvent.setup()
    const list = makeList([
      item({
        id: 'item-beef',
        canonical_name: 'ground beef',
        display_name: 'Ground beef',
        category: 'meat',
        source_meal_titles: ['Tacos'],
      }),
      item({
        id: 'item-potatoes',
        canonical_name: 'baby potatoes',
        display_name: 'Baby potatoes',
        category: 'produce',
        source_meal_titles: ['Sheet pan chicken'],
      }),
    ])
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: list },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
    })
    renderApp('/shopping')

    expect(await screen.findByText('Ground beef')).toBeInTheDocument()
    expect(screen.getByText('Baby potatoes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh from This Week' })).toBeInTheDocument()
    // no big duplicate Copy List button in the toolbar
    expect(screen.queryByRole('button', { name: 'Copy List' })).not.toBeInTheDocument()
    // no over-engineered include checkboxes
    expect(screen.queryByLabelText(/Include weekly/)).not.toBeInTheDocument()

    // live filter narrows visible rows by name
    await user.type(screen.getByLabelText('Filter items, aisle, or recipe'), 'beef')
    await waitFor(() => expect(screen.queryByText('Baby potatoes')).not.toBeInTheDocument())
    expect(screen.getByText('Ground beef')).toBeInTheDocument()

    // filter matches recipe provenance too
    await user.clear(screen.getByLabelText('Filter items, aisle, or recipe'))
    await user.type(screen.getByLabelText('Filter items, aisle, or recipe'), 'sheet pan')
    await waitFor(() => expect(screen.queryByText('Ground beef')).not.toBeInTheDocument())
    expect(screen.getByText('Baby potatoes')).toBeInTheDocument()

    // a filter with no matches offers a way back
    await user.type(screen.getByLabelText('Filter items, aisle, or recipe'), 'zz')
    expect(await screen.findByText('No items match your filter')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByText('Ground beef')).toBeInTheDocument()
  })

  it('UX6-C: uses a full-row check target and restores dismissed items from the Undo snackbar', async () => {
    const user = userEvent.setup()
    const longName = 'OrganicUnbrokenSuperLongChickenBreastFamilyPack'
    let items = [
      item({
        id: 'item-chicken',
        canonical_name: 'chicken breast',
        display_name: longName,
        category: 'meat',
        store_id: aldi.id,
        store_name: 'Aldi',
        store_slug: 'aldi',
        is_primary_curbside: false,
        quantity_display: '2 lb',
        preferred_product_url: 'https://shop.example.com/chicken',
        preferred_product_label: 'Family pack',
        source_meal_titles: ['SuperLongUnbrokenFamilyDinnerTitle'],
      } as Partial<Schemas['ShoppingListItemOut']>),
    ]
    const currentList = () => makeList(items)
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford, aldi] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: currentList() },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
      'PATCH /api/v1/shopping-lists/list-1/items/item-chicken': (body) => {
        const patch = body as Schemas['ShoppingItemUpdateRequest']
        items = items.map((entry) => ({
          ...entry,
          status: patch.status ?? entry.status,
          store_id: patch.store_id === undefined ? entry.store_id : patch.store_id,
        }))
        return { status: 200, body: items[0] }
      },
    })
    renderApp('/shopping')

    const rowToggle = await screen.findByRole('checkbox', { name: `Check off ${longName}` })
    expect(rowToggle).toHaveClass('min-h-12', 'w-full')
    const descriptionId = rowToggle.getAttribute('aria-describedby')
    expect(descriptionId).toBeTruthy()
    const description = descriptionId ? document.getElementById(descriptionId) : null
    expect(description).toHaveTextContent('2 lb')
    expect(description).toHaveTextContent('SuperLongUnbrokenFamilyDinnerTitle')
    expect(screen.getByRole('link', { name: `Open saved product for ${longName}` })).toHaveClass('min-h-10')
    expect(screen.getByRole('button', { name: `Link saved product for ${longName}` })).toHaveTextContent('Edit link')
    expect(screen.getByRole('combobox', { name: `Store for ${longName}` })).toHaveClass('min-h-10')
    expect(screen.getByRole('button', { name: `Move ${longName} to Hannaford` })).toBeInTheDocument()

    await user.click(screen.getByText(longName))
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: `Check off ${longName}` })).toHaveAttribute('aria-checked', 'true'),
    )
    expect(calls.some((call) => (call.body as { status?: string })?.status === 'purchased')).toBe(true)

    await user.click(screen.getByRole('button', { name: `Dismiss ${longName} (already at home)` }))
    expect(await screen.findByText(`Moved "${longName}" to Already at home.`)).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: `Check off ${longName}` })).not.toBeInTheDocument(),
    )

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: `Check off ${longName}` })).toBeInTheDocument(),
    )
    await waitFor(() => expect(screen.queryByText(`Moved "${longName}" to Already at home.`)).not.toBeInTheDocument())
    expect(calls.some((call) => (call.body as { status?: string })?.status === 'needed')).toBe(true)
  })

  function mockTrip(initial: Schemas['ShoppingListItemOut'][]) {
    const trip = { items: initial }
    const patchItem = (id: string) => (body: unknown) => {
      const patch = body as Schemas['ShoppingItemUpdateRequest']
      trip.items = trip.items.map((entry) => (entry.id === id ? { ...entry, status: patch.status ?? entry.status } : entry))
      return { status: 200, body: trip.items.find((entry) => entry.id === id) }
    }
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford, aldi] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: makeList(trip.items) },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
      ...Object.fromEntries(
        initial.map((entry) => [`PATCH /api/v1/shopping-lists/list-1/items/${entry.id}`, patchItem(entry.id)]),
      ),
    })
    return trip
  }
  const emblem = (storeId: string) => document.getElementById(`store-emblem-${storeId}`)

  it('POLISH-3: whole-trip and store totals ignore Search and Hide Done', async () => {
    const user = userEvent.setup()
    mockTrip([
      item({ id: 'a', display_name: 'Apples' }),
      item({ id: 'b', display_name: 'Beans', status: 'purchased' }),
      item({ id: 'c', display_name: 'Carrots', status: 'in_cart' }),
      item({ id: 'd', display_name: 'Dill', status: 'have_at_home' }),
    ])
    renderApp('/shopping')
    const expectTotals = () => {
      expect(screen.getByText('2 of 3 handled · 1 at home')).toBeInTheDocument()
      expect(screen.getByText('2 / 3')).toBeInTheDocument()
      expect(screen.getByRole('progressbar', { name: 'Trip progress' })).toHaveAttribute('aria-valuenow', '67')
      expect(screen.getByRole('progressbar', { name: 'Hannaford progress' })).toHaveAttribute('aria-valuenow', '67')
    }
    await screen.findByText('Apples')
    expectTotals()
    await user.click(screen.getByLabelText('Hide Done'))
    expect(screen.queryByText('Beans')).not.toBeInTheDocument()
    expectTotals()
    await user.type(screen.getByLabelText('Filter items, aisle, or recipe'), 'apple')
    expectTotals()
  })

  it('POLISH-3: Store complete pulses only for a check-off that empties the store', async () => {
    const user = userEvent.setup()
    const atAldi = { store_id: aldi.id, store_name: 'Aldi', store_slug: 'aldi', is_primary_curbside: false }
    const trip = mockTrip([
      item({ id: 'a', display_name: 'Apples' }),
      item({ id: 'b', display_name: 'Beans', status: 'purchased' }),
      item({ id: 'c', display_name: 'Carrots', status: 'purchased', ...atAldi }),
      item({ id: 'd', display_name: 'Dates', ...atAldi, store_id: 'store-other', store_name: 'Other' }),
    ])
    renderApp('/shopping')

    // Aldi was already finished on load: badge, no pulse.
    expect(await screen.findByText('Store complete')).toBeInTheDocument()
    expect(emblem(aldi.id)).not.toHaveClass('sg-emblem-pulse')

    // Under Hide Done the finished store keeps its header and cue.
    await user.click(screen.getByLabelText('Hide Done'))
    await user.click(screen.getByRole('checkbox', { name: 'Check off Apples' }))
    await waitFor(() => expect(emblem(hannaford.id)).toHaveClass('sg-emblem-pulse'))
    expect(screen.getAllByText('Store complete')).toHaveLength(2)
    const copyIn = (region: string) => within(screen.getByRole('region', { name: region })).getByRole('button', { name: 'Copy Store List' })
    expect(copyIn('Hannaford items')).toBeDisabled()
    expect(copyIn('Other items')).toBeEnabled()

    // Filtering the header away and back does not replay it.
    await user.type(screen.getByLabelText('Filter items, aisle, or recipe'), 'dates')
    expect(emblem(hannaford.id)).toBeNull()
    await user.clear(screen.getByLabelText('Filter items, aisle, or recipe'))
    expect(emblem(hannaford.id)).not.toHaveClass('sg-emblem-pulse')

    // Another shopper finishing a store arrives through a refetch: badge, no pulse.
    trip.items = trip.items.map((entry) => ({ ...entry, status: entry.id === 'a' ? 'needed' : 'purchased' }) as typeof entry)
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Other progress' })).toHaveAttribute('aria-valuenow', '100'))
    expect(emblem('store-other')).not.toHaveClass('sg-emblem-pulse')
    focusManager.setFocused(undefined)
  })
})

describe('UX2-C staples page', () => {
  it('omits cadence/group controls in quick-add and edit forms', async () => {
    const user = userEvent.setup()
    const staples = [stapleOut({})]
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
      'GET /api/v1/staples': () => ({ status: 200, body: staples }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
    })
    renderApp('/staples')

    expect(await screen.findByText('Milk')).toBeInTheDocument()

    // quick add: no cadence or group selects
    const quickAdd = screen.getByLabelText('Staple name').closest('form')!
    expect(within(quickAdd).queryByLabelText('Cadence')).not.toBeInTheDocument()
    expect(within(quickAdd).queryByLabelText('Group')).not.toBeInTheDocument()

    // edit form: no cadence or group selects; saved product url offered instead of notes
    await user.click(screen.getByRole('button', { name: 'Edit Milk' }))
    const milkRow = screen.getByText('Milk').closest('li')!
    expect(within(milkRow).queryByLabelText('Cadence')).not.toBeInTheDocument()
    expect(within(milkRow).queryByLabelText('Group')).not.toBeInTheDocument()
    expect(within(milkRow).queryByLabelText('Notes')).not.toBeInTheDocument()
    expect(within(milkRow).getByLabelText(/Saved Product URL/)).toBeInTheDocument()

    // explicit action button instead of toggle slider
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Milk is on the next list; click to remove' })).toBeInTheDocument()
  })
})
