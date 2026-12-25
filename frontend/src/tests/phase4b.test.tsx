import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url?: URL) => { status: number; body?: unknown }

const weekStart = '2030-01-06'
const timestamp = '2030-01-01T00:00:00Z'

const authSession: Schemas['AuthSessionResponse'] = {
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
  },
  members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
}

function plannerMeal(
  id: string,
  title: string,
  imageUrl: string | null,
): Schemas['PlanSlotMealOut'] {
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
    image_url: imageUrl,
    image_source: imageUrl ? 'recipe_source' : null,
    image_attribution_url: imageUrl ? 'https://www.budgetbytes.com/taco-night' : null,
    image_attribution_label: imageUrl ? 'budgetbytes.com' : null,
  } as Schemas['PlanSlotMealOut']
}

function slot(day: number, meal: Schemas['PlanSlotMealOut'] | null): Schemas['MealPlanSlotOut'] {
  const date = new Date('2030-01-06T00:00:00')
  date.setDate(date.getDate() + day)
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
    breakfast: null,
    lunches: [],
  } as Schemas['MealPlanSlotOut']
}

function makePlan(meal: Schemas['PlanSlotMealOut'] | null): Schemas['MealPlanOut'] {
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
    slots: [slot(0, null), slot(1, meal), slot(2, null), slot(3, null), slot(4, null), slot(5, null), slot(6, null)],
    created_at: timestamp,
    updated_at: timestamp,
  }
}

function mealDetail(overrides: Partial<Schemas['MealDetailOut']> = {}): Schemas['MealDetailOut'] {
  return {
    id: 'meal-tacos',
    title: 'Taco Night',
    source_type: 'text_casual',
    source_url: null,
    prep_minutes: 10,
    cook_minutes: 20,
    pre_prep_notes: null,
    kid_variation_notes: null,
    tags: { proteins: ['beef'], cuisines: [], cooking_methods: [], effort_level: 'quick' },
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
    raw_input: 'Tacos',
    reference_recipes: [],
    components: [],
    ingredients: [],
    ...overrides,
  } as Schemas['MealDetailOut']
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const route = `${request.method} ${new URL(request.url).pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}`)
    const isFormData = (request.headers.get('content-type') ?? '').includes('multipart/form-data')
    const body =
      request.method === 'GET' || isFormData
        ? undefined
        : await request.json().catch(() => undefined)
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
    'GET /api/v1/auth/me': () => ({ status: 200, body: authSession }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/meal-plans/current': () => ({
      status: 200,
      body: { week_start_date: weekStart, plan },
    }),
    'GET /api/v1/meals': () => ({ status: 200, body: [] }),
    'GET /api/v1/deals': () => ({
      status: 200,
      body: { week_start_date: weekStart, deals: [], last_refreshed_at: null },
    }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
  } satisfies Record<string, Handler>
}

