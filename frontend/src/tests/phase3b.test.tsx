import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown) => { status: number; body?: unknown }
type Plan = Schemas['MealPlanOut']
type Slot = Schemas['MealPlanSlotOut']

const weekStart = '2030-01-06'
const baselineAppliances = ['oven', 'stovetop', 'sheet_pan', 'microwave']

function session(appliances = baselineAppliances): Schemas['AuthSessionResponse'] {
  return {
    user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
    role: 'owner',
    allow_third_party_store_logos: true,
    household: {
      id: 'h1',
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
      appliances,
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function defaultSchedule(): Schemas['DayScheduleOut'][] {
  return Array.from({ length: 7 }, (_, day) => ({
    id: null,
    day_of_week: day,
    default_slot_type: day >= 1 && day <= 5 ? ('planned_meal' as const) : ('skip' as const),
    max_active_minutes: null,
    preferred_appliances: [],
    allow_pre_prep: true,
    schedule_label: null,
  }))
}

const catalog: Schemas['AppliancePresetOut'][] = [
  { slug: 'oven', label: 'Oven', category: 'essential' },
  { slug: 'stovetop', label: 'Stovetop / Range', category: 'essential' },
  { slug: 'sheet_pan', label: 'Sheet Pan', category: 'essential' },
  { slug: 'microwave', label: 'Microwave', category: 'essential' },
  { slug: 'air_fryer', label: 'Air Fryer', category: 'countertop' },
  { slug: 'instant_pot', label: 'Instant Pot / Pressure Cooker', category: 'countertop' },
  { slug: 'slow_cooker', label: 'Slow Cooker / Crock-Pot', category: 'countertop' },
  { slug: 'grill', label: 'Outdoor Grill', category: 'outdoor' },
  { slug: 'smoker', label: 'Smoker', category: 'outdoor' },
  { slug: 'rice_cooker', label: 'Rice Cooker', category: 'countertop' },
  { slug: 'dutch_oven', label: 'Dutch Oven', category: 'cookware' },
  { slug: 'skillet_cast_iron', label: 'Cast-Iron / Skillet', category: 'cookware' },
]

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body })
    const result = handler(body)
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

function meal(id: string, title: string): Schemas['PlanSlotMealOut'] {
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
    tags: { proteins: [], cuisines: [], cooking_methods: [], effort_level: 'quick' },
    ingredient_count: 2,
    enrichment_status: 'ready',
  }
}

function slot(day: number, overrides: Partial<Slot> = {}): Slot {
  const date = new Date(`${weekStart}T00:00:00`)
  date.setDate(date.getDate() + day)
  return {
    id: `slot-${day}`,
    day_of_week: day,
    slot_date: date.toISOString().slice(0, 10),
    meal_period: 'dinner',
    slot_type: 'skip',
    meal_id: null,
    meal: null,
    custom_kid_notes: null,
    custom_pre_prep_notes: null,
    reasoning_badge: null,
    matched_deals: [],
    ...overrides,
  }
}

function planWithRhythm(withReminders: boolean): Plan {
  const tuesdayMeal = meal('meal-pork', 'Slow Cooker Pulled Pork')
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
      slot(0),
      slot(1),
      slot(2, {
        slot_type: 'planned_meal',
        meal_id: tuesdayMeal.id,
        meal: tuesdayMeal,
        max_active_minutes: 30,
        schedule_label: 'Soccer night',
      }),
      slot(3),
      slot(4),
      slot(5),
      slot(6),
    ],
    pre_prep_reminders: withReminders
      ? [
          {
            slot_id: 'slot-2',
            day_of_week: 2,
            slot_date: '2030-01-08',
            meal_title: 'Slow Cooker Pulled Pork',
            note: 'Season pork and load the insert Monday night.',
            schedule_label: 'Soccer night',
          },
        ]
      : [],
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
  }
}

