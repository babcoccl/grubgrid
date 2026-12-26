import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { IntegerStepper } from '../components/IntegerStepper'
import { MealEditor } from '../components/MealEditor'
import { RoutinesManager } from '../components/RoutinesManager'
import { WeeklyPlanSection } from '../components/WeeklyPlanSection'
import { SettingsPage } from '../pages/SettingsPage'
import { ShoppingPage } from '../pages/ShoppingPage'
import { StaplesPage } from '../pages/StaplesPage'
import { ThemeProvider } from '../theme/ThemeProvider'
import { parseOptionalQuantity, parseOptionalWholeMinutes } from '../utils/numberValidation'
import { useState } from 'react'

type HandlerResult = { status: number; body?: unknown }
type Handler = (body: unknown, url: URL) => HandlerResult | Promise<HandlerResult>

const timestamp = '2030-01-01T00:00:00Z'
const weekStart = '2030-01-06'
const safeSafety: Schemas['AllergenAssessment'] = { status: 'safe', hits: [], detected_top9: [] }

function session(overrides: Partial<Schemas['HouseholdOut']> = {}): Schemas['AuthSessionResponse'] {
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
      ...overrides,
    },
    members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
  }
}

function mockApi(routes: Record<string, Handler>, fallback: HandlerResult | null = null) {
  const calls: { route: string; body: unknown; url: URL }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body, url })
    if (!handler) {
      if (fallback) {
        return new Response(JSON.stringify(fallback.body), {
          status: fallback.status,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error(`Unmocked API call: ${route}${url.search}`)
    }
    const result = await handler(body, url)
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return calls
}

function renderWithProviders(ui: React.ReactElement, path = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

function mealDetail(): Schemas['MealDetailOut'] {
  return {
    id: 'meal-1',
    title: 'Tacos',
    source_type: 'text_casual',
    source_url: null,
    prep_minutes: 10,
    cook_minutes: 20,
    pre_prep_notes: null,
    kid_variation_notes: null,
    tags: { proteins: [], cuisines: [], cooking_methods: [], effort_level: null },
    allergen_flags: [],
    safety: safeSafety,
    status: 'active',
    enrichment_status: 'ready',
    enrichment_error: null,
    ingredient_count: 1,
    component_count: 1,
    last_planned_at: null,
    times_planned: 0,
    avg_rating: null,
    created_at: timestamp,
    updated_at: timestamp,
    raw_input: null,
    components: [
      {
        id: 'component-1',
        role: 'main',
        name: 'Taco beef',
        prep_style: 'from_scratch',
        instructions: null,
        recipe_url: null,
        sort_order: 0,
      },
    ],
    ingredients: [
      {
        id: 'ingredient-1',
        canonical_name: 'ground beef',
        display_name: 'Ground beef',
        quantity: 1,
        unit: 'lb',
        category: 'meat',
        is_optional: false,
        for_kid_variation: false,
        default_store_id: null,
        sort_order: 0,
      },
    ],
  }
}

function staple(): Schemas['StapleOut'] {
  return {
    id: 'staple-1',
    canonical_name: 'milk',
    display_name: 'Milk',
    default_quantity: 1,
    default_unit: 'gallon',
    category: 'dairy',
    staple_group: 'breakfast',
    cadence: 'weekly',
    stock_mode: 'buy_regularly',
    default_store_id: null,
    is_active: true,
    preferred_product_url: null,
    notes: null,
    created_at: timestamp,
    updated_at: timestamp,
  }
}

function shoppingList(): Schemas['ShoppingListOut'] {
  return {
    id: 'list-1',
    meal_plan_id: 'plan-1',
    title: 'Weekly Shopping List',
    week_start_date: weekStart,
    status: 'draft',
    created_at: timestamp,
    updated_at: timestamp,
    items: [],
    counts: { needed: 0, have_at_home: 0, in_cart: 0, purchased: 0, total: 0 },
  }
}

describe('UX6-A numeric validation utilities', () => {
  it('parses whole minutes and quantities without coercing malformed input', () => {
    expect(parseOptionalWholeMinutes('')).toEqual({ ok: true, value: null })
    expect(parseOptionalWholeMinutes('30')).toEqual({ ok: true, value: 30 })
    expect(parseOptionalWholeMinutes('abc').ok).toBe(false)
    expect(parseOptionalWholeMinutes('-3.5').ok).toBe(false)
    expect(parseOptionalWholeMinutes('12.5').ok).toBe(false)
    expect(parseOptionalWholeMinutes('1e3').ok).toBe(false)

    expect(parseOptionalQuantity('', { allowFractions: true })).toEqual({ ok: true, value: null })
    expect(parseOptionalQuantity('2.5', { allowFractions: true })).toEqual({ ok: true, value: 2.5 })
    expect(parseOptionalQuantity('.5', { allowFractions: true })).toEqual({ ok: true, value: 0.5 })
    expect(parseOptionalQuantity('3/4', { allowFractions: true })).toEqual({ ok: true, value: 0.75 })
    expect(parseOptionalQuantity('1 1/2', { allowFractions: true })).toEqual({ ok: true, value: 1.5 })
    expect(parseOptionalQuantity('abc', { allowFractions: true }).ok).toBe(false)
    expect(parseOptionalQuantity('-3.5', { allowFractions: true }).ok).toBe(false)
    expect(parseOptionalQuantity('NaN', { allowFractions: true }).ok).toBe(false)
    expect(parseOptionalQuantity('Infinity', { allowFractions: true }).ok).toBe(false)
    expect(parseOptionalQuantity('0', { allowFractions: true }).ok).toBe(false)
    expect(parseOptionalQuantity('0', { allowFractions: true, allowZero: true })).toEqual({ ok: true, value: 0 })
  })
})

describe('UX6-A IntegerStepper', () => {
  it('keeps empty drafts editable, commits clean integers, and respects bounds', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [value, setValue] = useState(5)
      return (
        <>
          <output data-testid="value">{value}</output>
          <IntegerStepper id="count" label="Count" min={1} max={7} value={value} onChange={setValue} />
        </>
      )
    }
    render(<Harness />)
    const input = screen.getByLabelText('Count')

    await user.clear(input)
    expect(input).toHaveValue('')
    await user.type(input, '4')
    expect(input).toHaveValue('4')
    expect(screen.getByTestId('value')).toHaveTextContent('4')

    await user.click(screen.getByRole('button', { name: 'Decrease Count' }))
    expect(screen.getByTestId('value')).toHaveTextContent('3')
    await user.click(screen.getByRole('button', { name: 'Increase Count' }))
    await user.click(screen.getByRole('button', { name: 'Increase Count' }))
    await user.click(screen.getByRole('button', { name: 'Increase Count' }))
    await user.click(screen.getByRole('button', { name: 'Increase Count' }))
    expect(screen.getByTestId('value')).toHaveTextContent('7')
    expect(screen.getByRole('button', { name: 'Increase Count' })).toBeDisabled()

    fireEvent.change(input, { target: { value: 'abc' } })
    expect(screen.getByText('Enter a whole number from 1 to 7.')).toBeInTheDocument()
    expect(screen.getByTestId('value')).toHaveTextContent('7')
  })
})

describe('UX6-A settings inputs', () => {
  it('uses a clean dinner-count draft and validates ZIP before saving', async () => {
    const user = userEvent.setup()
    const calls = mockApi(
      {
        'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
        'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
        'PATCH /api/v1/households/current': (body) => ({ status: 200, body: body }),
      },
      { status: 200, body: [] },
    )
    renderWithProviders(<SettingsPage />)

    const count = await screen.findByLabelText('Dinners per week (1–7)')
    expect(count).toHaveValue('5')
    await user.clear(count)
    expect(count).toHaveValue('')
    await user.type(count, '4')
    expect(count).toHaveValue('4')

    fireEvent.change(count, { target: { value: 'abc' } })
    expect(screen.getByText('Enter a whole number from 1 to 7.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save defaults' })).toBeDisabled()
    fireEvent.change(count, { target: { value: '4' } })

    const zip = screen.getByLabelText('ZIP code')
    await user.type(zip, 'x123456')
    await user.click(screen.getByRole('button', { name: 'Save defaults' }))
    expect(screen.getByText('Enter a 5-digit US ZIP code (or leave blank).')).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(false)

    await user.clear(zip)
    await user.type(zip, '04101')
    await user.click(screen.getByRole('button', { name: 'Save defaults' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body).toMatchObject({
      zip_code: '04101',
      default_dinners_per_week: 4,
    })
  })
})

describe('UX6-A weekly planner dinner count', () => {
  it('preserves Eat Out and Leftovers choices and shows a conflict hint', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: null },
      }),
      'GET /api/v1/meals': () => ({ status: 200, body: [] }),
    })
    renderWithProviders(<WeeklyPlanSection />)

    await user.click(await screen.findByRole('button', { name: 'Customize this week' }))
    const days = screen.getByRole('group', { name: 'Days of the week' })
    expect(days.querySelectorAll('button')).toHaveLength(7)
    await user.click(screen.getByRole('button', { name: /^Tuesday/ }))
    await user.click(screen.getByRole('radio', { name: 'Eat Out' }))
    await user.click(screen.getByRole('button', { name: /^Wednesday/ }))
    await user.click(screen.getByRole('radio', { name: 'Leftovers' }))

    const count = screen.getByLabelText('Dinners this week')
    await user.clear(count)
    expect(count).toHaveValue('')
    await user.type(count, '4')
    expect(count).toHaveValue('4')
    expect(screen.getByRole('button', { name: 'Tuesday · Eat Out' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Wednesday · Leftovers' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Increase Dinners this week' }))
    await user.click(screen.getByRole('button', { name: 'Increase Dinners this week' }))
    expect(count).toHaveValue('6')
    expect(
      screen.getByText('You have 2 nights set to Eat Out or Leftovers — change a day below to plan more dinners.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tuesday · Eat Out' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Wednesday · Leftovers' })).toBeInTheDocument()

    fireEvent.change(count, { target: { value: 'abc' } })
    expect(screen.getByRole('button', { name: 'Plan My Week' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Customize this week' }))
    await user.click(screen.getByRole('button', { name: 'Customize this week' }))
    expect(screen.queryByText('Enter a whole number from 1 to 7.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plan My Week' })).toBeEnabled()
  })
})

