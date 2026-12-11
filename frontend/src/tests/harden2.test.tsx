import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown) => { status: number; body?: unknown }

const safeSafety: Schemas['AllergenAssessment'] = { status: 'safe', hits: [], detected_top9: [] }
const blockedSafety: Schemas['AllergenAssessment'] = {
  status: 'blocked_allergen',
  hits: [{ allergen: 'peanuts', ingredient: 'peanut butter', reason: 'contains peanuts', severity: 'confirmed' }],
  detected_top9: ['peanuts'],
}

function session(allergiesConfirmed = true): Schemas['AuthSessionResponse'] {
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
      default_new_meal_ratio: 0.6,
      allergies_confirmed_at: allergiesConfirmed ? '2030-01-01T00:00:00Z' : null,
      allergies: ['peanuts'],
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

function mealSummary(overrides: Partial<Schemas['MealSummaryOut']> = {}): Schemas['MealSummaryOut'] {
  return {
    id: 'm1',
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
    ingredient_count: 2,
    component_count: 1,
    last_planned_at: null,
    times_planned: 0,
    avg_rating: null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    ...overrides,
  }
}

/** Lenient mock: unmocked GETs return empty arrays so secondary queries stay quiet. */
function mockApi(routes: Record<string, Handler>) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const route = `${request.method} ${new URL(request.url).pathname}`
    const handler = routes[route]
    if (!handler) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const result = handler(request.method === 'GET' ? undefined : await request.json().catch(() => undefined))
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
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

function slotWithMeal(meal: Schemas['PlanSlotMealOut']): Schemas['MealPlanSlotOut'] {
  return {
    id: 'slot-1',
    day_of_week: 1,
    slot_date: '2030-01-06',
    meal_period: 'dinner',
    slot_type: 'planned_meal',
    meal_id: meal.id,
    meal,
    custom_kid_notes: null,
    custom_pre_prep_notes: null,
    reasoning_badge: null,
    matched_deals: [],
  }
}

function planWithSlot(slot: Schemas['MealPlanSlotOut']): Schemas['MealPlanOut'] {
  return {
    id: 'plan-1',
    week_start_date: '2030-01-06',
    status: 'draft',
    locked_at: null,
    generation_summary: { dinners_requested: 1, favorites_count: 1, new_meals_count: 0, deals_considered: 0, warnings: [] },
    slots: [slot],
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
  }
}

function plannerMeal(overrides: Partial<Schemas['PlanSlotMealOut']> = {}): Schemas['PlanSlotMealOut'] {
  return {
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
    recipe_summary: null,
    ...overrides,
  }
}

describe('HARDEN-2 registration routing', () => {
  it('redirects a brand-new non-invited registration straight into /onboarding', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 401, body: { detail: 'Not authenticated' } }),
      'POST /api/v1/auth/register': () => ({ status: 201, body: session(false) }),
    })
    renderApp('/register')

    await user.type(await screen.findByLabelText('Display name'), 'Alex')
    await user.type(screen.getByLabelText(/Household name/), 'The Smiths')
    await user.type(screen.getByLabelText('Email'), 'alex@example.com')
    await user.type(screen.getByLabelText('Password'), 'long-enough-password')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByRole('heading', { name: 'Set up The Smiths' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'This Week' })).not.toBeInTheDocument()
  })

  it('redirects an invited registration to This Week instead of onboarding', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 401, body: { detail: 'Not authenticated' } }),
      'POST /api/v1/auth/register': () => ({ status: 201, body: session(false) }),
    })
    renderApp('/register?invite=tok-123')

    await user.type(await screen.findByLabelText('Display name'), 'Sam')
    await user.type(screen.getByLabelText('Email'), 'sam@example.com')
    await user.type(screen.getByLabelText('Password'), 'long-enough-password')
    await user.click(screen.getByRole('button', { name: 'Join household' }))

    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Set up The Smiths' })).not.toBeInTheDocument()
  })
})