describe('phase 3b appliance and weekly schedule settings', () => {
  it('toggles appliances and saves a seven-day schedule', async () => {
    const user = userEvent.setup()
    let authSession = session()
    let schedule = defaultSchedule()
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: authSession }),
      'GET /api/v1/households/appliances/catalog': () => ({ status: 200, body: catalog }),
      'GET /api/v1/households/schedule': () => ({ status: 200, body: schedule }),
      'PATCH /api/v1/households/current': (body) => {
        const patch = body as { appliances?: string[] }
        authSession = session(patch.appliances ?? authSession.household.appliances)
        return { status: 200, body: authSession.household }
      },
      'PUT /api/v1/households/schedule': (body) => {
        const request = body as { days: Schemas['DayScheduleUpsert'][] }
        schedule = schedule.map((row) => ({
          ...row,
          ...(request.days.find((day) => day.day_of_week === row.day_of_week) ?? {}),
        }))
        return { status: 200, body: schedule }
      },
    })

    renderApp('/settings')
    expect(await screen.findByRole('heading', { name: 'Kitchen Appliances' })).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Air Fryer' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    await user.click(await screen.findByRole('button', { name: 'Slow Cooker / Crock-Pot' }))
    await waitFor(() => {
      const patches = calls
        .filter((call) => call.route === 'PATCH /api/v1/households/current')
        .map((call) => (call.body as { appliances: string[] }).appliances)
      expect(patches.at(-1)).toEqual([...baselineAppliances, 'air_fryer', 'slow_cooker'])
    })

    expect(await screen.findByRole('heading', { name: 'Weekly Cooking Schedule' })).toBeInTheDocument()
    const editor = within(screen.getByRole('region', { name: 'Weekly Cooking Schedule' }))
    await user.click(editor.getByRole('button', { name: /^Tuesday/ }))
    expect(editor.queryByText('Unsaved')).not.toBeInTheDocument()
    await user.click(editor.getByRole('radio', { name: '30m' }))
    await user.click(editor.getByRole('radio', { name: 'Slow Cooker / Crock-Pot' }))
    await user.type(screen.getByLabelText('Tuesday schedule label'), 'Soccer night')
    await user.click(editor.getByRole('button', { name: /^Wednesday/ }))
    await user.click(editor.getByRole('radio', { name: 'Leftovers' }))
    expect(editor.getByText('Unsaved')).toBeInTheDocument()
    expect(editor.getByRole('button', { name: 'Tuesday · ≤30m' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: 'Save Schedule' }))

    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PUT /api/v1/households/schedule')).toBe(true),
    )
    const request = calls.find((call) => call.route === 'PUT /api/v1/households/schedule')?.body as {
      days: Schemas['DayScheduleUpsert'][]
    }
    expect(request.days).toHaveLength(7)
    expect(request.days.find((day) => day.day_of_week === 2)).toMatchObject({
      default_slot_type: 'planned_meal',
      max_active_minutes: 30,
      preferred_appliances: ['slow_cooker'],
      schedule_label: 'Soccer night',
    })
    expect(request.days.find((day) => day.day_of_week === 3)).toMatchObject({
      default_slot_type: 'leftovers',
    })
    expect(await editor.findByText('Saved')).toBeInTheDocument()
    expect(editor.queryByText('Unsaved')).not.toBeInTheDocument()
    await user.click(editor.getByRole('button', { name: /^Tuesday/ }))
    expect(editor.getByDisplayValue('Soccer night')).toBeInTheDocument()
  })

  it('links an inactive day validation error to the draft that needs fixing', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/appliances/catalog': () => ({ status: 200, body: catalog }),
      'GET /api/v1/households/schedule': () => ({ status: 200, body: defaultSchedule() }),
      'PUT /api/v1/households/schedule': () => ({
        status: 422,
        body: { detail: [{ loc: ['body', 'days', 2, 'schedule_label'], msg: 'Label too long' }] },
      }),
    })
    renderApp('/settings')
    const editor = within(await screen.findByRole('region', { name: 'Weekly Cooking Schedule' }))
    await user.click(editor.getByRole('button', { name: /^Tuesday/ }))
    await user.click(editor.getByLabelText('Tuesday schedule label'))
    await user.paste('a'.repeat(81))
    await user.click(editor.getByRole('button', { name: /^Monday/ }))
    await user.click(editor.getByRole('button', { name: 'Save Schedule' }))
    expect(await editor.findByRole('alert')).toHaveTextContent('Label too long')
    await user.click(editor.getByRole('button', { name: 'Edit Tuesday' }))
    expect(editor.getByLabelText('Tuesday schedule label')).toHaveValue('a'.repeat(81))
    expect(editor.getByText('Unsaved')).toBeInTheDocument()
  })

  it('does not offer unknown appliance preferences or erase them when inventory data is stale', async () => {
    const user = userEvent.setup()
    const schedule = defaultSchedule()
    schedule[2]!.preferred_appliances = ['slow_cooker']
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/appliances/catalog': () => ({ status: 200, body: catalog }),
      'GET /api/v1/households/schedule': () => ({ status: 200, body: schedule }),
      'PUT /api/v1/households/schedule': () => ({ status: 200, body: schedule }),
    })

    renderApp('/settings')
    await user.click(await screen.findByRole('button', { name: /^Tuesday/ }))
    const group = screen.getByRole('radiogroup', { name: 'Tuesday preferred appliance' })
    expect(within(group).getByRole('radio', { name: 'No preference' })).toBeChecked()
    expect(
      within(group).queryByRole('radio', { name: 'Slow Cooker / Crock-Pot' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save Schedule' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PUT /api/v1/households/schedule')).toBe(true),
    )
    const request = calls.find((call) => call.route === 'PUT /api/v1/households/schedule')?.body as {
      days: Schemas['DayScheduleUpsert'][]
    }
    expect(request.days.find((day) => day.day_of_week === 2)?.preferred_appliances).toEqual([
      'slow_cooker',
    ])
  })
})

