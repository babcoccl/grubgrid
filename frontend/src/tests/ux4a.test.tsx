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
      allergies_confirmed_at: timestamp,
      allergies: [],
      dislikes: [],
      dietary_notes: null,
      enable_kid_forks: true,
      health_focus: 'balanced',
      nutrition_goals: [],
      complete_meals_with_sides: true,
      show_breakfast_lunch_on_week: true,
      custom_breakfast_options: ['Avocado toast'],
      custom_lunch_options: ['Thermos pasta'],
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function plannerMeal(id: string, title: string, status: 'active' | 'candidate' = 'active'): Schemas['PlanSlotMealOut'] {
  return {
    id,
    title,
    source_type: 'text_casual',
    source_url: null,
    status,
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
          { person_id: 'person-emma', person_name: 'Emma', mode: 'pack', summary: 'Turkey wrap', is_override: false },
          { person_id: 'person-leo', person_name: 'Leo', mode: 'pack', summary: 'PBJ', is_override: false },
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
    generation_summary: { dinners_requested: 1, favorites_count: 1, new_meals_count: 0, deals_considered: 0, warnings: [] },
    slots: [
      slot(0, null),
      slot(1, plannerMeal('meal-tacos', 'Taco Night')),
      slot(2, plannerMeal('meal-new', 'New Pasta', 'candidate')),
      slot(3, null),
      slot(4, null),
      slot(5, null),
      slot(6, null),
    ],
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

function baseRoutes(plan: Schemas['MealPlanOut'] | null) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/meal-plans/current': () => ({ status: 200, body: { week_start_date: weekStart, plan } }),
    'GET /api/v1/meals': () => ({ status: 200, body: [] }),
    'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: weekStart, deals: [], last_refreshed_at: null } }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
    'GET /api/v1/routines': () => ({ status: 200, body: [] }),
  } satisfies Record<string, Handler>
}

