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
    id: partial.id ?? `item-${partial.canonical_name ?? 'x'}`,
    store_id: hannaford.id,
    store_name: 'Hannaford',
    store_slug: 'hannaford',
    is_primary_curbside: true,
    store_search_url: `https://www.hannaford.com/search?keyword=${encodeURIComponent(partial.display_name ?? 'x').replace(/%20/g, '+')}`,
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
    calls.push({ route, body, url: `${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}` })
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

describe('shopping list page', () => {
  it('builds the list, shows store groups with deals and search links, and supports interactions', async () => {
    const user = userEvent.setup()
    const beef = item({
      id: 'item-beef',
      canonical_name: 'ground beef',
      display_name: 'Ground beef',
      quantity: 2.5,
      unit: 'lb',
      quantity_display: '2.5 lb',
      category: 'meat',
      source_meal_ids: ['meal-1'],
      source_meal_titles: ['Tacos'],
      deal_badge: 'Hannaford $3.99/lb',
    })
    let items = [beef]
    let list: Schemas['ShoppingListOut'] | null = null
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
      'POST /api/v1/shopping-lists/generate': () => {
        list = makeList(items)
        return { status: 201, body: list }
      },
      'POST /api/v1/shopping-lists/list-1/items': (body) => {
        const data = body as { display_name: string; category: string }
        items = [
          ...items,
          item({
            id: 'item-manual',
            canonical_name: data.display_name.toLowerCase(),
            display_name: data.display_name,
            category: data.category,
            source_type: 'manual',
          }),
        ]
        list = makeList(items)
        return { status: 201, body: items.at(-1) }
      },
      'PATCH /api/v1/shopping-lists/list-1/items/item-beef': (body) => {
        const patch = body as { status?: string }
        items = items.map((entry) =>
          entry.id === 'item-beef' ? { ...entry, status: (patch.status ?? entry.status) as never } : entry,
        )
        list = makeList(items)
        return { status: 200, body: items.find((entry) => entry.id === 'item-beef') }
      },
      'PATCH /api/v1/shopping-lists/list-1/items/item-manual': (body) => {
        const patch = body as { status?: string }
        items = items.map((entry) =>
          entry.id === 'item-manual' ? { ...entry, status: (patch.status ?? entry.status) as never } : entry,
        )
        list = makeList(items)
        return { status: 200, body: items.find((entry) => entry.id === 'item-manual') }
      },
      'GET /api/v1/shopping-lists/list-1/export': () => ({
        status: 200,
        body: {
          results: [{ store_name: 'Hannaford', content: '- Ground beef (2.5 lb)', links: [] }],
          full_text: 'Hannaford\n- Ground beef (2.5 lb)',
        },
      }),
    })
    renderApp('/shopping')

    expect(
      await screen.findByRole('heading', { name: 'Shopping List' }),
    ).toBeInTheDocument()
    expect(await screen.findByText(/Build this week/)).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /Build List|Sync List/ })[0]!)
    expect(await screen.findByText('Ground beef')).toBeInTheDocument()
    expect(screen.getByText('2.5 lb')).toBeInTheDocument()
    expect(screen.getByText('For: Tacos')).toBeInTheDocument()
    expect(screen.getByText('Hannaford $3.99/lb')).toBeInTheDocument()

    // UX2-C: noisy per-row store search buttons are gone
    expect(screen.queryByRole('link', { name: 'Search Ground beef on Hannaford' })).not.toBeInTheDocument()

    // Store group heading with emblem, progress, counts, and Title Case aisle
    expect(screen.getByRole('heading', { name: /Hannaford/ })).toBeInTheDocument()
    expect(document.querySelector('[data-store-emblem="hannaford"]')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Meat & Seafood' })).toBeInTheDocument()
    expect(screen.getByText('Primary curbside')).toBeInTheDocument()
    expect(screen.getByText('Draft')).toBeInTheDocument()

    // Single dismiss action marks meal items have_at_home
    await user.click(screen.getByRole('button', { name: 'Dismiss Ground beef (already at home)' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route.includes('PATCH') && (call.body as { status?: string } | undefined)?.status === 'have_at_home')).toBe(true),
    )

    // dismissed meal item moves into the collapsed Already at home drawer, restorable
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: 'Check off Ground beef' })).not.toBeInTheDocument(),
    )
    await user.click(screen.getByRole('button', { name: /Already at home \(1\)/ }))
    await user.click(await screen.findByRole('button', { name: 'Restore Ground beef' }))
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'Check off Ground beef' })).toBeInTheDocument(),
    )

    // Check off the item (purchased)
    await user.click(screen.getByRole('checkbox', { name: 'Check off Ground beef' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route.includes('PATCH') && (call.body as { status?: string } | undefined)?.status === 'purchased')).toBe(true),
    )

    // Manual add
    expect(screen.queryByLabelText('Item name')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '+ Add item' }))
    await user.type(screen.getByLabelText('Item name'), 'Paper towels')
    await user.click(screen.getByRole('button', { name: 'Add Item' }))
    await waitFor(() => expect(screen.getByText('Paper towels')).toBeInTheDocument())

    // Copy via compact per-store header button
    await user.click(screen.getByRole('button', { name: /Copy Store List/ }))
    await waitFor(async () =>
      expect((await navigator.clipboard.readText()).length).toBeGreaterThan(0),
    )
    expect(await navigator.clipboard.readText()).toContain('Ground beef')
  })

  it('selects the linked week through the week_start search param', async () => {
    const linkedWeek = '2030-01-13'
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: linkedWeek, shopping_list: null },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: linkedWeek, plan: null },
      }),
    })
    renderApp('/shopping?week_start=2030-01-13')

    expect(await screen.findByText('Week of Jan 13')).toBeInTheDocument()
    expect(calls.some((call) => call.url?.includes('/api/v1/shopping-lists/current?week_start=2030-01-13'))).toBe(true)
  })

  it('builds a staples-only list without a meal plan', async () => {
    const user = userEvent.setup()
    let list: Schemas['ShoppingListOut'] | null = null
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: list },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: null },
      }),
      'POST /api/v1/shopping-lists/generate': () => {
        list = { ...makeList([item({ display_name: 'Milk', canonical_name: 'milk', source_type: 'staple' })]), meal_plan_id: null }
        return { status: 201, body: list }
      },
    })
    renderApp('/shopping')

    expect(await screen.findByText('No meal plan for this week yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: "Plan This Week's Dinners" })).toHaveAttribute('href', '/')
    await user.click(screen.getByRole('button', { name: 'Build Staples-Only List' }))

    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument())
    const call = calls.find((entry) => entry.route === 'POST /api/v1/shopping-lists/generate')
    expect((call?.body as { allow_staples_only?: boolean }).allow_staples_only).toBe(true)
  })
})

