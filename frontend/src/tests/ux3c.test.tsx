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
const hannaford = {
  id: 'store-hannaford',
  name: 'Hannaford',
  chain_slug: 'hannaford',
  cart_integration_type: 'none',
  cart_integration_enabled: false,
  cart_integration_label: null,
  digital_cart_server_configured: false,
  external_retailer_key: null,
  is_primary_curbside: true,
  supports_flyers: true,
  search_url_template: null,
  sort_order: 0,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
}
const shaws = {
  ...hannaford,
  id: 'store-shaws',
  name: "Shaw's",
  chain_slug: 'shaws',
  is_primary_curbside: false,
  sort_order: 1,
}

function session(): Schemas['AuthSessionResponse'] {
  return {
    user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
    role: 'owner',
    allow_third_party_store_logos: true,
    household: {
      id: 'h1',
      appliances: [],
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
    store_id: null,
    store_name: null,
    store_slug: null,
    is_primary_curbside: false,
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

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown; url?: string }[] = []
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

describe('UX3-C move to primary store controls', () => {
  function setupList() {
    const eggs = item({
      canonical_name: 'eggs',
      display_name: 'Eggs',
      store_id: hannaford.id,
      store_name: 'Hannaford',
      store_slug: 'hannaford',
      is_primary_curbside: true,
    })
    const pork = item({
      id: 'item-pork',
      canonical_name: 'bone-in pork chops',
      display_name: 'Bone-in pork chops',
      store_id: shaws.id,
      store_name: "Shaw's",
      store_slug: 'shaws',
      is_primary_curbside: false,
      deal_badge: "Shaw's $2.99/lb",
    })
    const list = makeList([eggs, pork])
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford, shaws] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: list },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: null },
      }),
      'PATCH /api/v1/shopping-lists/list-1/items/item-pork': () => ({
        status: 200,
        body: pork,
      }),
      'POST /api/v1/shopping-lists/list-1/move-store-items': () => ({ status: 200, body: list }),
    })
    return calls
  }

  it('shows per-item and move-all controls on secondary stores only', async () => {
    setupList()
    renderApp('/shopping')

    // secondary store section renders both controls
    expect(await screen.findByLabelText('Move Bone-in pork chops to Hannaford')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Move all to Hannaford' })).toBeInTheDocument()

    // primary store section renders neither control for its own items
    expect(screen.queryByLabelText('Move Eggs to Hannaford')).not.toBeInTheDocument()
    const hannafordSection = screen.getByLabelText('Hannaford items')
    expect(
      within(hannafordSection).queryByRole('button', { name: 'Move all to Hannaford' }),
    ).not.toBeInTheDocument()
  })

  it('per-item quick move PATCHes the item store_id to the primary store', async () => {
    const user = userEvent.setup()
    const calls = setupList()
    renderApp('/shopping')

    await user.click(await screen.findByLabelText('Move Bone-in pork chops to Hannaford'))
    await waitFor(() => {
      const call = calls.find((entry) => entry.route.startsWith('PATCH /api/v1/shopping-lists'))
      expect(call).toBeDefined()
      expect((call?.body as { store_id?: string }).store_id).toBe(hannaford.id)
    })
  })

  it('move-all button POSTs to move-store-items with the store pair', async () => {
    const user = userEvent.setup()
    const calls = setupList()
    renderApp('/shopping')

    await user.click(await screen.findByRole('button', { name: 'Move all to Hannaford' }))
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.route === 'POST /api/v1/shopping-lists/list-1/move-store-items',
      )
      expect(call).toBeDefined()
      expect((call?.body as { from_store_id?: string }).from_store_id).toBe(shaws.id)
      expect((call?.body as { to_store_id?: string }).to_store_id).toBe(hannaford.id)
    })
  })
})
