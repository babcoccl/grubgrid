import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url: URL) => { status: number; body?: unknown }
type Insights = Schemas['HouseholdInsightsOut']
type Plan = Schemas['MealPlanOut']
type Slot = Schemas['MealPlanSlotOut']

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

function populatedInsights(): Insights {
  return {
    overview: {
      total_active_meals: 12,
      meals_with_kid_forks: 6,
      kid_fork_coverage_pct: 50,
      total_plans_locked: 5,
      total_feedback_count: 18,
      blocked_meals_count: 1,
      source_breakdown: [
        { label: 'text_casual', count: 7 },
        { label: 'recipe_url', count: 3 },
        { label: 'ai_discovered', count: 2 },
      ],
    },
    top_favorites: [
      {
        meal_id: 'm1',
        title: 'Taco Night',
        avg_rating: 4.8,
        times_planned: 9,
        last_planned_at: '2030-01-01T00:00:00Z',
        kid_variation_notes: 'Plain beef portion',
        source_type: 'text_casual',
      },
      {
        meal_id: 'm2',
        title: 'Sheet Pan Chicken',
        avg_rating: 4.5,
        times_planned: 6,
        last_planned_at: '2030-01-02T00:00:00Z',
        kid_variation_notes: null,
        source_type: 'recipe_url',
      },
    ],
    overdue_favorites: [
      {
        meal_id: 'm3',
        title: 'Baked Ziti',
        avg_rating: 4.9,
        times_planned: 7,
        days_since_planned: 34,
        last_planned_at: '2029-12-01T00:00:00Z',
      },
    ],
    deal_utilization: {
      weeks_analyzed: 8,
      plans_in_window: 4,
      plans_using_deals: 3,
      deal_matched_dinners: 9,
      shopping_items_on_sale: 14,
      top_deal_stores: [
        { store_id: 's1', store_name: 'Hannaford', store_slug: 'hannaford', matched_count: 11 },
        { store_id: 's2', store_name: 'Aldi', store_slug: 'aldi', matched_count: 5 },
      ],
    },
    top_proteins: [
      { label: 'chicken', count: 5 },
      { label: 'beef', count: 3 },
    ],
    top_cuisines: [
      { label: 'italian', count: 4 },
      { label: 'mexican', count: 3 },
    ],
  }
}

function emptyInsights(): Insights {
  return {
    overview: {
      total_active_meals: 0,
      meals_with_kid_forks: 0,
      kid_fork_coverage_pct: 0,
      total_plans_locked: 0,
      total_feedback_count: 0,
      blocked_meals_count: 0,
      source_breakdown: [],
    },
    top_favorites: [],
    overdue_favorites: [],
    deal_utilization: {
      weeks_analyzed: 8,
      plans_in_window: 0,
      plans_using_deals: 0,
      deal_matched_dinners: 0,
      shopping_items_on_sale: 0,
      top_deal_stores: [],
    },
    top_proteins: [],
    top_cuisines: [],
  }
}

function slot(day: number): Slot {
  return {
    id: `slot-${day}`,
    day_of_week: day,
    slot_date: '2030-01-06',
    meal_period: 'dinner',
    slot_type: 'planned_meal',
    meal_id: null,
    meal: null,
    custom_kid_notes: null,
    custom_pre_prep_notes: null,
    reasoning_badge: null,
    matched_deals: [],
  }
}

