import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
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
  cart_integration_label: 'Manual List + Saved Product Links (Hannaford To Go API not open)',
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
      appliances: ['oven', 'stovetop', 'sheet_pan', 'microwave'],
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
    id: partial.id ?? 'item-1',
    store_id: hannaford.id,
    store_name: 'Hannaford',
    store_slug: 'hannaford',
    is_primary_curbside: true,
    store_search_url: 'https://www.hannaford.com/search?keyword=x',
    canonical_name: 'baby potatoes',
    display_name: 'Baby potatoes',
    quantity: null,
    unit: null,
    quantity_display: null,
    category: 'produce',
    source_type: 'meal',
    source_meal_ids: [],
    source_meal_titles: [],
    deal_badge: null,
    status: 'needed',
    in_pantry: false,
    preferred_product_url: null,
    preferred_product_label: null,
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
  const calls: { route: string; body: unknown; url: string }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const parsed = new URL(request.url)
    const route = `${request.method} ${parsed.pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}`)
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body, url: `${route}${parsed.search}` })
    const result = handler(body, parsed)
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

describe('shopping page product memory', () => {
  it('shows the saved product star link with label and submits the inline link form', async () => {
    const user = userEvent.setup()
    const linked = item({
      preferred_product_url: 'https://www.hannaford.com/product/little-duos/123',
      preferred_product_label: 'Little Potato Co. Little Duos 3 lb Bag',
    })
    const unlinked = item({ id: 'item-2', canonical_name: 'peanut butter', display_name: 'Peanut butter' })
    let items = [linked, unlinked]
    const list = makeList(items)
    const calls = mockApi({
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
      'POST /api/v1/shopping-lists/list-1/items/item-2/product-link': (body) => {
        const payload = body as { preferred_product_url: string; product_label?: string | null }
        items = items.map((entry) =>
          entry.id === 'item-2'
            ? {
                ...entry,
                preferred_product_url: payload.preferred_product_url,
                preferred_product_label: payload.product_label ?? null,
              }
            : entry,
        )
        return { status: 200, body: items.find((entry) => entry.id === 'item-2') }
      },
      'DELETE /api/v1/shopping-lists/list-1/items/item-1/product-link': () => {
        items = items.map((entry) =>
          entry.id === 'item-1'
            ? { ...entry, preferred_product_url: null, preferred_product_label: null }
            : entry,
        )
        return { status: 200, body: items.find((entry) => entry.id === 'item-1') }
      },
    })
    renderApp('/shopping')

    // saved product renders star link + label instead of store search
    const starLink = await screen.findByRole('link', {
      name: 'Open saved product for Baby potatoes',
    })
    expect(starLink).toHaveAttribute('href', 'https://www.hannaford.com/product/little-duos/123')
    expect(screen.getByText('★ Little Potato Co. Little Duos 3 lb Bag')).toBeInTheDocument()
    // UX2-C: no per-row store search buttons at all
    expect(screen.queryByRole('link', { name: 'Search Baby potatoes on Hannaford' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Search Peanut butter on Hannaford' })).toBeNull()

    // unlinked item offers a compact link-product icon button
    await user.click(screen.getByRole('button', { name: 'Link saved product for Peanut butter' }))

    const urlInput = screen.getByLabelText('Product URL for Peanut butter')
    const labelInput = screen.getByLabelText('Product label for Peanut butter')
    await user.type(urlInput, 'https://www.hannaford.com/product/pb/1')
    await user.type(labelInput, 'Hannaford Peanut Butter 16 oz')
    await user.click(screen.getByRole('button', { name: 'Save for future weeks' }))

    await waitFor(() => {
      const saveCall = calls.find((call) =>
        call.route.includes('items/item-2/product-link'),
      )
      expect(saveCall).toBeDefined()
      expect(saveCall!.body).toMatchObject({
        preferred_product_url: 'https://www.hannaford.com/product/pb/1',
        product_label: 'Hannaford Peanut Butter 16 oz',
        mark_in_cart: false,
        save_to_household: true,
        save_to_staple: true,
      })
    })

    // remove link on the linked item hits DELETE with remove_from_household=true
    await user.click(screen.getByRole('button', { name: 'Link saved product for Baby potatoes' }))
    await user.click(screen.getByRole('button', { name: 'Remove link' }))
    await waitFor(() => {
      const deleteCall = calls.find(
        (call) =>
          call.route.startsWith('DELETE') && call.url.includes('remove_from_household=true'),
      )
      expect(deleteCall).toBeDefined()
    })
  })
})

describe('settings saved store products', () => {
  it('renders, adds, and deletes saved store products', async () => {
    const user = userEvent.setup()
    let links: Schemas['ProductLinkOut'][] = []
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/members': () => ({ status: 200, body: session().members }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/companion-tokens': () => ({ status: 200, body: [] }),
      'GET /api/v1/product-links': () => ({ status: 200, body: links }),
      'PUT /api/v1/product-links': (body) => {
        const payload = body as {
          item_name: string
          store_id?: string | null
          product_url: string
          product_label?: string | null
        }
        const created: Schemas['ProductLinkOut'] = {
          id: `link-${links.length + 1}`,
          canonical_name: payload.item_name.trim().toLowerCase(),
          store_id: payload.store_id ?? null,
          store_name: payload.store_id ? 'Hannaford' : null,
          store_slug: payload.store_id ? 'hannaford' : null,
          product_url: payload.product_url,
          product_label: payload.product_label ?? null,
          notes: null,
          created_at: '2030-01-01T00:00:00Z',
          updated_at: '2030-01-01T00:00:00Z',
        }
        links = [...links, created]
        return { status: 200, body: created }
      },
      'DELETE /api/v1/product-links/link-1': () => {
        links = links.filter((link) => link.id !== 'link-1')
        return { status: 204 }
      },
    })
    renderApp('/settings')

    expect(
      await screen.findByRole('heading', { name: 'Saved Store Products' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Save exact product pages for items you buy regularly/)).toBeInTheDocument()
    expect(await screen.findByText('No saved products yet.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Item name'), 'Peanut butter')
    await user.selectOptions(screen.getByLabelText('Store'), hannaford.id)
    await user.type(screen.getByLabelText('Product URL'), 'https://www.hannaford.com/product/pb/1')
    await user.type(screen.getByLabelText('Product label'), 'Hannaford PB 16 oz')
    await user.click(screen.getByRole('button', { name: 'Save Product' }))

    await waitFor(() => {
      const putCall = calls.find((call) => call.route === 'PUT /api/v1/product-links')
      expect(putCall).toBeDefined()
      expect(putCall!.body).toMatchObject({
        item_name: 'Peanut butter',
        store_id: hannaford.id,
        product_url: 'https://www.hannaford.com/product/pb/1',
        product_label: 'Hannaford PB 16 oz',
      })
    })
    expect(await screen.findByText('peanut butter')).toBeInTheDocument()
    expect(screen.getByText('Hannaford PB 16 oz')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      'https://www.hannaford.com/product/pb/1',
    )

    await user.click(screen.getByRole('button', { name: 'Delete saved product for peanut butter' }))
    await waitFor(() => {
      expect(calls.some((call) => call.route === 'DELETE /api/v1/product-links/link-1')).toBe(true)
    })
    expect(await screen.findByText('No saved products yet.')).toBeInTheDocument()
  })
})
