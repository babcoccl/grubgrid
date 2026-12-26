import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url: URL) => { status: number; body?: unknown }

type Deal = Schemas['StoreDealOut']

const session = (zip: string | null = '04043'): Schemas['AuthSessionResponse'] => ({
  user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
  role: 'owner',
  allow_third_party_store_logos: true,
  household: {
    id: 'h1',
    appliances: ['oven', 'stovetop', 'sheet_pan', 'microwave'],
    name: 'The Smiths',
    zip_code: zip,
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
})

const hannaford: Schemas['StoreOut'] = {
  id: 's1',
  name: 'Hannaford',
  chain_slug: 'hannaford',
  cart_integration_type: 'none',
  cart_integration_enabled: false,
  cart_integration_label: 'Manual List + Saved Product Links (Hannaford To Go API not open)',
  digital_cart_server_configured: false,
  external_retailer_key: null,
  is_primary_curbside: true,
  supports_flyers: true,
  search_url_template: null,
  sort_order: 0,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
}
const aldi: Schemas['StoreOut'] = {
  ...hannaford,
  id: 's2',
  name: 'Aldi',
  chain_slug: 'aldi',
  cart_integration_type: 'instacart_idp',
  cart_integration_enabled: true,
  cart_integration_label: 'Digital Cart via Instacart (Curbside & Delivery)',
  digital_cart_server_configured: true,
}

function dealOut(overrides: Partial<Deal>): Deal {
  return {
    id: 'd1',
    store_id: 's1',
    store_name: 'Hannaford',
    store_slug: 'hannaford',
    week_start_date: '2030-01-05',
    valid_through: null,
    item_name: 'Chicken thighs',
    normalized_ingredient: 'chicken thighs',
    sale_price_text: '$1.99/lb',
    category: 'meat',
    source_adapter: 'flipp',
    is_featured: false,
    created_at: '2030-01-05T00:00:00Z',
    updated_at: '2030-01-05T00:00:00Z',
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

function dealsRoutes(getDeals: () => Deal[], extra: Record<string, Handler> = {}) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
    'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford, aldi] }),
    'GET /api/v1/shopping-lists/current': () => ({
      status: 200,
      body: { week_start_date: '2030-01-05', shopping_list: null },
    }),
    'GET /api/v1/deals': () => ({
      status: 200,
      body: {
        week_start_date: '2030-01-05',
        deals: getDeals(),
        last_refreshed_at: '2030-01-05T08:00:00Z',
      },
    }),
    ...extra,
  }
}

describe('weekly deals page', () => {
  it('refreshes flyers and displays deals with store badges', async () => {
    const user = userEvent.setup()
    let deals: Deal[] = []
    const calls = mockApi(
      dealsRoutes(() => deals, {
        'POST /api/v1/deals/refresh': () => {
          deals = [dealOut({}), dealOut({ id: 'd2', item_name: 'Broccoli crowns', category: 'produce', sale_price_text: '2/$4.00' })]
          return {
            status: 200,
            body: {
              week_start_date: '2030-01-05',
              refreshed_count: 1,
              cached_count: 0,
              deals_stored: 2,
              warnings: [],
            },
          }
        },
      }),
    )
    renderApp('/deals')
    expect(await screen.findByText('No deals yet this week')).toBeInTheDocument()
    expect(screen.queryByText(/Import Flyer Text/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Add Deal/).length).toBeGreaterThan(0)

    await user.click(screen.getAllByRole('button', { name: /Refresh Flyers/ })[0]!)
    expect(await screen.findByText('Chicken thighs')).toBeInTheDocument()
    expect(screen.getByText('Broccoli crowns')).toBeInTheDocument()
    expect(screen.getAllByText('Hannaford').length).toBeGreaterThan(0)
    expect(screen.getByText('$1.99/lb')).toBeInTheDocument()
    expect(calls.some((c) => c.route === 'POST /api/v1/deals/refresh')).toBe(true)
    const refreshCall = calls.find((c) => c.route === 'POST /api/v1/deals/refresh')
    expect((refreshCall?.body as { force: boolean }).force).toBe(true)
  })

  it('renders a lazy photo for deals with image URLs', async () => {
    mockApi(
      dealsRoutes(() => [
        dealOut({
          id: 'd-image',
          item_name: 'Chicken breast',
          image_url: 'https://images.example.com/chicken.jpg',
        }),
      ]),
    )
    renderApp('/deals')

    await screen.findByText('Chicken breast')
    const image = document.querySelector('img[src="https://images.example.com/chicken.jpg"]')
    expect(image).toHaveClass('h-full', 'w-full', 'object-contain')
    expect(image).toHaveAttribute('loading', 'lazy')
  })


  it('uses a styled category fallback tile for missing or broken deal photos', async () => {
    mockApi(
      dealsRoutes(() => [
        dealOut({ id: 'd-no-photo', item_name: 'Broccoli crowns', category: 'produce', image_url: null }),
        dealOut({
          id: 'd-broken-photo',
          item_name: 'Chicken breast',
          category: 'meat',
          image_url: 'https://images.example.com/broken.jpg',
        }),
      ]),
    )
    renderApp('/deals')

    expect(await screen.findByText('Broccoli crowns')).toBeInTheDocument()
    expect(document.querySelector('img[alt="Broccoli crowns"]')).not.toBeInTheDocument()
    expect(screen.getAllByText('Produce').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Meat & Seafood').length).toBeGreaterThan(0)

    const broken = document.querySelector('img[src="https://images.example.com/broken.jpg"]')
    expect(broken).toBeInTheDocument()
    fireEvent.error(broken!)
    await waitFor(() =>
      expect(document.querySelector('img[src="https://images.example.com/broken.jpg"]')).not.toBeInTheDocument(),
    )
  })

  it('shows Title Case labels in the category filter', async () => {
    mockApi(dealsRoutes(() => []))
    renderApp('/deals')

    const filter = await screen.findByLabelText('Filter by category')
    expect(filter).toHaveTextContent('Meat & Seafood')
    expect(filter).toHaveTextContent('Dairy & Eggs')
    expect(filter).not.toHaveTextContent('meat')
  })

  it('UX6-C: summarizes active filters and clears them in one tap', async () => {
    const user = userEvent.setup()
    mockApi(dealsRoutes(() => [dealOut({})]))
    renderApp('/deals')

    await user.click(await screen.findByRole('button', { name: 'Aldi' }))
    expect(screen.getByText(/Showing filtered deals: Store: Aldi/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.queryByText(/Showing filtered deals:/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Chicken thighs to shopping list' })).toHaveClass('min-h-10')
  })

  it('UX2-C: declutters header and tiles, and adds deals to the list in one click', async () => {
    const user = userEvent.setup()
    let onList = false
    const deals = [dealOut({})]
    const calls = mockApi(
      dealsRoutes(() => deals, {
        'GET /api/v1/shopping-lists/current': () => ({
          status: 200,
          body: {
            week_start_date: '2030-01-05',
            shopping_list: onList
              ? {
                  id: 'list-1',
                  meal_plan_id: null,
                  title: 'Weekly Shopping List',
                  week_start_date: '2030-01-05',
                  status: 'draft',
                  created_at: '2030-01-05T00:00:00Z',
                  updated_at: '2030-01-05T00:00:00Z',
                  items: [
                    {
                      id: 'item-1',
                      store_id: 's1',
                      store_name: 'Hannaford',
                      store_slug: 'hannaford',
                      is_primary_curbside: true,
                      store_search_url: null,
                      canonical_name: 'chicken thighs',
                      display_name: 'Chicken thighs',
                      quantity: null,
                      unit: null,
                      quantity_display: null,
                      category: 'meat',
                      source_type: 'manual',
                      source_meal_ids: [],
                      source_meal_titles: [],
                      source_routine_titles: [],
                      deal_badge: 'Hannaford $1.99/lb',
                      status: 'needed',
                      in_pantry: false,
                      preferred_product_url: null,
                      preferred_product_label: null,
                      sort_order: 0,
                    },
                  ],
                  counts: { needed: 1, have_at_home: 0, in_cart: 0, purchased: 0, total: 1 },
                }
              : null,
          },
        }),
        'POST /api/v1/deals/d1/add-to-list': () => {
          onList = true
          return { status: 201, body: {} }
        },
      }),
    )
    renderApp('/deals')
    expect(await screen.findByText('Chicken thighs')).toBeInTheDocument()

    // header has no Import Flyer Text; tile has no Flipp pill and no delete icon for synced deals
    expect(screen.queryByRole('button', { name: /Import Flyer Text/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Flipp')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Chicken thighs' })).not.toBeInTheDocument()

    // search placeholder widened
    expect(screen.getByLabelText('Search deals')).toHaveAttribute(
      'placeholder',
      'Search item, category, or store…',
    )

    // 1-click add to list flips to On List
    const add = screen.getByRole('button', { name: 'Add Chicken thighs to shopping list' })
    expect(add).toHaveTextContent(/^Add to List$/)
    expect(screen.getAllByText('Meat & Seafood', { selector: 'li *' })).toHaveLength(1)
    await user.click(add)
    expect(calls.some((c) => c.route === 'POST /api/v1/deals/d1/add-to-list')).toBe(true)
    expect(await screen.findByLabelText('Chicken thighs is on the shopping list')).toBe(add)
    expect(add).toHaveTextContent(/^On List$/)
    expect(add).toHaveFocus()
    await user.click(add)
    expect(calls.filter((c) => c.route === 'POST /api/v1/deals/d1/add-to-list')).toHaveLength(1)
  })

  it('adds, stars, filters, and deletes a manual deal', async () => {
    const user = userEvent.setup()
    let deals: Deal[] = []
    const calls: { route: string; body: unknown }[] = []
    // openapi-fetch builds concrete paths, so register patch/delete per id dynamically:
    vi.mocked(fetch).mockImplementation(async (input) => {
      const request = input as Request
      const url = new URL(request.url)
      if (request.method === 'PATCH' && url.pathname.startsWith('/api/v1/deals/')) {
        const id = url.pathname.split('/').pop()!
        const patch = (await request.json()) as { is_featured?: boolean }
        deals = deals.map((d) => (d.id === id ? { ...d, is_featured: patch.is_featured ?? d.is_featured } : d))
        return new Response(JSON.stringify(deals.find((d) => d.id === id)), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (request.method === 'DELETE' && url.pathname.startsWith('/api/v1/deals/')) {
        const id = url.pathname.split('/').pop()!
        deals = deals.filter((d) => d.id !== id)
        return new Response(null, { status: 204 })
      }
      const route = `${request.method} ${url.pathname}`
      const handler = {
        'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
        'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford, aldi] }),
        'GET /api/v1/shopping-lists/current': () => ({
          status: 200,
          body: { week_start_date: '2030-01-05', shopping_list: null },
        }),
        'GET /api/v1/deals': (_b: unknown, u: URL) => {
          let result = deals
          const storeId = u.searchParams.get('store_id')
          if (storeId) result = result.filter((d) => d.store_id === storeId)
          if (u.searchParams.get('featured_only') === 'true') result = result.filter((d) => d.is_featured)
          return { status: 200, body: { week_start_date: '2030-01-05', deals: result, last_refreshed_at: null } }
        },
      }[route] as Handler | undefined
      if (route === 'POST /api/v1/deals') {
        const input = (await request.json()) as { item_name: string; sale_price_text: string; category: string }
        calls.push({ route, body: input })
        const created = dealOut({
          id: `d${deals.length + 10}`,
          item_name: input.item_name,
          sale_price_text: input.sale_price_text,
          category: input.category,
          source_adapter: 'manual',
        })
        deals = [...deals, created]
        return new Response(JSON.stringify(created), { status: 201, headers: { 'Content-Type': 'application/json' } })
      }
      if (!handler) throw new Error(`Unmocked API call: ${route}${url.search}`)
      const result = handler(undefined, url)
      return new Response(JSON.stringify(result.body), { status: result.status, headers: { 'Content-Type': 'application/json' } })
    })

    renderApp('/deals')
    await screen.findByText('No deals yet this week')

    // quick add is collapsed until Add Deal opens it
    expect(screen.queryByLabelText('Item')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add Deal' }))
    expect(screen.getByLabelText('Item')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Item'), 'Pork chops')
    await user.type(screen.getByLabelText('Price'), '$2.99/lb')
    await user.click(within(screen.getByLabelText('Quick add deal')).getByRole('button', { name: 'Add Deal' }))
    expect(await screen.findByText('Pork chops')).toBeInTheDocument()
    expect(screen.getByText('Manual')).toBeInTheDocument()
    expect(calls.some((c) => c.route === 'POST /api/v1/deals')).toBe(true)

    // star it
    await user.click(screen.getByRole('button', { name: 'Star Pork chops' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Unstar Pork chops' })).toBeInTheDocument(),
    )

    // starred-only filter
    await user.click(screen.getByRole('button', { name: /Starred Only/ }))
    expect(await screen.findByText('Pork chops')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Starred Only/ }))

    // store filter chip for Aldi shows nothing
    await user.click(screen.getByRole('button', { name: 'Aldi' }))
    const noMatches = (await screen.findByText('No deals match your filters')).closest('section')!
    await user.click(within(noMatches).getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByText('Pork chops')).toBeInTheDocument()

    // delete
    await user.click(screen.getByRole('button', { name: 'Delete Pork chops' }))
    await waitFor(() => expect(screen.queryByText('Pork chops')).not.toBeInTheDocument())
  })


  it('disables Add Deal when no household store exists', async () => {
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-05', shopping_list: null },
      }),
      'GET /api/v1/deals': () => ({
        status: 200,
        body: { week_start_date: '2030-01-05', deals: [], last_refreshed_at: null },
      }),
    })
    renderApp('/deals')

    expect(await screen.findByRole('button', { name: 'Add Deal' })).toBeDisabled()
  })

  it('shows a settings prompt when the household has no zip code', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const request = input as Request
      const url = new URL(request.url)
      const route = `${request.method} ${url.pathname}`
      const bodies: Record<string, unknown> = {
        'GET /api/v1/auth/me': session(null),
        'GET /api/v1/households/stores': [hannaford],
        'GET /api/v1/shopping-lists/current': { week_start_date: '2030-01-05', shopping_list: null },
        'GET /api/v1/deals': { week_start_date: '2030-01-05', deals: [], last_refreshed_at: null },
      }
      if (!(route in bodies)) throw new Error(`Unmocked API call: ${route}`)
      return new Response(JSON.stringify(bodies[route]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    renderApp('/deals')
    expect(await screen.findByText(/Set your household ZIP code/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '/settings')
    expect(await screen.findByRole('link', { name: 'Finish flyer setup' })).toHaveAttribute('href', '/settings')
  })
})
