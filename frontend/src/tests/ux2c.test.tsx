import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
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