function planWithSlot(): Schemas['MealPlanOut'] {
  return {
    id: 'plan-1',
    week_start_date: weekStart,
    status: 'locked',
    locked_at: '2030-01-06T12:00:00Z',
    generation_summary: { dinners_requested: 1, favorites_count: 1, new_meals_count: 0, deals_considered: 0, warnings: [] },
    slots: [
      {
        id: 'slot-1',
        day_of_week: 1,
        slot_date: '2030-01-07',
        meal_period: 'dinner',
        slot_type: 'planned_meal',
        meal_id: 'meal-1',
        meal: {
          id: 'meal-1',
          title: 'Taco Night',
          source_type: 'text_casual',
          source_url: null,
          status: 'active',
          prep_minutes: 10,
          cook_minutes: 20,
          kid_variation_notes: null,
          pre_prep_notes: null,
          tags: { proteins: [], cuisines: [], cooking_methods: [], effort_level: null },
          ingredient_count: 2,
          enrichment_status: 'ready',
        },
        custom_kid_notes: null,
        custom_pre_prep_notes: null,
        reasoning_badge: null,
        matched_deals: [],
      },
    ],
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
  }
}

describe('meal feedback', () => {
  it('submits 1-tap feedback from the weekly plan', async () => {
    const user = userEvent.setup()
    const plan = planWithSlot()
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan },
      }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/people': () => ({
        status: 200,
        body: [
          {
            id: 'person-1',
            name: 'Ada',
            allergies: [],
            allergy_confidence: {},
            dislikes: [],
            is_active: true,
            block_household_plan: false,
            created_at: '2030-01-01T00:00:00Z',
            updated_at: '2030-01-01T00:00:00Z',
          },
        ],
      }),
      'POST /api/v1/meals/meal-1/feedback': (body) => {
        const data = body as { rating: string; notes: string | null }
        return {
          status: 201,
          body: {
            feedback: {
              id: 'fb-1',
              meal_id: 'meal-1',
              meal_plan_slot_id: 'slot-1',
              user_id: 'u1',
              user_display_name: 'Alex',
              rating: data.rating,
              notes: data.notes,
              created_at: '2030-01-07T20:00:00Z',
            },
            meal_avg_rating: data.rating === 'loved' ? 5.0 : 1.0,
            meal_status: data.rating === 'never_again' ? 'blocked' : 'active',
          },
        }
      },
    })
    renderApp('/')

    expect(await screen.findByText('Taco Night')).toBeInTheDocument()
    // Build Shopping List link visible for locked plan
    expect(screen.getAllByRole('link', { name: /Shopping List/ }).length).toBeGreaterThan(0)

    const feedback = screen.getByLabelText('Meal feedback')
    expect(within(feedback).queryByLabelText('Per-person reactions (optional)')).not.toBeInTheDocument()
    expect(within(feedback).queryByText('Ada')).not.toBeInTheDocument()
    expect(calls.some((call) => call.route === 'GET /api/v1/households/people')).toBe(false)

    await user.click(within(feedback).getByRole('button', { name: 'Thumbs up' }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/meals/meal-1/feedback' &&
            (call.body as { rating?: string }).rating === 'loved' &&
            (call.body as { meal_plan_slot_id?: string }).meal_plan_slot_id === 'slot-1',
        ),
      ).toBe(true),
    )

    const thumbsUp = within(feedback).getByRole('button', { name: 'Thumbs up' })
    await waitFor(() => expect(thumbsUp).toHaveAttribute('aria-pressed', 'true'))
    expect(thumbsUp.querySelector('svg')).toHaveClass('sg-icon-pop', 'fill-current')
    await user.click(within(feedback).getByRole('button', { name: 'Thumbs down' }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/meals/meal-1/feedback' &&
            (call.body as { rating?: string }).rating === 'skip_for_now',
        ),
      ).toBe(true),
    )

    await user.click(within(feedback).getByRole('button', { name: 'Add note' }))
    await user.type(screen.getByLabelText('Feedback note'), 'kids hated it')
    await user.click(within(feedback).getByRole('button', { name: 'Block forever' }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/meals/meal-1/feedback' &&
            (call.body as { rating?: string }).rating === 'never_again' &&
            (call.body as { notes?: string }).notes === 'kids hated it',
        ),
      ).toBe(true),
    )
    expect(await screen.findByText('Blocked from future plans')).toBeInTheDocument()
  })

  it('shows feedback history on the meal detail page', async () => {
    const detail = {
      id: 'meal-1',
      title: 'Taco Night',
      source_type: 'text_casual',
      source_url: null,
      raw_input: null,
      prep_minutes: 10,
      cook_minutes: 20,
      pre_prep_notes: null,
      kid_variation_notes: null,
      tags: { proteins: [], cuisines: [], cooking_methods: [], effort_level: null },
      allergen_flags: [],
      safety: { status: 'safe', hits: [], detected_top9: [] },
      status: 'active',
      enrichment_status: 'ready',
      enrichment_error: null,
      ingredient_count: 1,
      component_count: 1,
      last_planned_at: null,
      times_planned: 1,
      avg_rating: 4.0,
      created_at: '2030-01-01T00:00:00Z',
      updated_at: '2030-01-01T00:00:00Z',
      components: [],
      ingredients: [],
    }
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/meals/meal-1': () => ({ status: 200, body: detail }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/meals/meal-1/feedback': () => ({
        status: 200,
        body: [
          {
            id: 'fb-1',
            meal_id: 'meal-1',
            meal_plan_slot_id: null,
            user_id: 'u1',
            user_display_name: 'Alex',
            rating: 'loved',
            notes: 'kids ate plain beef',
            created_at: '2030-01-07T20:00:00Z',
          },
        ],
      }),
    })
    renderApp('/meals/meal-1')

    expect(await screen.findByText('Family Feedback')).toBeInTheDocument()
    expect(screen.getByText(/Average rating: 4.0/)).toBeInTheDocument()
    expect(screen.getByText('kids ate plain beef')).toBeInTheDocument()
    expect(within(screen.getByLabelText('Meal feedback')).getByRole('button', { name: 'Loved' })).toBeInTheDocument()
  })

  it('surfaces pending recipe enrichment while building the weekly list', async () => {
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: {
          week_start_date: weekStart,
          shopping_list: makeList([]),
          pending_enrichment_count: 2,
          failed_enrichment_count: 0,
        },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
    })
    renderApp('/shopping')

    expect(
      await screen.findByText('2 planned meals are still preparing recipe ingredients. Wait for preparation to finish before refreshing the list.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh from This Week' })).toBeDisabled()
  })


  it('surfaces failed recipe enrichment and blocks refreshing the weekly list', async () => {
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: {
          week_start_date: weekStart,
          shopping_list: makeList([]),
          pending_enrichment_count: 0,
          failed_enrichment_count: 1,
        },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
    })
    renderApp('/shopping')

    expect(
      await screen.findByText(
        '1 planned meal could not finish recipe preparation. Resolve or replace it before refreshing the list.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh from This Week' })).toBeDisabled()
  })


  it('renders the quiet In pantry badge on pantry-matched items', async () => {
    const user = userEvent.setup()
    const oil = item({
      id: 'item-oil',
      canonical_name: 'extra virgin olive oil',
      display_name: 'Extra virgin olive oil',
      status: 'have_at_home',
      in_pantry: true,
    })
    const chicken = item({
      id: 'item-chicken',
      canonical_name: 'chicken breast',
      display_name: 'Chicken breast',
      category: 'meat',
      status: 'needed',
      in_pantry: false,
    })
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [hannaford] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: makeList([oil, chicken]) },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
    })
    renderApp('/shopping')

    // Pantry-matched item lives in the Already at home drawer with its badge.
    await user.click(await screen.findByRole('button', { name: /Already at home/ }))
    const oilRow = (await screen.findByTestId('dismissed-extra virgin olive oil')).closest('li')
    expect(oilRow).not.toBeNull()
    expect(within(oilRow!).getByText('In pantry')).toBeInTheDocument()

    // Non-pantry items never show the badge.
    const chickenRow = screen.getByTestId('item-chicken breast').closest('li')
    expect(chickenRow).not.toBeNull()
    expect(within(chickenRow!).queryByText('In pantry')).not.toBeInTheDocument()
  })

})
