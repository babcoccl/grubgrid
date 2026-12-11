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
      show_breakfast_lunch_on_week: true,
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

  it('adds a per-kid lunch shopping item via the lunches ✎ editor', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'POST /api/v1/routines': () => ({ status: 201, body: { id: 'r1' } }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    await user.click(within(monday).getByRole('button', { name: 'Edit lunches for Monday' }))
    await user.click(within(monday).getByRole('tab', { name: 'Emma' }))
    await user.type(within(monday).getByLabelText('Lunch shopping item'), 'Peanut butter')
    await user.click(within(monday).getByRole('button', { name: 'Add' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/routines' &&
            (call.body as { person_id?: string }).person_id === 'person-emma' &&
            (call.body as { period?: string }).period === 'school_lunch' &&
            (call.body as { items?: { display_name: string; item_role: string }[] }).items?.some(
              (item) => item.display_name === 'Peanut butter' && item.item_role === 'main',
            ),
        ),
      ).toBe(true),
    )
  })

  it('adds a breakfast shopping item via the breakfast ✎ editor', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const calls = mockApi({
      ...baseRoutes(plan),
      'POST /api/v1/routines': () => ({ status: 201, body: { id: 'r1' } }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    await user.click(within(monday).getByRole('button', { name: 'Edit breakfast for Monday' }))
    await user.type(within(monday).getByLabelText('Add breakfast shopping item'), 'Oatmeal')
    await user.click(within(monday).getByRole('button', { name: 'Add' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/routines' &&
            (call.body as { period?: string }).period === 'breakfast' &&
            (call.body as { items?: { display_name: string }[] }).items?.some(
              (item) => item.display_name === 'Oatmeal',
            ),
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