describe('phase 3b weekly plan rhythm and pre-prep UI', () => {
  it('renders the collapsible pre-prep strip and rhythm chip', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/deals': () => ({
        status: 200,
        body: { week_start_date: weekStart, deals: [], last_refreshed_at: null },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: planWithRhythm(true) },
      }),
    })
    renderApp('/')

    expect(await screen.findByText('Pre-Prep Ahead')).toBeInTheDocument()
    expect(screen.getByText('Soccer night · ≤30m')).toBeInTheDocument()
    expect(screen.getByText(/Season pork and load the insert Monday night/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Pre-Prep Ahead/ }))
    await waitFor(() => expect(screen.queryByText(/Season pork and load the insert Monday night/)).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /Pre-Prep Ahead/ }))
    expect(screen.getByText(/Season pork and load the insert Monday night/)).toBeInTheDocument()
  })

  it('hides the pre-prep strip and rhythm chips cleanly when absent', async () => {
    const plan = planWithRhythm(false)
    const tuesday = plan.slots.find((item) => item.day_of_week === 2)
    if (tuesday) {
      tuesday.max_active_minutes = null
      tuesday.schedule_label = null
    }
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/deals': () => ({
        status: 200,
        body: { week_start_date: weekStart, deals: [], last_refreshed_at: null },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan },
      }),
    })
    renderApp('/')

    expect(await screen.findByText('Slow Cooker Pulled Pork')).toBeInTheDocument()
    expect(screen.queryByText('Pre-Prep Ahead')).not.toBeInTheDocument()
    expect(screen.queryByText(/≤30m/)).not.toBeInTheDocument()
  })

  it('omits explicit days and overrides when generation was not customized', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/deals': () => ({
        status: 200,
        body: { week_start_date: weekStart, deals: [], last_refreshed_at: null },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: null },
      }),
      'POST /api/v1/meal-plans/generate': () => ({
        status: 201,
        body: planWithRhythm(false),
      }),
    })
    renderApp('/')

    await user.click(await screen.findByRole('button', { name: 'Plan My Week' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meal-plans/generate')).toBe(true),
    )
    const body = calls.find((call) => call.route === 'POST /api/v1/meal-plans/generate')?.body as Record<
      string,
      unknown
    >
    expect(body.days).toBeUndefined()
    expect(body.slot_overrides).toBeUndefined()
    expect(body.dinners_count).toBe(5)
  })

  it('sends explicit customized days after editing only the dinner count', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/deals': () => ({
        status: 200,
        body: { week_start_date: weekStart, deals: [], last_refreshed_at: null },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: null },
      }),
      'POST /api/v1/meal-plans/generate': () => ({
        status: 201,
        body: planWithRhythm(false),
      }),
    })
    renderApp('/')

    await user.click(await screen.findByRole('button', { name: 'Customize this week' }))
    const count = screen.getByLabelText('Dinners this week')
    await user.click(count)
    await user.keyboard('{Control>}a{/Control}2')
    await user.click(screen.getByRole('button', { name: 'Plan My Week' }))

    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meal-plans/generate')).toBe(true),
    )
    const body = calls.find((call) => call.route === 'POST /api/v1/meal-plans/generate')?.body as Record<
      string,
      unknown
    >
    expect(body.days).toEqual([1, 2])
    expect(body.dinners_count).toBe(2)
    expect(body.slot_overrides).toMatchObject({ 0: 'skip', 3: 'skip', 4: 'skip', 5: 'skip', 6: 'skip' })
  })
})
