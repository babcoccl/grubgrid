import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url?: URL) => { status: number; body?: unknown }

const timestamp = '2030-01-01T00:00:00Z'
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

function session(): Schemas['AuthSessionResponse'] {
  return {
    user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
    role: 'owner',
    allow_third_party_store_logos: true,
    household: {
      id: 'h1',
      appliances: ['oven'],
      name: 'The Smiths',
      zip_code: null,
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
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function routineOut(overrides: Partial<Schemas['RoutineTemplateOut']>): Schemas['RoutineTemplateOut'] {
  return {
    id: 'routine-1',
    period: 'school_lunch',
    title: "Emma's School Lunchbox",
    person_id: person.id,
    person_name: 'Emma',
    person_role: 'kid',
    active_days: [1, 2, 3, 4, 5],
    is_active: true,
    notes: null,
    external_calendar_meta: {},
    sort_order: 0,
    items: [],
    created_at: timestamp,
    updated_at: timestamp,
    ...overrides,
  }
}

function routineItem(overrides: Partial<Schemas['RoutineItemOut']>): Schemas['RoutineItemOut'] {
  return {
    id: 'routine-item-1',
    canonical_name: 'breakfast cereal — frosted flakes',
    display_name: 'Breakfast cereal — Frosted Flakes',
    quantity: 1,
    unit: 'box',
    category: 'pantry',
    default_store_id: null,
    store_name: null,
    store_slug: null,
    per_occurrence: false,
    item_role: 'main',
    sort_order: 0,
    ...overrides,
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

describe('phase 3c routines manager', () => {
  it('creates a per-person school lunch routine, displays its badge, and toggles active state', async () => {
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
      'POST /api/v1/routines': (body) => {
        const request = body as Schemas['RoutineTemplateCreateRequest']
        routines = [
          routineOut({
            title: request.title,
            period: request.period,
            person_id: request.person_id ?? null,
            active_days: request.active_days,
            items: (request.items ?? []).map((item, index) =>
              routineItem({ ...item, id: `item-${index}`, canonical_name: item.display_name.toLowerCase() }),
            ),
          }),
        ]
        return { status: 201, body: routines[0] }
      },
      'PATCH /api/v1/routines/routine-1': (body) => {
        routines = routines.map((routine) => ({ ...routine, is_active: (body as { is_active: boolean }).is_active }))
        return { status: 200, body: routines[0] }
      },
    })
    renderApp('/staples?tab=routines')

    await user.click(await screen.findByRole('button', { name: /New Routine/ }))
    await user.type(screen.getByLabelText('Title'), "Emma's School Lunchbox")
    await user.selectOptions(screen.getByLabelText('Type'), 'school_lunch')
    await user.selectOptions(screen.getByLabelText('For Person'), person.id)
    await user.type(screen.getByLabelText('Item 1 name'), 'Breakfast cereal — Frosted Flakes')
    await user.type(screen.getByLabelText('Item 1 quantity'), '1')
    await user.type(screen.getByLabelText('Item 1 unit'), 'box')
    await user.click(screen.getByRole('button', { name: 'Save routine' }))

    await waitFor(() => expect(calls.some((call) => call.route === 'POST /api/v1/routines')).toBe(true))
    expect(await screen.findByText('Emma')).toBeInTheDocument()
    expect(screen.getByText('Breakfast cereal — Frosted Flakes')).toBeInTheDocument()
    expect(screen.getByText(/per week/)).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: "Emma's School Lunchbox active" }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'PATCH /api/v1/routines/routine-1' &&
            (call.body as { is_active?: boolean }).is_active === false,
        ),
      ).toBe(true),
    )
  })
})

describe('phase 3c shopping provenance', () => {
  it('displays combined meal and routine provenance cleanly', async () => {
    const item = {
      id: 'item-milk',
      store_id: null,
      store_name: null,
      store_slug: null,
      is_primary_curbside: false,
      store_search_url: null,
      canonical_name: 'milk',
      display_name: 'Milk',
      quantity: 2,
      unit: 'gallon',
      quantity_display: '2 gallon',
      category: 'dairy',
      source_type: 'meal',
      source_meal_ids: ['meal-1'],
      source_meal_titles: ['Tacos'],
      source_routine_titles: ['Weekday Cereal'],
      deal_badge: null,
      status: 'needed',
      in_pantry: false,
      preferred_product_url: null,
      preferred_product_label: null,
      sort_order: 0,
    } satisfies Schemas['ShoppingListItemOut']
    const list = {
      id: 'list-1',
      meal_plan_id: 'plan-1',
      title: 'Weekly Shopping List',
      week_start_date: '2030-01-06',
      status: 'draft',
      created_at: timestamp,
      updated_at: timestamp,
      items: [item],
      counts: { needed: 1, have_at_home: 0, in_cart: 0, purchased: 0, total: 1 },
    }
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', shopping_list: list },
      }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', plan: { id: 'plan-1' } },
      }),
    })
    renderApp('/shopping')

    expect(await screen.findByText('For: Tacos · Routine: Weekday Cereal')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh from This Week' })).toBeInTheDocument()
  })
})