describe('UX6-A strict numeric editor validation', () => {
  it('blocks malformed MealEditor minutes and still sends null for intentional clears', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'PATCH /api/v1/meals/meal-1': () => ({ status: 200, body: mealDetail() }),
    })
    renderWithProviders(
      <MealEditor meal={mealDetail()} kidForksEnabled onSaved={() => undefined} onCancel={() => undefined} />,
    )

    const prep = screen.getByLabelText('Prep Minutes')
    await user.clear(prep)
    await user.type(prep, 'abc')
    expect(screen.getByText('Enter whole minutes (0–1440).')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(calls.some((call) => call.route === 'PATCH /api/v1/meals/meal-1')).toBe(false)

    await user.clear(prep)
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/meals/meal-1')).toBe(true))
    expect(calls.find((call) => call.route === 'PATCH /api/v1/meals/meal-1')?.body).toMatchObject({
      prep_minutes: null,
    })
  })

  it('blocks malformed staple quantities and sends null only for intentional clears', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/staples': () => ({ status: 200, body: [staple()] }),
      'GET /api/v1/staples/starter-pack': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'PATCH /api/v1/staples/staple-1': () => ({ status: 200, body: staple() }),
      'POST /api/v1/staples': () => ({ status: 201, body: staple() }),
    })
    renderWithProviders(<StaplesPage />, '/staples')

    await user.type(await screen.findByLabelText('Staple name'), 'Eggs')
    await user.type(screen.getByLabelText('Quantity'), 'bad')
    expect(screen.getByRole('button', { name: /^Add$/ })).toBeDisabled()
    expect(calls.some((call) => call.route === 'POST /api/v1/staples')).toBe(false)
    await user.clear(screen.getByLabelText('Quantity'))

    await user.click(screen.getByRole('button', { name: 'Edit Milk' }))
    const milkRow = screen.getByText('Milk').closest('li')!
    const quantity = within(milkRow).getByLabelText('Quantity')
    await user.clear(quantity)
    await user.type(quantity, 'bad')
    expect(within(milkRow).getByText(/Enter a non-negative quantity/)).toBeInTheDocument()
    expect(within(milkRow).getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(calls.some((call) => call.route === 'PATCH /api/v1/staples/staple-1')).toBe(false)

    await user.clear(quantity)
    await user.click(within(milkRow).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/staples/staple-1')).toBe(true))
    expect(calls.find((call) => call.route === 'PATCH /api/v1/staples/staple-1')?.body).toMatchObject({
      default_quantity: null,
    })
  })

  it('blocks malformed shopping quantities and accepts fractions', async () => {
    const user = userEvent.setup()
    const list = shoppingList()
    const calls = mockApi({
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, shopping_list: list },
      }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: { id: 'plan-1' } },
      }),
      'POST /api/v1/shopping-lists/list-1/items': () => ({ status: 201, body: {} }),
    })
    renderWithProviders(<ShoppingPage />, '/shopping')

    await user.type(await screen.findByLabelText('Item name'), 'Flour')
    await user.type(screen.getByLabelText('Quantity'), 'abc')
    expect(screen.getByText(/Enter a positive quantity/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Item' })).toBeDisabled()
    expect(calls.some((call) => call.route === 'POST /api/v1/shopping-lists/list-1/items')).toBe(false)

    await user.clear(screen.getByLabelText('Quantity'))
    await user.type(screen.getByLabelText('Quantity'), '3/4')
    await user.click(screen.getByRole('button', { name: 'Add Item' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/shopping-lists/list-1/items')).toBe(true),
    )
    expect(calls.find((call) => call.route === 'POST /api/v1/shopping-lists/list-1/items')?.body).toMatchObject({
      quantity: 0.75,
    })
  })

  it('blocks malformed routine quantities and accepts fractions', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/routines': () => ({ status: 200, body: [] }),
      'GET /api/v1/routines/presets': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/people': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'POST /api/v1/routines': () => ({ status: 201, body: {} }),
    })
    renderWithProviders(<RoutinesManager />)

    await user.click(await screen.findByRole('button', { name: /New Routine/ }))
    await user.type(screen.getByLabelText('Title'), 'Breakfast')
    await user.type(screen.getByLabelText('Item 1 name'), 'Oatmeal')
    await user.type(screen.getByLabelText('Item 1 quantity'), 'abc')
    expect(screen.getByText(/Enter a positive quantity/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save routine' })).toBeDisabled()
    expect(calls.some((call) => call.route === 'POST /api/v1/routines')).toBe(false)

    await user.clear(screen.getByLabelText('Item 1 quantity'))
    await user.type(screen.getByLabelText('Item 1 quantity'), '3/4')
    await user.click(screen.getByRole('button', { name: 'Save routine' }))
    await waitFor(() => expect(calls.some((call) => call.route === 'POST /api/v1/routines')).toBe(true))
    expect(calls.find((call) => call.route === 'POST /api/v1/routines')?.body).toMatchObject({
      items: [{ display_name: 'Oatmeal', quantity: 0.75 }],
    })
  })
})