describe('ux4a card hierarchy and resilience', () => {
  it('renders + Favorite as a compact pill in the top header of candidate cards, not next to Reroll', async () => {
    mockApi({ ...baseRoutes(makePlan()), 'PATCH /api/v1/meals/meal-new': () => ({ status: 200, body: {} }) })
    renderApp()

    const tuesday = await screen.findByRole('article', { name: 'Tuesday dinner' })
    const pill = within(tuesday).getByRole('button', { name: '+ Favorite' })
    // Top header: the pill sits in the same row as the day badge / cook-time, above the meal title link
    const title = within(tuesday).getByRole('link', { name: 'New Pasta' })
    expect(pill.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Not in the bottom action area next to Reroll
    const reroll = within(tuesday).getByRole('button', { name: /Reroll/ })
    expect(reroll.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()

    // Non-candidate cards have no pill
    const monday = within(screen.getByRole('article', { name: 'Monday dinner' }))
    expect(monday.queryByRole('button', { name: '+ Favorite' })).not.toBeInTheDocument()
  })

  it('orders Breakfast & Lunches above the bottommost FeedbackBar', async () => {
    mockApi(baseRoutes(makePlan()))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const footer = within(monday).getByLabelText('Breakfast and school lunch')
    const feedback = within(monday).getByLabelText('Meal feedback')
    expect(within(feedback).getByRole('button', { name: 'Thumbs up' })).toBeInTheDocument()
    expect(footer.compareDocumentPosition(feedback) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // FeedbackBar is the last interactive section in the card
    expect(feedback.closest('div')?.parentElement?.lastElementChild?.contains(feedback)).toBe(true)
  })

  it('saves curated and custom lunch options via the unified lunch picker', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'PUT /api/v1/meal-plans/plan-1/days/1/lunch': () => ({ status: 200, body: {} }),
      'PATCH /api/v1/households/current': () => ({ status: 200, body: {} }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    // No legacy shopping-item CRUD box on the dinner card
    expect(within(monday).queryByLabelText('Lunch shopping item')).not.toBeInTheDocument()
    expect(within(monday).queryByLabelText('Lunch item role')).not.toBeInTheDocument()

    await user.click(within(monday).getByRole('button', { name: 'Edit lunches for Monday' }))
    const emmaTab = within(monday).getByRole('tab', { name: 'Emma' })
    expect(emmaTab).toHaveClass('min-h-10', 'px-3', 'text-sm')
    await user.click(emmaTab)
    // Curated chip + remembered custom chip are both offered
    await user.click(within(monday).getByRole('button', { name: 'Sandwiches' }))
    expect(within(monday).getByRole('button', { name: 'Thermos pasta' })).toBeInTheDocument()
    // Custom typed option wins over the chip when saved
    await user.clear(within(monday).getByLabelText('Lunch option'))
    await user.type(within(monday).getByLabelText('Lunch option'), 'Thermos pasta')
    expect(within(monday).getByRole('link', { name: 'Manage recurring lunch routines →' })).toHaveAttribute('href', '/staples?tab=routines')
    await user.click(within(monday).getByRole('button', { name: "Save Emma's lunch" }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PUT /api/v1/meal-plans/plan-1/days/1/lunch' &&
            (call.body as { person_id?: string }).person_id === 'person-emma' &&
            (call.body as { notes?: string }).notes === 'Thermos pasta',
        ),
      ).toBe(true),
    )
  })

  it('forgets a remembered custom lunch option via its × button', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'GET /api/v1/households/current': () => ({ status: 200, body: session().household }),
      'PATCH /api/v1/households/current': () => ({ status: 200, body: {} }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    await user.click(within(monday).getByRole('button', { name: 'Edit lunches for Monday' }))
    await user.click(within(monday).getByRole('button', { name: 'Forget Thermos pasta' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PATCH /api/v1/households/current' &&
            Array.isArray((call.body as { custom_lunch_options?: string[] }).custom_lunch_options) &&
            (call.body as { custom_lunch_options: string[] }).custom_lunch_options.length === 0,
        ),
      ).toBe(true),
    )
  })

  it('saves curated and custom breakfast options via the unified breakfast picker', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'PUT /api/v1/meal-plans/plan-1/days/1/breakfast': () => ({ status: 200, body: {} }),
      'PATCH /api/v1/households/current': () => ({ status: 200, body: {} }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    // No legacy shopping-item CRUD box on the dinner card
    expect(within(monday).queryByLabelText('Add breakfast shopping item')).not.toBeInTheDocument()

    await user.click(within(monday).getByRole('button', { name: 'Edit breakfast for Monday' }))
    expect(within(monday).getByRole('link', { name: 'Manage weekly groceries →' })).toBeInTheDocument()
    // Curated chips toggle into the selection
    await user.click(within(monday).getByRole('button', { name: 'Eggs & Toast' }))
    // Remembered custom chip is offered
    expect(within(monday).getByRole('button', { name: 'Avocado toast' })).toBeInTheDocument()
    // Custom input adds a new option to the selection
    await user.type(within(monday).getByLabelText('Breakfast options'), 'Smoothie bowl')
    await user.click(within(monday).getByRole('button', { name: 'Add' }))
    // Saved recipe select stays available
    expect(within(monday).getByLabelText('Prepared breakfast meal')).toBeInTheDocument()
    await user.click(within(monday).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PUT /api/v1/meal-plans/plan-1/days/1/breakfast' &&
            (call.body as { mode?: string }).mode === 'options' &&
            ((call.body as { options_text?: string }).options_text ?? '').includes('Eggs & Toast') &&
            ((call.body as { options_text?: string }).options_text ?? '').includes('Smoothie bowl'),
        ),
      ).toBe(true),
    )
  })

  it('shows a friendly retry banner on network failure instead of spinning forever', async () => {
    mockApi({
      ...baseRoutes(makePlan()),
      'GET /api/v1/meal-plans/current': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    renderApp()

    expect(
      await screen.findByText(/Could not reach SupperGrid right now/, {}, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