describe('phase 4b meal photography', () => {
  it('renders the cached photo banner on This Week cards and falls back when unset', async () => {
    const withPhoto = makePlan(plannerMeal('meal-tacos', 'Taco Night', '/api/v1/meals/meal-tacos/image?v=101'))
    mockApi(baseRoutes(withPhoto))
    const { unmount } = renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const photo = within(monday).getByRole('img', { name: 'Taco Night' })
    expect(photo).toHaveAttribute('src', expect.stringContaining('/api/v1/meals/meal-tacos/image?v=101'))
    unmount()

    const noPhoto = makePlan(plannerMeal('meal-tacos', 'Taco Night', null))
    mockApi(baseRoutes(noPhoto))
    renderApp()
    const mondayAgain = await screen.findByRole('article', { name: 'Monday dinner' })
    expect(within(mondayAgain).queryByRole('img', { name: 'Taco Night' })).not.toBeInTheDocument()
    expect(within(mondayAgain).getByRole('link', { name: 'Taco Night' })).toBeInTheDocument()
  })

  it('shows the hero photo on the meal detail page and wires Try another photo to refresh-image', async () => {
    const user = userEvent.setup()
    const detail = mealDetail({
      image_url: '/api/v1/meals/meal-tacos/image?v=101',
      image_source: 'recipe_reference',
      image_attribution_url: 'https://www.skinnytaste.com/tacos',
      image_attribution_label: 'skinnytaste.com',
    } as Partial<Schemas['MealDetailOut']>)
    const calls = mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals/meal-tacos': () => ({ status: 200, body: detail }),
      'GET /api/v1/meals/meal-tacos/feedback': () => ({ status: 200, body: [] }),
      'POST /api/v1/meals/meal-tacos/refresh-image': () => ({
        status: 200,
        body: mealDetail({
          image_url: '/api/v1/meals/meal-tacos/image?v=202',
          image_source: 'recipe_reference',
          image_attribution_url: 'https://www.skinnytaste.com/tacos',
          image_attribution_label: 'skinnytaste.com',
        } as Partial<Schemas['MealDetailOut']>),
      }),
    })
    renderApp('/meals/meal-tacos')

    const hero = await screen.findByRole('img', { name: 'Taco Night' })
    expect(hero).toHaveAttribute('src', expect.stringContaining('/api/v1/meals/meal-tacos/image?v=101'))

    await user.click(screen.getByRole('button', { name: /Try another photo/ }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/meal-tacos/refresh-image')).toBe(true),
    )
  })

  it('UX6-D: renders an in-flow photo fallback after the cached image fails', async () => {
    const detail = mealDetail({
      image_url: '/api/v1/meals/meal-tacos/image?v=broken',
      image_source: 'recipe_reference',
      image_attribution_url: 'https://www.skinnytaste.com/tacos',
      image_attribution_label: 'skinnytaste.com',
    } as Partial<Schemas['MealDetailOut']>)
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals/meal-tacos': () => ({ status: 200, body: detail }),
      'GET /api/v1/meals/meal-tacos/feedback': () => ({ status: 200, body: [] }),
    })
    renderApp('/meals/meal-tacos')

    const hero = await screen.findByRole('img', { name: 'Taco Night' })
    fireEvent.error(hero)

    const caption = await screen.findByText('Photo unavailable')
    expect(screen.queryByRole('img', { name: 'Taco Night' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Try another photo/ })).toHaveClass('min-h-10')
    expect(screen.getByLabelText('Upload photo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove photo' })).toHaveClass('min-h-10')
    const title = screen.getByRole('heading', { name: 'Taco Night', level: 1 })
    expect(title.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const jump = screen.getByRole('button', { name: 'Jump to Ingredients & Steps' })
    expect(jump.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders Photo · domain attribution for recipe_source photos on This Week cards', async () => {
    const withPhoto = makePlan(plannerMeal('meal-tacos', 'Taco Night', '/api/v1/meals/meal-tacos/image?v=101'))
    mockApi(baseRoutes(withPhoto))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const pill = within(monday).getByRole('link', { name: 'Photo · budgetbytes.com' })
    expect(pill).toHaveAttribute('href', 'https://www.budgetbytes.com/taco-night')
    expect(pill).toHaveAttribute('target', '_blank')
    expect(pill).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('renders Similar dish · domain attribution for recipe_reference photos and none for uploads', async () => {
    const detail = mealDetail({
      image_url: '/api/v1/meals/meal-tacos/image?v=101',
      image_source: 'recipe_reference',
      image_attribution_url: 'https://www.skinnytaste.com/tacos',
      image_attribution_label: 'skinnytaste.com',
    } as Partial<Schemas['MealDetailOut']>)
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals/meal-tacos': () => ({ status: 200, body: detail }),
      'GET /api/v1/meals/meal-tacos/feedback': () => ({ status: 200, body: [] }),
    })
    const { unmount } = renderApp('/meals/meal-tacos')

    const pill = await screen.findByRole('link', { name: 'Similar dish · skinnytaste.com' })
    expect(pill).toHaveAttribute('href', 'https://www.skinnytaste.com/tacos')
    expect(pill).toHaveAttribute('target', '_blank')
    expect(pill).toHaveAttribute('rel', expect.stringContaining('noopener'))
    unmount()

    const uploadDetail = mealDetail({
      image_url: '/api/v1/meals/meal-tacos/image?v=303',
      image_source: 'upload',
      image_attribution_url: null,
      image_attribution_label: null,
    } as Partial<Schemas['MealDetailOut']>)
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals/meal-tacos': () => ({ status: 200, body: uploadDetail }),
      'GET /api/v1/meals/meal-tacos/feedback': () => ({ status: 200, body: [] }),
    })
    renderApp('/meals/meal-tacos')
    await screen.findByRole('img', { name: 'Taco Night' })
    expect(screen.queryByRole('link', { name: /Photo ·/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Similar dish ·/ })).not.toBeInTheDocument()
  })

  it('renders no attribution link for non-http attribution URLs', async () => {
    const detail = mealDetail({
      image_url: '/api/v1/meals/meal-tacos/image?v=101',
      image_source: 'recipe_source',
      image_attribution_url: 'javascript:alert(1)',
      image_attribution_label: 'evil.example.com',
    } as Partial<Schemas['MealDetailOut']>)
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals/meal-tacos': () => ({ status: 200, body: detail }),
      'GET /api/v1/meals/meal-tacos/feedback': () => ({ status: 200, body: [] }),
    })
    renderApp('/meals/meal-tacos')
    await screen.findByRole('img', { name: 'Taco Night' })
    expect(screen.queryByRole('link', { name: /evil\.example\.com/ })).not.toBeInTheDocument()
  })

  it('shows the legacy stock-photo banner on /meals and wires cleanup actions', async () => {
    const user = userEvent.setup()
    const legacyMeal = mealDetail({
      id: 'meal-legacy',
      image_url: '/api/v1/meals/meal-legacy/image?v=1',
      image_source: 'pixabay',
    } as Partial<Schemas['MealDetailOut']>)
    const calls = mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals': () => ({ status: 200, body: [legacyMeal] }),
      'POST /api/v1/meals/photos/clear-stock': () => ({ status: 200, body: { cleared_count: 1 } }),
      'POST /api/v1/meals/photos/refresh': () => ({
        status: 200,
        body: { queued_count: 1, cleared_legacy_count: 1 },
      }),
    })
    renderApp('/meals')

    await screen.findByText(/1 meal\(s\) still have older stock photos/)
    await user.click(screen.getByRole('button', { name: 'Replace with recipe photos' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/photos/refresh')).toBe(true),
    )
    await user.click(screen.getByRole('button', { name: 'Clear stock photos' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/photos/clear-stock')).toBe(true),
    )
  })

  it('falls back to find/upload controls when the meal has no cached photo', async () => {
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meals/meal-tacos': () => ({ status: 200, body: mealDetail() }),
      'GET /api/v1/meals/meal-tacos/feedback': () => ({ status: 200, body: [] }),
    })
    renderApp('/meals/meal-tacos')

    await screen.findByText('Taco Night')
    expect(screen.queryByRole('img', { name: 'Taco Night' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Find a photo/ })).toBeInTheDocument()
  })
})