function draftPlan(): Plan {
  return {
    id: 'plan-1',
    week_start_date: '2030-01-06',
    status: 'draft',
    locked_at: null,
    generation_summary: {
      dinners_requested: 5,
      favorites_count: 1,
      new_meals_count: 1,
      deals_considered: 1,
      warnings: [],
    },
    slots: [0, 1, 2, 3, 4, 5, 6].map(slot),
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
  }
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; query: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}${url.search}`)
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, query: url.search, body })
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

function insightsRoutes(insights: Insights, plan: Plan | null, extra: Record<string, Handler> = {}) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
    'GET /api/v1/insights/summary': () => ({ status: 200, body: insights }),
    'GET /api/v1/meal-plans/current': () => ({
      status: 200,
      body: { week_start_date: '2030-01-06', plan },
    }),
    ...extra,
  }
}

describe('kitchen insights page', () => {
  it('renders populated overview, hits, overdue favorites, deal wins, and taste mix', async () => {
    mockApi(insightsRoutes(populatedInsights(), draftPlan()))
    renderApp('/insights')

    expect(await screen.findByText('Kitchen Insights')).toBeInTheDocument()
    // Overview stat cards
    expect(screen.getByText('Meals in Library')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('1 blocked for safety')).toBeInTheDocument()
    expect(screen.getByText('Kid-Fork Ready')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('Weeks Locked')).toBeInTheDocument()
    expect(screen.getByText('Deal-Powered Dinners')).toBeInTheDocument()
    expect(screen.getByText('14 sale items shopped')).toBeInTheDocument()

    // Overdue favorites
    const overdueSection = screen.getByRole('region', { name: /Bring These Back/i })
    expect(within(overdueSection).getByText('Baked Ziti')).toBeInTheDocument()
    expect(within(overdueSection).getByText('34 days ago')).toBeInTheDocument()

    // Top family hits
    const hitsSection = screen.getByRole('region', { name: /Top Family Hits/i })
    expect(within(hitsSection).getByText('Taco Night')).toBeInTheDocument()
    expect(within(hitsSection).getByText('4.8')).toBeInTheDocument()
    expect(within(hitsSection).getByText('Kid Fork')).toBeInTheDocument()

    // Store deal wins with emblems
    const dealsSection = screen.getByRole('region', { name: /Weekly Deal Wins/i })
    expect(within(dealsSection).getByText('Hannaford')).toBeInTheDocument()
    expect(within(dealsSection).getByText('Aldi')).toBeInTheDocument()
    expect(within(dealsSection).getByText('11')).toBeInTheDocument()
    expect(within(dealsSection).getByText(/3 of 4 plans/)).toBeInTheDocument()

    // Taste mix bars
    const mixSection = screen.getByRole('region', { name: /Rotation/ })
    expect(within(mixSection).getByText('Chicken')).toBeInTheDocument()
    expect(within(mixSection).getByText('Italian')).toBeInTheDocument()
    expect(within(mixSection).getByText('Casual')).toBeInTheDocument()
    expect(within(mixSection).getByText('AI Discovered')).toBeInTheDocument()
  })

  it('switches the lookback window', async () => {
    const user = userEvent.setup()
    const calls = mockApi(insightsRoutes(populatedInsights(), draftPlan()))
    renderApp('/insights')
    await screen.findByText('Kitchen Insights')

    const sixteenWeeks = screen.getByRole('button', { name: '16 weeks' })
    expect(sixteenWeeks).toHaveClass('min-h-10', 'px-3')
    expect(sixteenWeeks.parentElement).toHaveClass('gap-2')
    await user.click(sixteenWeeks)
    // The selector stays mounted while the new window loads, so its pill can glide.
    expect(sixteenWeeks).toBeInTheDocument()
    expect(sixteenWeeks).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => {
      expect(calls.some((c) => c.route === 'GET /api/v1/insights/summary' && c.query.includes('weeks=16'))).toBe(true)
    })
    await user.click(screen.getByRole('button', { name: '4 weeks' }))
    await waitFor(() => {
      expect(calls.some((c) => c.route === 'GET /api/v1/insights/summary' && c.query.includes('weeks=4'))).toBe(true)
    })
  })

  it('adds an overdue favorite to this week via the day picker', async () => {
    const user = userEvent.setup()
    const plan = draftPlan()
    // Monday already has a planned dinner: it must not be offered as an open day.
    plan.slots[1] = { ...slot(1), meal_id: 'm9' }
    const calls = mockApi(
      insightsRoutes(populatedInsights(), plan, {
        'PATCH /api/v1/meal-plans/plan-1/slots/slot-2': () => ({ status: 200, body: slot(2) }),
      }),
    )
    renderApp('/insights')
    await screen.findByText('Baked Ziti')

    await user.click(screen.getByRole('button', { name: /Add Baked Ziti to this week/i }))
    expect(await screen.findByRole('button', { name: 'Mon' })).toBeDisabled()
    const tuesday = await screen.findByRole('button', { name: 'Tue' })
    expect(tuesday).toHaveClass('min-h-10')
    expect(tuesday.parentElement).toHaveClass('w-56', 'grid-cols-4')
    await user.click(tuesday)

    await waitFor(() => {
      const patch = calls.find((c) => c.route === 'PATCH /api/v1/meal-plans/plan-1/slots/slot-2')
      expect(patch).toBeDefined()
      expect((patch?.body as { meal_id: string }).meal_id).toBe('m3')
    })
    expect(await screen.findByText(/Added Tue/)).toBeInTheDocument()
  })

  it('renders a friendly empty state for brand-new households', async () => {
    mockApi(insightsRoutes(emptyInsights(), null))
    renderApp('/insights')

    expect(await screen.findByText('Your kitchen story starts here')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add Meals' })).toHaveAttribute('href', '/meals')
    expect(screen.getByRole('link', { name: 'Plan My Week' })).toHaveAttribute('href', '/')
  })

  it('shows positive rotation message when nothing is overdue', async () => {
    const insights = { ...populatedInsights(), overdue_favorites: [] }
    mockApi(insightsRoutes(insights, null))
    renderApp('/insights')

    expect(await screen.findByText(/Nice rotation/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Bring These Back/ })).not.toBeInTheDocument()
  })

  it('spotlights the top-rated meal and draws the kid-fork ring and deal adoption bar', async () => {
    mockApi(insightsRoutes(populatedInsights(), null))
    renderApp('/insights')

    const spotlight = within(await screen.findByRole('region', { name: 'Top-rated family meal' }))
    expect(spotlight.getByRole('link', { name: 'Taco Night' })).toHaveAttribute('href', '/meals/m1')
    expect(spotlight.getByText('4.8 average rating · planned 9 times')).toBeInTheDocument()

    const kidFork = screen.getByLabelText('Kid-Fork Ready')
    expect(within(kidFork).getByText('6 of 12 meals')).toBeInTheDocument()
    expect(kidFork.querySelector('[stroke-dashoffset="50"]')).toBeInTheDocument()

    expect(screen.getByRole('progressbar', { name: 'Deal adoption' })).toHaveAttribute('aria-valuetext', '3 of 4')
  })

  it('shows a neutral ring without meals and no spotlight without ratings', async () => {
    const insights = populatedInsights()
    insights.overview = { ...insights.overview, total_active_meals: 0, meals_with_kid_forks: 0, kid_fork_coverage_pct: 0 }
    insights.top_favorites = [{ ...insights.top_favorites[0]!, avg_rating: null }]
    insights.deal_utilization = { ...insights.deal_utilization, plans_in_window: 0, plans_using_deals: 0 }
    mockApi(insightsRoutes(insights, null))
    renderApp('/insights')

    const kidFork = await screen.findByLabelText('Kid-Fork Ready')
    expect(within(kidFork).getByText('—')).toBeInTheDocument()
    expect(kidFork.querySelector('[stroke-dashoffset]')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Top-rated family meal' })).not.toBeInTheDocument()
    expect(screen.getByText('No plans in the last 8 weeks.')).toBeInTheDocument()
  })
})
