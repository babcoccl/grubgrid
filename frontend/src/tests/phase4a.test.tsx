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
const timestamp = '2030-01-01T00:00:00Z'

function session(showFooter = true): Schemas['AuthSessionResponse'] {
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
      allergies_confirmed_at: timestamp,
      allergies: [],
      dislikes: [],
      dietary_notes: null,
      enable_kid_forks: true,
      show_breakfast_lunch_on_week: showFooter,
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function plannerMeal(id: string, title: string): Schemas['PlanSlotMealOut'] {
  return {
    id,
    title,
    source_type: 'text_casual',
    source_url: null,
    status: 'active',
    prep_minutes: 10,
    cook_minutes: 20,
    kid_variation_notes: null,
    pre_prep_notes: null,
    tags: { proteins: ['chicken'], cuisines: [], cooking_methods: [], effort_level: 'quick' },
    ingredient_count: 3,
    enrichment_status: 'ready',
    recipe_summary: 'A simple dinner.',
  }
}

function slot(day: number, meal: Schemas['PlanSlotMealOut'] | null): Schemas['MealPlanSlotOut'] {
  const date = new Date('2030-01-06T00:00:00')
  date.setDate(date.getDate() + day)
  const isWeekday = day >= 1 && day <= 5
  return {
    id: `slot-${day}`,
    day_of_week: day,
    slot_date: date.toISOString().slice(0, 10),
    meal_period: 'dinner',
    slot_type: meal ? 'planned_meal' : 'skip',
    meal_id: meal?.id ?? null,
    meal,
    custom_kid_notes: null,
    custom_pre_prep_notes: null,
    reasoning_badge: null,
    matched_deals: [],
    breakfast: isWeekday
      ? { mode: 'options', options_text: 'Cereal · Oatmeal', meal_id: null, meal_title: null, is_override: false }
      : null,
    lunches: isWeekday
      ? [
          {
            person_id: 'person-emma',
            person_name: 'Emma',
            mode: 'pack',
            summary: 'Turkey wrap, apple',
            is_override: false,
          },
        ]
      : [],
  } as Schemas['MealPlanSlotOut']
}

function makePlan(): Schemas['MealPlanOut'] {
  return {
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
    slots: [
      slot(0, null),
      slot(1, plannerMeal('meal-tacos', 'Taco Night')),
      slot(2, null),
      slot(3, null),
      slot(4, null),
      slot(5, null),
      slot(6, null),
    ],
    created_at: timestamp,
    updated_at: timestamp,
  }
}

function mealSummary(id: string, title: string): Schemas['MealSummaryOut'] {
  return {
    id,
    title,
    source_type: 'text_casual',
    source_url: null,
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
    ingredient_count: 2,
    component_count: 1,
    last_planned_at: null,
    times_planned: 0,
    avg_rating: null,
    created_at: timestamp,
    updated_at: timestamp,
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

function renderApp(path = '/') {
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

function baseRoutes(plan: Schemas['MealPlanOut'] | null, authSession = session()) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: authSession }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/meal-plans/current': () => ({
      status: 200,
      body: { week_start_date: weekStart, plan },
    }),
    'GET /api/v1/meals': () => ({
      status: 200,
      body: [mealSummary('meal-casserole', 'Breakfast Casserole')],
    }),
    'GET /api/v1/deals': () => ({
      status: 200,
      body: { week_start_date: weekStart, deals: [], last_refreshed_at: null },
    }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
  } satisfies Record<string, Handler>
}

