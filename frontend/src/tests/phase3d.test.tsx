import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url: URL) => { status: number; body?: unknown }

const session: Schemas['AuthSessionResponse'] = {
  user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
  role: 'owner',
  allow_third_party_store_logos: true,
  household: {
    id: 'h1',
    appliances: ['oven', 'stovetop', 'sheet_pan', 'microwave'],
    name: 'The Smiths',
    zip_code: '04101',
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

function storeOut(overrides: Partial<Schemas['StoreOut']>): Schemas['StoreOut'] {
  return {
    id: 'store-1',
    name: 'Store',
    chain_slug: 'custom',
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
    ...overrides,
  }
}

const aldi = storeOut({
  id: 'store-aldi',
  name: 'Aldi',
  chain_slug: 'aldi',
  cart_integration_type: 'instacart_idp',
  cart_integration_enabled: true,
  cart_integration_label: 'Digital Cart via Instacart (Curbside & Delivery)',
  digital_cart_server_configured: true,
})
const hannaford = storeOut({
  id: 'store-hannaford',
  name: 'Hannaford',
  chain_slug: 'hannaford',
  cart_integration_label: 'Manual List + Saved Product Links (Hannaford To Go API not open)',
})

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}`)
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

function item(overrides: Partial<Schemas['ShoppingListItemOut']>): Schemas['ShoppingListItemOut'] {
  return {
    id: 'item-1',
    store_id: aldi.id,
    store_name: 'Aldi',
    store_slug: 'aldi',
    is_primary_curbside: false,
    store_search_url: null,
    canonical_name: 'ground beef',
    display_name: 'Ground beef',
    quantity: 1,
    unit: 'lb',
    quantity_display: '1 lb',
    category: 'meat',
    source_type: 'manual',
    source_meal_ids: [],
    source_meal_titles: [],
    source_routine_titles: [],
    deal_badge: null,
    status: 'needed',
    in_pantry: false,
    preferred_product_url: null,
    preferred_product_label: null,
    sort_order: 0,
    ...overrides,
  }
}

describe('phase 3d store capability transparency', () => {
  it('settings shows capability pills and toggles digital cart on Aldi', async () => {
    const user = userEvent.setup()
    let stores = [aldi, hannaford]
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
      'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready' } }),
      'GET /api/v1/households/appliances/catalog': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/schedule': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/people': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: stores }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/companion-tokens': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
      'GET /api/v1/product-links': () => ({ status: 200, body: [] }),
      'PATCH /api/v1/households/stores/store-aldi': (body) => {
        const patch = body as { cart_integration_enabled: boolean }
        stores = [{ ...aldi, cart_integration_enabled: patch.cart_integration_enabled }, hannaford]
        return { status: 200, body: stores[0] }
      },
    })

    renderApp('/settings')
    const aldiRow = (await screen.findByText('Aldi')).closest('li')!
    const hannafordRow = (await screen.findByText('Hannaford')).closest('li')!
    expect(within(aldiRow).getByText('Digital Cart Supported')).toBeInTheDocument()
    expect(within(hannafordRow).getByText('Manual List + Saved Links')).toBeInTheDocument()

    const toggle = within(aldiRow).getByLabelText('Digital Cart for Aldi')
    expect(toggle).toBeChecked()
    await user.click(toggle)
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PATCH /api/v1/households/stores/store-aldi' &&
            (call.body as { cart_integration_enabled?: boolean }).cart_integration_enabled === false,
        ),
      ).toBe(true),
    )
  })

  it('shopping shows Add to Instacart Cart only for supported stores and renders returned link', async () => {
    const user = userEvent.setup()
    const items = [
      item({ id: 'item-aldi' }),
      item({
        id: 'item-hannaford',
        store_id: hannaford.id,
        store_name: 'Hannaford',
        store_slug: 'hannaford',
        canonical_name: 'paper towels',
        display_name: 'Paper towels',
        category: 'household',
      }),
    ]
    const shoppingList: Schemas['ShoppingListOut'] = {
      id: 'list-1',
      meal_plan_id: null,
      title: 'Weekly Shopping List',
      week_start_date: '2030-01-06',
      status: 'draft',
      created_at: '2030-01-01T00:00:00Z',
      updated_at: '2030-01-01T00:00:00Z',
      items,
      counts: { needed: 2, have_at_home: 0, in_cart: 0, purchased: 0, total: 2 },
    }
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [aldi, hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', shopping_list: shoppingList },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', plan: null },
      }),
      'POST /api/v1/shopping-lists/list-1/digital-cart-link': () => ({
        status: 200,
        body: {
          provider: 'instacart_idp',
          store_id: aldi.id,
          store_name: 'Aldi',
          cart_url: 'https://www.instacart.com/store/shopping_list/test-cart',
          item_count: 1,
          cached: false,
        },
      }),
    })

    renderApp('/shopping')
    const aldiSection = await screen.findByLabelText('Aldi items')
    const hannafordSection = await screen.findByLabelText('Hannaford items')
    expect(within(aldiSection).getByText('Digital Cart')).toBeInTheDocument()
    expect(within(hannafordSection).getByText('Manual & Saved Links')).toBeInTheDocument()
    expect(within(hannafordSection).queryByRole('button', { name: /Instacart/ })).not.toBeInTheDocument()

    await user.click(within(aldiSection).getByRole('button', { name: 'Add to Instacart Cart' }))
    const link = await within(aldiSection).findByRole('link', { name: /Cart link ready — Open Instacart/ })
    expect(link).toHaveAttribute('href', 'https://www.instacart.com/store/shopping_list/test-cart')
    expect(link).toHaveAttribute('target', '_blank')
    expect(within(aldiSection).getByRole('button', { name: 'Update Instacart Cart' })).toBeInTheDocument()
    expect(calls.find((call) => call.route === 'POST /api/v1/shopping-lists/list-1/digital-cart-link')?.body).toEqual({
      store_id: aldi.id,
      include_in_cart: false,
      force_refresh: false,
    })
  })
})
