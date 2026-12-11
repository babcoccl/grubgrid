import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url: URL) => { status: number; body?: unknown }

const weekStart = '2030-01-06'
const safeSafety: Schemas['AllergenAssessment'] = { status: 'safe', hits: [], detected_top9: [] }

function session(enableKidForks = true): Schemas['AuthSessionResponse'] {
  return {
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
      allergies_confirmed_at: '2030-01-01T00:00:00Z',
      allergies: [],
      dislikes: [],
      dietary_notes: null,
      enable_kid_forks: enableKidForks,
      health_focus: 'balanced',
      nutrition_goals: [],
      complete_meals_with_sides: true,
      show_breakfast_lunch_on_week: true,
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function mealSummary(overrides: Partial<Schemas['MealSummaryOut']> = {}): Schemas['MealSummaryOut'] {
  return {
    id: 'm1',
    title: 'Tacos',
    recipe_summary: 'Brown the beef in a skillet.',
    source_type: 'text_casual',
    source_url: null,
    prep_minutes: 10,
    cook_minutes: 20,
    pre_prep_notes: null,
    kid_variation_notes: 'Plain beef for kids.',
    tags: { proteins: ['beef'], cuisines: ['mexican'], cooking_methods: ['stovetop'], effort_level: 'quick' },
    allergen_flags: [],
    safety: safeSafety,
    status: 'active',
    enrichment_status: 'ready',
    enrichment_error: null,
    ingredient_count: 2,
    component_count: 2,
    last_planned_at: null,
    times_planned: 0,
    avg_rating: null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    ...overrides,
  }
}

function mealDetail(overrides: Partial<Schemas['MealDetailOut']> = {}): Schemas['MealDetailOut'] {
  return {
    ...mealSummary(),
    raw_input: 'Tacos: plain beef for kids',
    components: [
      {
        id: 'c1',
        role: 'main',
        name: 'Taco beef',
        prep_style: 'from_scratch',
        instructions: 'Brown beef.',
        recipe_url: null,
        sort_order: 0,
      },
    ],
    ingredients: [
      {
        id: 'i1',
        canonical_name: 'ground beef',
        display_name: 'Ground beef',
        quantity: 1.5,
        unit: 'lb',
        category: 'meat',
        is_optional: false,
        for_kid_variation: false,
        default_store_id: null,
        sort_order: 0,
      },
      {
        id: 'i2',
        canonical_name: 'broccoli',
        display_name: 'Broccoli',
        quantity: 1,
        unit: 'head',
        category: 'produce',
        is_optional: true,
        for_kid_variation: true,
        default_store_id: null,
        sort_order: 1,
      },
    ],
    ...overrides,
  }
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown; url: URL }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}${url.search}`)
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body, url })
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

function routes(
  meals: Schemas['MealSummaryOut'][],
  extra: Record<string, Handler> = {},
  authSession = session(),
) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: authSession }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
    'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
    'GET /api/v1/meals': () => ({ status: 200, body: meals }),
    'GET /api/v1/meals/m1/feedback': () => ({ status: 200, body: [] }),
    'DELETE /api/v1/meals/m1': () => ({ status: 204 }),
    ...extra,
  }
}

describe('UX2-B standardized meal cards', () => {
  it('omits origin pills, leads with recipe_summary, and edits in place without leaving /meals', async () => {
    const user = userEvent.setup()
    const detail = mealDetail()
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals')

    expect(await screen.findByText('Brown the beef in a skillet.')).toBeInTheDocument()
    const card = screen.getByRole('link', { name: 'Tacos' }).closest('article')!
    expect(card.textContent).not.toMatch(/Text Casual/)
    expect(card.textContent).not.toMatch(/Casual/)
    expect(card.textContent).not.toMatch(/Recipe URL/)
    // Kid fork shows only as a compact muted hint, not a big callout
    expect(screen.getByText(/Plain beef for kids/)).toBeInTheDocument()
    expect(document.querySelector('.callout-kid')).toBeNull()

    // Edit expands in place — quick-add section (only on /meals) stays mounted
    await user.click(screen.getByRole('button', { name: /^Edit$/ }))
    expect(await screen.findByTestId('in-place-meal-editor')).toBeInTheDocument()
    expect(await screen.findByLabelText('Kid Variation Notes')).toBeInTheDocument()
    expect(screen.getByText('Build your family rotation')).toBeInTheDocument()

    // Cancel collapses back to the card
    await user.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!)
    await waitFor(() => expect(screen.queryByTestId('in-place-meal-editor')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^Edit$/ })).toBeInTheDocument()
  })

  it('deletes a meal from the card with inline confirmation', async () => {
    const user = userEvent.setup()
    const calls = mockApi(routes([mealSummary()]))
    renderApp('/meals')

    await user.click(await screen.findByRole('button', { name: /^Delete$/ }))
    expect(screen.getByText('Delete?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(calls.some((call) => call.route === 'DELETE /api/v1/meals/m1')).toBe(false)

    await user.click(screen.getByRole('button', { name: /^Delete$/ }))
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'DELETE /api/v1/meals/m1')).toBe(true),
    )
  })

  it('hides kid fork hints and the kid-fork filter when enable_kid_forks is false', async () => {
    mockApi(routes([mealSummary()], {}, session(false)))
    renderApp('/meals')

    await screen.findByText('Tacos')
    expect(screen.queryByText(/Plain beef for kids/)).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Kid Fork Only' })).not.toBeInTheDocument()
  })
})

describe('UX2-B meal detail page', () => {
  function detailRoutes(authSession = session()) {
    const detail = mealDetail()
    return routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }, authSession)
  }

  it('renders ingredients as a compact plain-text list with zero checkboxes and zero category pills', async () => {
    mockApi(detailRoutes())
    renderApp('/meals/m1')

    expect(await screen.findByText('1.5 lb Ground beef')).toBeInTheDocument()
    expect(screen.getByText('1 head Broccoli (optional, kid fork)')).toBeInTheDocument()
    const ingredientsSection = document.querySelector('section[aria-label="Ingredients"]')!
    expect(ingredientsSection.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(ingredientsSection.textContent).not.toMatch(/\bMeat\b/)
    expect(ingredientsSection.textContent).not.toMatch(/\bProduce\b/)
    // No origin pill in the header, but status pill may remain
    expect(screen.queryByText('Casual Meal')).not.toBeInTheDocument()
    expect(screen.queryByText('Recipe URL')).not.toBeInTheDocument()
  })

  it('offers Delete in read mode without entering edit', async () => {
    const user = userEvent.setup()
    const calls = mockApi(detailRoutes())
    renderApp('/meals/m1')

    const deleteButton = await screen.findByRole('button', { name: /^Delete$/ })
    expect(screen.getByRole('button', { name: 'Edit Meal' })).toBeInTheDocument()
    await user.click(deleteButton)
    expect(screen.getByText('Delete?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'DELETE /api/v1/meals/m1')).toBe(true),
    )
  })

  it('hides kid fork callout and editor inputs when enable_kid_forks is false', async () => {
    const user = userEvent.setup()
    mockApi(detailRoutes(session(false)))
    renderApp('/meals/m1')

    await screen.findByRole('heading', { name: 'Tacos' })
    expect(screen.queryByRole('heading', { name: 'Kid Fork' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Plain beef for kids/)).not.toBeInTheDocument()
    expect(screen.getByText('1 head Broccoli (optional)')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Edit Meal' }))
    expect(screen.queryByLabelText('Kid Variation Notes')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Ingredient 1 kid fork')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Ingredient 1 optional')).toBeInTheDocument()
  })
})

describe('UX2-B weekly plan kid fork gating', () => {
  function plannerSlot(): Schemas['MealPlanSlotOut'] {
    return {
      id: 'slot-1',
      day_of_week: 1,
      slot_date: '2030-01-07',
      meal_period: 'dinner',
      slot_type: 'planned_meal',
      meal_id: 'meal-tacos',
      meal: {
        id: 'meal-tacos',
        title: 'Taco Night',
        source_type: 'text_casual',
        source_url: null,
        status: 'active',
        prep_minutes: 10,
        cook_minutes: 20,
        kid_variation_notes: 'Plain taco beef.',
        pre_prep_notes: 'Chop toppings ahead.',
        tags: { proteins: ['beef'], cuisines: ['mexican'], cooking_methods: [], effort_level: 'quick' },
        ingredient_count: 3,
        enrichment_status: 'ready',
      },
      custom_kid_notes: null,
      custom_pre_prep_notes: null,
      reasoning_badge: null,
      matched_deals: [],
    }
  }

  function plannerRoutes(authSession: Schemas['AuthSessionResponse']) {
    const plan: Schemas['MealPlanOut'] = {
      id: 'plan-1',
      week_start_date: weekStart,
      status: 'draft',
      locked_at: null,
      generation_summary: {
        dinners_requested: 1,
        favorites_count: 1,
        new_meals_count: 0,
        deals_considered: 0,
        warnings: [],
      },
      slots: [plannerSlot()],
      created_at: '2030-01-01T00:00:00Z',
      updated_at: '2030-01-01T00:00:00Z',
    }
    return {
      'GET /api/v1/auth/me': () => ({ status: 200, body: authSession }),
      'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan },
      }),
      'GET /api/v1/meals': () => ({ status: 200, body: [mealSummary()] }),
      'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: weekStart, deals: [], last_refreshed_at: null } }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
    }
  }

  it('shows kid fork notes on the weekly plan when enabled and hides them when disabled', async () => {
    mockApi(plannerRoutes(session(true)))
    const first = renderApp('/')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Kid Fork' }))
    expect(await screen.findByText(/Plain taco beef/)).toBeInTheDocument()
    first.unmount()

    mockApi(plannerRoutes(session(false)))
    renderApp('/')
    expect(await screen.findByText('Taco Night')).toBeInTheDocument()
    expect(screen.queryByText(/Plain taco beef/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kid Fork' })).not.toBeInTheDocument()
  })
})

describe('UX2-B settings kid fork toggle', () => {
  it('renders the Enable Kid Fork notes toggle in household settings', async () => {
    mockApi(routes([], {
      'GET /api/v1/households/current': () => ({ status: 200, body: session().household }),
      'GET /api/v1/households/people': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/schedule': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/appliances/catalog': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/companion-tokens': () => ({ status: 200, body: [] }),
      'GET /api/v1/staples/presets': () => ({ status: 200, body: [] }),
    }))
    renderApp('/settings')

    const toggle = await screen.findByRole('checkbox', { name: /Enable Kid Fork notes/ })
    expect(toggle).toBeChecked()
  })
})