describe('phase 4a daily breakfast and school lunch footer', () => {
  it('renders quiet breakfast and per-kid lunch footer on weekday cards and cycles lunch modes', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'PUT /api/v1/meal-plans/plan-1/days/1/lunch': (body) => {
        const lunch = plan.slots[1]!.lunches![0]!
        lunch.mode = (body as { mode: 'pack' | 'school_plus_snacks' | 'off' }).mode
        lunch.is_override = true
        return { status: 200, body: plan.slots[1] }
      },
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const footer = within(monday).getByLabelText('Breakfast and school lunch')
    expect(within(footer).getByText('Breakfast')).toBeInTheDocument()
    expect(within(footer).getByText('Cereal · Oatmeal')).toBeInTheDocument()

    // Dinner stays front and center above the footer
    expect(within(monday).getByRole('link', { name: 'Taco Night' })).toBeInTheDocument()

    const emmaPill = within(footer).getByRole('button', { name: 'Emma: Pack' })
    expect(emmaPill).toHaveAttribute('title', expect.stringContaining('Turkey wrap'))
    await user.click(emmaPill)

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PUT /api/v1/meal-plans/plan-1/days/1/lunch' &&
            (call.body as { mode?: string }).mode === 'school_plus_snacks' &&
            (call.body as { person_id?: string }).person_id === 'person-emma',
        ),
      ).toBe(true),
    )
    // Optimistic instant feedback (confirmed after refetch)
    expect(
      await within(monday).findByRole('button', { name: 'Emma: School + snacks' }),
    ).toBeInTheDocument()
  })

  it('assigns a prepared breakfast meal via the inline editor', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'PUT /api/v1/meal-plans/plan-1/days/1/breakfast': () => ({ status: 200, body: plan.slots[1] }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    await user.click(within(monday).getByRole('button', { name: 'Edit breakfast for Monday' }))
    await user.click(within(monday).getByRole('tab', { name: 'Prepared Meal' }))
    await user.selectOptions(within(monday).getByLabelText('Prepared breakfast meal'), 'meal-casserole')
    await user.click(within(monday).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PUT /api/v1/meal-plans/plan-1/days/1/breakfast' &&
            (call.body as { mode?: string }).mode === 'prepared_meal' &&
            (call.body as { meal_id?: string }).meal_id === 'meal-casserole',
        ),
      ).toBe(true),
    )
  })


  it('offers the breakfast editor on days without a routine or override', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'PUT /api/v1/meal-plans/plan-1/days/0/breakfast': () => ({ status: 200, body: plan.slots[0] }),
    })
    renderApp()

    const sunday = await screen.findByRole('article', { name: 'Sunday dinner' })
    const footer = within(sunday).getByLabelText('Breakfast and school lunch')
    expect(within(footer).getByText('Breakfast')).toBeInTheDocument()
    await user.click(within(footer).getByRole('button', { name: 'Edit breakfast for Sunday' }))
    await user.click(within(sunday).getByRole('tab', { name: 'Prepared Meal' }))
    await user.selectOptions(within(sunday).getByLabelText('Prepared breakfast meal'), 'meal-casserole')
    await user.click(within(sunday).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PUT /api/v1/meal-plans/plan-1/days/0/breakfast' &&
            (call.body as { meal_id?: string }).meal_id === 'meal-casserole',
        ),
      ).toBe(true),
    )
  })

  it('hides the footer when show_breakfast_lunch_on_week is false', async () => {
    mockApi(baseRoutes(makePlan(), session(false)))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    expect(within(monday).queryByLabelText('Breakfast and school lunch')).not.toBeInTheDocument()
    expect(within(monday).queryByText('Emma: Pack')).not.toBeInTheDocument()
  })

  it('shows no detached routines summary strip', async () => {
    mockApi(baseRoutes(makePlan()))
    renderApp()

    await screen.findByRole('article', { name: 'Monday dinner' })
    expect(screen.queryByText(/Breakfasts & School Lunches ·/)).not.toBeInTheDocument()
  })
})

describe('phase 4a routines item role', () => {
  const person: Schemas['HouseholdPersonOut'] = {
    id: 'person-emma',
    household_id: 'h1',
    name: 'Emma',
    role: 'kid',
    linked_user_id: null,
    allergies: [],
    block_household_plan: false,
    dislikes: [],
    likes: [],
    notes: null,
    is_active: true,
    sort_order: 0,
    created_at: timestamp,
    updated_at: timestamp,
  }

  it('saves Main vs Snack item roles on school lunch routines', async () => {
    const user = userEvent.setup()
    let routines: Schemas['RoutineTemplateOut'][] = []
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
      'GET /api/v1/staples': () => ({ status: 200, body: [] }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/people': () => ({ status: 200, body: [person] }),
      'GET /api/v1/routines': () => ({ status: 200, body: routines }),
      'GET /api/v1/routines/presets': () => ({ status: 200, body: [] }),
      'POST /api/v1/routines': () => {
        routines = []
        return { status: 201, body: {} }
      },
    })
    renderApp('/staples?tab=routines')

    await user.click(await screen.findByRole('button', { name: /New Routine/ }))
    await user.selectOptions(screen.getByLabelText('Type'), 'school_lunch')
    const roleSelect = screen.getByLabelText('Item 1 lunch role')
    expect(roleSelect).toHaveValue('main')
    await user.selectOptions(roleSelect, 'snack')
    await user.type(screen.getByLabelText('Title'), 'Lunchbox')
    await user.type(screen.getByLabelText('Item 1 name'), 'Apple')
    await user.click(screen.getByRole('button', { name: 'Save routine' }))

    await waitFor(() =>
      expect(
        calls.some((call) => {
          if (call.route !== 'POST /api/v1/routines') return false
          const items = (call.body as { items?: { item_role?: string }[] }).items ?? []
          return items[0]?.item_role === 'snack'
        }),
      ).toBe(true),
    )
  })
})