describe('HARDEN-2 planner hardening', () => {
  const plannerRoutes = (meals: Schemas['MealSummaryOut'][], slotMeal = plannerMeal()) => ({
    'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
    'GET /api/v1/meal-plans/current': () => ({
      status: 200,
      body: { week_start_date: '2030-01-06', plan: planWithSlot(slotWithMeal(slotMeal)) },
    }),
    'GET /api/v1/meals': () => ({ status: 200, body: meals }),
    'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
  })

  it('omits hard-blocked allergen meals from the Pick a saved meal picker', async () => {
    const user = userEvent.setup()
    mockApi(
      plannerRoutes([
        mealSummary({ id: 'm1', title: 'Beef Tacos' }),
        mealSummary({ id: 'm2', title: 'Peanut Noodles', safety: blockedSafety }),
      ]),
    )
    renderApp('/')

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    await user.click(within(monday).getByRole('button', { name: 'More reroll options for Monday' }))
    await user.click(within(monday).getByRole('menuitem', { name: 'Pick a saved meal…' }))
    const picker = within(monday).getByRole('combobox', { name: 'Pick a saved meal for Monday' })
    expect(within(picker).getByRole('option', { name: 'Beef Tacos' })).toBeInTheDocument()
    expect(within(picker).queryByRole('option', { name: 'Peanut Noodles' })).not.toBeInTheDocument()
  })

  it('shows the enrichment notice and Writing full recipe status on pending cards', async () => {
    mockApi(
      plannerRoutes(
        [mealSummary()],
        plannerMeal({
          enrichment_status: 'pending',
          enrichment_notice: 'This site was blocked — generating meal based on title…',
        }),
      ),
    )
    renderApp('/')

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    expect(within(monday).getByText('This site was blocked — generating meal based on title…')).toBeInTheDocument()
    expect(within(monday).getByText('Writing full recipe…')).toBeInTheDocument()
  })
})

describe('HARDEN-2 settings accessibility states', () => {
  it('exposes the ratio slider and pressed state on allergy chips', async () => {
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
    })
    renderApp('/settings')

    const defaults = await screen.findByRole('region', { name: 'Household & Planning Defaults' })
    expect(within(defaults).getByLabelText('New meal ratio')).toHaveValue('60')
    expect(within(defaults).getByText('60% — Mostly new ideas')).toBeInTheDocument()

    const allergyRegion = screen.getByRole('region', { name: 'Allergies & Food Preferences' })
    expect(within(allergyRegion).getByRole('button', { name: 'peanuts' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(allergyRegion).getByRole('button', { name: 'milk' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('HARDEN-2 enrichment notice display', () => {
  const noticeMeal = mealSummary({
    id: 'm1',
    title: 'Tacos',
    source_url: 'https://budgetbytes.com/tacos',
    enrichment_notice: 'This site was blocked — generated meal based on title.',
  })

  it('renders the notice on Meals cards without hiding the source link', async () => {
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/meals': () => ({ status: 200, body: [noticeMeal] }),
    })
    renderApp('/meals')

    expect(await screen.findByText('This site was blocked — generated meal based on title.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tacos' })).toBeInTheDocument()
  })

  it('renders the notice on Meal Detail and keeps the original recipe link', async () => {
    mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/meals/m1': () => ({
        status: 200,
        body: {
          ...noticeMeal,
          raw_input: 'tacos',
          components: [],
          ingredients: [],
        },
      }),
      'GET /api/v1/meals/m1/feedback': () => ({ status: 200, body: [] }),
    })
    renderApp('/meals/m1')

    expect(await screen.findByText('This site was blocked — generated meal based on title.')).toBeInTheDocument()
    const source = screen.getByRole('link', { name: 'Open Original Recipe' })
    expect(source).toHaveAttribute('href', 'https://budgetbytes.com/tacos')
  })
})
