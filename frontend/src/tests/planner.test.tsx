import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type HandlerResult = { status: number; body?: unknown }
type Handler = (body: unknown) => HandlerResult | Promise<HandlerResult>
type Plan = Schemas['MealPlanOut']
type Slot = Schemas['MealPlanSlotOut']
type MealSummary = Schemas['MealSummaryOut']

const weekStart = '2030-01-06'
const safeSafety: Schemas['AllergenAssessment'] = { status: 'safe', hits: [], detected_top9: [] }

// Tonight is resolved in the household timezone, not the test runner's.
function householdTodayIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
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
      zip_code: '04043',
      timezone: 'America/New_York',
      default_dinners_per_week: 5,
      default_new_meal_ratio: 0.35,
      allergies_confirmed_at: allergiesConfirmed ? '2030-01-01T00:00:00Z' : null,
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

function plannerMeal(
  id: string,
  title: string,
  status: 'active' | 'candidate',
): Schemas['PlanSlotMealOut'] {
  return {
    id,
    title,
    source_type: status === 'candidate' ? 'ai_discovered' : 'text_casual',
    source_url: null,
    status,
    prep_minutes: 10,
    cook_minutes: 20,
    kid_variation_notes: status === 'candidate' ? 'Plain chicken portion.' : 'Plain taco beef.',
    pre_prep_notes: status === 'candidate' ? 'Chop vegetables ahead.' : 'Chop toppings ahead.',
    tags: { proteins: ['chicken'], cuisines: ['american'], cooking_methods: [], effort_level: 'quick' },
    ingredient_count: 3,
    enrichment_status: status === 'candidate' ? 'pending' : 'ready',
    recipe_summary: status === 'active' ? 'Brown seasoned taco beef in a skillet.' : null,
  }
}

function slot(day: number, meal: Schemas['PlanSlotMealOut'] | null, type = meal ? 'planned_meal' : 'skip'): Slot {
  const date = new Date('2030-01-06T00:00:00')
  date.setDate(date.getDate() + day)
  return {
    id: `slot-${day}`,
    day_of_week: day,
    slot_date: date.toISOString().slice(0, 10),
    meal_period: 'dinner',
    slot_type: type,
    meal_id: meal?.id ?? null,
    meal,
    custom_kid_notes: null,
    custom_pre_prep_notes: null,
    reasoning_badge: meal ? (day === 1 ? 'Family favorite on sale' : 'New sale-inspired idea') : null,
    matched_deals:
      day === 1 && meal
        ? [{ id: 'deal-1', store_name: 'Hannaford', item_name: 'Chicken thighs', sale_price_text: '$1.99/lb' }]
        : [],
  }
}

function makePlan(status = 'draft'): Plan {
  const monday = plannerMeal('meal-tacos', 'Taco Night', 'active')
  const tuesday = plannerMeal('meal-sheet-pan', 'Sheet Pan Chicken', 'candidate')
  return {
    id: 'plan-1',
    week_start_date: weekStart,
    status,
    locked_at: status === 'locked' ? '2030-01-06T12:00:00Z' : null,
    generation_summary: {
      dinners_requested: 2,
      favorites_count: 1,
      new_meals_count: 1,
      deals_considered: 1,
      warnings: [],
    },
    slots: [
      slot(0, null),
      slot(1, monday),
      slot(2, tuesday),
      slot(3, null),
      slot(4, null),
      slot(5, null),
      slot(6, null),
    ],
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
  }
}

function mealSummary(id: string, title: string): MealSummary {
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
    const result = await handler(body)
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

function baseRoutes(currentPlan: Plan | null, authSession = session()) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: authSession }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/meal-plans/current': () => ({
      status: 200,
      body: { week_start_date: weekStart, plan: currentPlan },
    }),
    'GET /api/v1/meals': () => ({
      status: 200,
      body: [mealSummary('meal-tacos', 'Taco Night'), mealSummary('meal-pasta', 'Pasta Night')],
    }),
    'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: weekStart, deals: [], last_refreshed_at: null } }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
  } satisfies Record<string, Handler>
}

describe('weekly meal planner', () => {
  it('plans a week and renders meals, badges, kid forks, and pre-prep notes', async () => {
    const user = userEvent.setup()
    let currentPlan: Plan | null = null
    let enrichDone = false
    const generated = makePlan()
    const planWithEnrichment = () => {
      if (!enrichDone) return currentPlan
      return currentPlan && {
        ...currentPlan,
        slots: currentPlan.slots.map((s) =>
          s.meal?.enrichment_status === 'pending' ? { ...s, meal: { ...s.meal, enrichment_status: 'ready' as const } } : s,
        ),
      }
    }
    const calls = mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: planWithEnrichment() },
      }),
      'POST /api/v1/meal-plans/generate': () => {
        currentPlan = generated
        return { status: 201, body: generated }
      },
    })
    renderApp()

    await user.click(await screen.findByRole('button', { name: 'Customize this week' }))
    const healthy = screen.getByRole('button', { name: 'Healthy' })
    expect(healthy).toHaveAttribute('aria-pressed', 'false')
    await user.click(healthy)
    expect(healthy).toHaveAttribute('aria-pressed', 'true')
    const balancedPreset = screen.getByRole('button', { name: 'Balanced (50%)' })
    expect(balancedPreset).toHaveAttribute('aria-pressed', 'false')
    await user.click(balancedPreset)
    expect(screen.getByText('50% — Balanced mix')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favorites only (0%)' })).toHaveClass('min-h-9', 'px-2.5', 'text-xs')
    expect(screen.getByRole('button', { name: 'All new (100%)' })).toBeInTheDocument()
    expect(screen.getByLabelText('New meal ratio')).toHaveClass('h-11')
    fireEvent.change(screen.getByLabelText('New meal ratio'), { target: { value: '80' } })
    expect(screen.getByText('80% — Mostly new ideas')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Plan My Week' }))

    // animated step-by-step progress view shows live meal titles while recipes are pending
    const progress = await screen.findByRole('status', { name: 'Planning this week' })
    expect(progress).toHaveTextContent('Picking this week')
    expect(progress).toHaveTextContent('Writing recipes')
    expect(progress).toHaveTextContent('Sheet Pan Chicken')
    expect(progress).toHaveTextContent('1 of 2 ready')

    // cards reveal automatically once every recipe finishes enriching
    enrichDone = true
    expect(await screen.findByRole('link', { name: 'Taco Night' }, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Planning this week' })).not.toBeInTheDocument()
    expect(screen.getByText('Sheet Pan Chicken')).toBeInTheDocument()
    expect(screen.getByText('Family favorite on sale')).toBeInTheDocument()
    expect(screen.getByText(/Chicken thighs \$1\.99\/lb/)).toBeInTheDocument()
    expect(screen.getByText('Brown seasoned taco beef in a skillet.')).toBeInTheDocument()
    expect(screen.queryByText(/Plain taco beef/)).not.toBeInTheDocument()
    const monday = screen.getByRole('article', { name: 'Monday dinner' })
    expect(monday).toHaveClass('sg-reveal-up')
    expect(screen.getByRole('article', { name: 'Tuesday dinner' })).toHaveClass('sg-reveal-up', 'motion-safe:[animation-delay:60ms]')
    await user.click(within(monday).getByRole('button', { name: 'Kid Fork' }))
    expect(screen.getByText(/Plain taco beef/)).toBeInTheDocument()
    await user.click(within(monday).getByRole('button', { name: 'Pre-Prep' }))
    expect(screen.getByText(/Chop toppings ahead/)).toBeInTheDocument()
    expect(screen.getByText('New Idea')).toBeInTheDocument()
    expect(calls.find((call) => call.route === 'POST /api/v1/meal-plans/generate')?.body).toMatchObject({
      week_start_date: weekStart,
      use_deals: true,
      new_meal_ratio: 0.8,
      health_focus: 'healthy',
      dinners_count: 5,
      avoid_current_plan: true,
    })
  })


  it('shows verify-label badges on planned dinner cards', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    plan.slots[1]!.safety = {
      status: 'warning',
      hits: [
        {
          allergen: 'ambiguous',
          ingredient: 'taco seasoning',
          reason: 'packaged or composite item — verify the label for hidden allergens',
          severity: 'warning',
        },
      ],
      detected_top9: [],
    }
    mockApi(baseRoutes(plan))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const badge = within(monday).getByRole('button', { name: /Verify label/ })
    await user.click(badge)
    expect(within(monday).getByText(/taco seasoning/)).toBeInTheDocument()
  })

  it('highlights tonight and smoothly jumps to the tonight card', async () => {
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView
    const scrollIntoView = vi.fn()
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const plan = makePlan()
      plan.slots[1]!.slot_date = householdTodayIso()
      mockApi(baseRoutes(plan))
      renderApp()

      const monday = await screen.findByRole('article', { name: 'Monday dinner' })
      expect(monday).toHaveAttribute('id', 'tonight-slot-card')
      expect(monday).toHaveClass('ring-2', 'ring-emerald-600/35', 'scroll-mt-20')
      expect(within(monday).getByText('Tonight')).toHaveClass('bg-emerald-100', 'text-emerald-800')
      const jump = screen.getByRole('button', { name: 'Jump to Tonight: Taco Night, 30 min' })
      expect(jump).toHaveClass('surface-cream', 'min-h-24')
      expect(within(jump).getByText('Taco Night')).toHaveClass('font-editorial')
      expect(within(jump).getByTestId('meal-plate')).toBeInTheDocument()
      fireEvent.click(jump)
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it.each([
    ['leftovers', 'Leftovers'],
    ['eat_out', 'Eat Out'],
    ['skip', 'Skip'],
  ])('shows a compact Tonight note without artwork for %s', async (type, label) => {
    const plan = makePlan()
    // A stale meal on the slot must not bring artwork back.
    plan.slots[1]!.slot_type = type
    plan.slots[1]!.slot_date = householdTodayIso()
    mockApi(baseRoutes(plan))
    renderApp()

    const note = await screen.findByRole('button', { name: `Jump to Tonight: ${label}` })
    expect(note).not.toHaveClass('min-h-24')
    expect(within(note).queryByTestId('meal-media')).not.toBeInTheDocument()
    expect(within(screen.getByRole('article', { name: 'Monday dinner' })).queryByTestId('meal-media')).not.toBeInTheDocument()
  })

  it('links Shopping List to the displayed week even when it has no plan', async () => {
    mockApi(baseRoutes(null))
    renderApp()
    await screen.findByRole('heading', { name: 'No dinner plan for this week yet' })
    expect(within(screen.getByRole('navigation', { name: 'Quick links' })).getByRole('link', { name: 'Shopping List' }))
      .toHaveAttribute('href', `/shopping?week_start=${weekStart}`)
  })

  it('jumps to Tonight instantly under reduced motion', async () => {
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView
    const scrollIntoView = vi.fn()
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      ...originalMatchMedia(query),
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as typeof window.matchMedia
    try {
      const plan = makePlan()
      plan.slots[1]!.slot_date = householdTodayIso()
      mockApi(baseRoutes(plan))
      renderApp()
      fireEvent.click(await screen.findByRole('button', { name: /^Jump to Tonight/ }))
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant', block: 'start' })
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView
      window.matchMedia = originalMatchMedia
    }
  })

  it('collapses two or more prep reminders to the next one behind an All N disclosure', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    const reminder = (day: number, slotDate: string, note: string) => ({
      slot_id: `slot-${day}`, day_of_week: day, slot_date: slotDate, meal_title: `Dinner ${day}`, note, schedule_label: null,
    })
    plan.pre_prep_reminders = [
      reminder(3, '2999-01-02', 'Marinate the chicken.'),
      reminder(1, '2000-01-01', 'Soak the beans.'),
      reminder(2, '2999-01-01', 'Thaw the salmon.'),
    ]
    mockApi(baseRoutes(plan))
    renderApp()

    const toggle = await screen.findByRole('button', { name: 'All 3 prep notes' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Thaw the salmon.')).toBeInTheDocument()
    expect(screen.queryByText('Soak the beans.')).not.toBeInTheDocument()
    expect(screen.queryByText('Marinate the chicken.')).not.toBeInTheDocument()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const notes = within(screen.getByRole('region', { name: 'Pre-prep reminders' })).getAllByRole('listitem')
    expect(notes.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Soak the beans.'),
      expect.stringContaining('Thaw the salmon.'),
      expect.stringContaining('Marinate the chicken.'),
    ])
  })

  it('does not present a past prep reminder as the next one', async () => {
    const plan = makePlan()
    plan.pre_prep_reminders = [1, 2].map((day) => ({
      slot_id: `slot-${day}`, day_of_week: day, slot_date: `2000-01-0${day}`, meal_title: `Dinner ${day}`, note: `Past prep ${day}`, schedule_label: null,
    }))
    mockApi(baseRoutes(plan))
    renderApp()

    fireEvent.click(await screen.findByRole('button', { name: 'All 2 prep notes' }))
    expect(screen.getByText('Past prep 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'All 2 prep notes' }))
    expect(screen.queryByText('Next prep')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryAllByText(/Past prep/)).toHaveLength(0))
  })

  it('selects Tonight using the household timezone instead of the device date', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2030-01-08T02:00:00Z'))
    try {
      mockApi(baseRoutes(makePlan()))
      renderApp()

      expect(await screen.findByRole('article', { name: 'Monday dinner' })).toHaveAttribute('id', 'tonight-slot-card')
      expect(screen.getByRole('article', { name: 'Tuesday dinner' })).not.toHaveAttribute('id', 'tonight-slot-card')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps draft dinner cards clean with Edit Night removed', async () => {
    const user = userEvent.setup()
    mockApi(baseRoutes(makePlan()))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const reroll = within(monday).getByRole('button', { name: 'Reroll' })
    const moreReroll = within(monday).getByRole('button', { name: 'More reroll options for Monday' })
    expect(reroll).toHaveClass('min-h-11')
    expect(moreReroll).toHaveClass('min-h-11', 'min-w-11')
    expect(reroll.parentElement).toHaveClass('gap-2')
    expect(reroll.parentElement).toContainElement(moreReroll)
    expect(within(monday).queryByRole('button', { name: 'Edit Night' })).not.toBeInTheDocument()
    expect(within(monday).queryByLabelText('Pick a saved meal for Monday')).not.toBeInTheDocument()
    expect(within(monday).queryByLabelText('Kid Fork note')).not.toBeInTheDocument()
    expect(within(monday).queryByLabelText('Pre-Prep note')).not.toBeInTheDocument()
    expect(within(monday).getByLabelText('Meal feedback')).toBeInTheDocument()

    await user.click(within(monday).getByRole('button', { name: 'More reroll options for Monday' }))
    expect(within(monday).getByRole('menuitem', { name: 'Pick a saved meal…' })).toBeInTheDocument()
    expect(within(monday).getByRole('menuitem', { name: 'Switch to Leftovers' })).toBeInTheDocument()
    expect(within(monday).getByRole('menuitem', { name: 'Switch to Eat Out' })).toBeInTheDocument()
    expect(within(monday).getByRole('menuitem', { name: 'Skip this night' })).toBeInTheDocument()
  })

  it('uses instant any-mode reroll from the split button primary action', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'POST /api/v1/meal-plans/plan-1/slots/slot-1/reroll': () => {
        const target = currentPlan.slots[1]!
        target.meal = plannerMeal('meal-rerolled', 'Rerolled Salmon', 'candidate')
        target.meal_id = 'meal-rerolled'
        target.reasoning_badge = 'Fresh reroll'
        return { status: 200, body: target }
      },
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    await user.click(within(monday).getByRole('button', { name: 'Add note' }))
    await user.type(within(monday).getByLabelText('Feedback note'), 'extra sauce')
    expect(monday).not.toHaveClass('sg-reveal-up')
    expect(within(monday).getByTestId('meal-media').parentElement).not.toHaveClass('sg-reveal-up')
    const rerollButton = within(monday).getByRole('button', { name: 'Reroll' })
    await user.click(rerollButton)
    expect(await screen.findByText('Rerolled Salmon')).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Monday dinner' })).toBe(monday)
    expect(rerollButton).toHaveFocus()
    expect(monday).not.toHaveClass('sg-reveal-up')
    expect(within(monday).getByTestId('meal-media').parentElement).toHaveClass('sg-reveal-up')
    expect(within(monday).queryByLabelText('Feedback note')).not.toBeInTheDocument()
    expect(within(monday).getByText('Preparing recipe details…')).toBeInTheDocument()
    const rerollCall = calls.find((call) => call.route === 'POST /api/v1/meal-plans/plan-1/slots/slot-1/reroll')
    expect(rerollCall?.body).toEqual({ mode: 'any' })
  })

  it('offers On Sale through the accessible split reroll menu', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'POST /api/v1/meal-plans/plan-1/slots/slot-1/reroll': () => ({ status: 200, body: currentPlan.slots[1] }),
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const toggle = within(monday).getByRole('button', { name: 'More reroll options for Monday' })
    expect(toggle).toHaveAttribute('aria-haspopup', 'menu')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(monday).getByRole('menu', { name: 'Reroll options for Monday' })).toBeInTheDocument()
    await user.click(within(monday).getByRole('menuitem', { name: 'On Sale' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/meal-plans/plan-1/slots/slot-1/reroll' &&
            (call.body as { mode?: string }).mode === 'deal_focused',
        ),
      ).toBe(true),
    )
    expect(within(monday).queryByRole('menu')).not.toBeInTheDocument()
  })

  it('closes the reroll menu with Escape and outside click', async () => {
    const user = userEvent.setup()
    mockApi(baseRoutes(makePlan()))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const toggle = within(monday).getByRole('button', { name: 'More reroll options for Monday' })
    await user.click(toggle)
    expect(within(monday).getByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(within(monday).queryByRole('menu')).not.toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    await user.click(toggle)
    expect(within(monday).getByRole('menu')).toBeInTheDocument()
    await user.click(document.body)
    expect(within(monday).queryByRole('menu')).not.toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('folds night actions into the reroll dropdown', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'PATCH /api/v1/meal-plans/plan-1/slots/slot-2': (body) => {
        const patch = body as Schemas['SlotUpdateRequest']
        const target = currentPlan.slots[2]!
        if (patch.slot_type) {
          target.slot_type = patch.slot_type
          if (patch.slot_type !== 'planned_meal') {
            target.meal = null
            target.meal_id = null
            target.matched_deals = []
          }
        }
        return { status: 200, body: target }
      },
    })
    renderApp()

    const tuesday = await screen.findByRole('article', { name: 'Tuesday dinner' })
    await user.click(within(tuesday).getByRole('button', { name: 'More reroll options for Tuesday' }))
    await user.click(within(tuesday).getByRole('menuitem', { name: 'Switch to Leftovers' }))

    expect(await within(tuesday).findByText('Leftovers', { selector: 'p' })).toBeInTheDocument()
    expect(
      calls.some(
        (call) =>
          call.route === 'PATCH /api/v1/meal-plans/plan-1/slots/slot-2' &&
          (call.body as Schemas['SlotUpdateRequest']).slot_type === 'leftovers',
      ),
    ).toBe(true)
  })

  function mockMobileViewport() {
    const matchMedia = window.matchMedia
    return vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...matchMedia(query), matches: query.includes('width'),
    }))
  }

  it('keeps focus on the mobile options button when a night moves between grids', async () => {
    const user = userEvent.setup()
    const media = mockMobileViewport()
    try {
      const plan = makePlan()
      mockApi({
        ...baseRoutes(plan),
        'PATCH /api/v1/meal-plans/plan-1/slots/slot-1': (body) => {
          const patch = body as Schemas['SlotUpdateRequest']
          plan.slots[1] = patch.meal_id ? slot(1, plannerMeal(patch.meal_id, 'Pasta Night', 'active')) : slot(1, null)
          return { status: 200, body: plan.slots[1] }
        },
      })
      renderApp()
      const options = () => screen.findByRole('button', { name: 'More reroll options for Monday' })
      await user.click(await options())
      await user.click(screen.getByRole('button', { name: 'Skip this night' }))
      await waitFor(() => expect(screen.queryByRole('link', { name: 'Taco Night' })).not.toBeInTheDocument())
      expect(await options()).toHaveFocus()

      await user.click(await options())
      await user.click(screen.getByRole('button', { name: 'Pick a saved meal…' }))
      await user.click(screen.getByRole('button', { name: /Pasta Night/ }))
      expect(await screen.findByRole('link', { name: 'Pasta Night' })).toBeInTheDocument()
      expect(await options()).toHaveFocus()
    } finally {
      media.mockRestore()
    }
  })

  it('keeps the mobile saved-meal search in the sheet and excludes blocked meals', async () => {
    const user = userEvent.setup()
    const media = mockMobileViewport()
    try {
      const plan = makePlan()
      const blocked = mealSummary('meal-blocked', 'Peanut Noodles')
      blocked.safety = { ...safeSafety, status: 'blocked_allergen' }
      const calls = mockApi({
        ...baseRoutes(plan),
        'GET /api/v1/meals': () => ({
          status: 200,
          body: [mealSummary('meal-tacos', 'Taco Night'), mealSummary('meal-pasta', 'Pasta Night'), blocked],
        }),
        'PATCH /api/v1/meal-plans/plan-1/slots/slot-1': () => ({ status: 200, body: plan.slots[1] }),
      })
      renderApp()
      const trigger = await screen.findByRole('button', { name: 'More reroll options for Monday' })
      await user.click(trigger)
      const dialog = screen.getByRole('dialog', { name: 'Monday dinner options' })
      const sheet = within(dialog)
      const pick = () => user.click(sheet.getByRole('button', { name: 'Pick a saved meal…' }))
      await pick()
      expect(screen.getByRole('dialog', { name: 'Pick a saved meal' })).toBe(dialog)
      expect(sheet.queryByText('Peanut Noodles')).not.toBeInTheDocument()
      const current = sheet.getByRole('button', { name: /Taco Night.*20 min cook.*Current meal/ })
      expect(within(current).getByTestId('meal-plate')).toBeInTheDocument()
      await user.type(sheet.getByRole('searchbox'), 'pASTa')
      expect(current).not.toBeInTheDocument()
      await user.click(sheet.getByRole('button', { name: '← Back' }))
      expect(sheet.getByRole('heading', { name: 'Monday dinner options' })).toHaveFocus()
      await pick()
      await user.click(sheet.getByRole('button', { name: /Pasta Night/ }))
      expect(trigger).toHaveFocus()
      await waitFor(() => expect(calls).toContainEqual({
        route: 'PATCH /api/v1/meal-plans/plan-1/slots/slot-1', body: { meal_id: 'meal-pasta' },
      }))
    } finally {
      media.mockRestore()
    }
  })

  it('does not carry fallback notes onto a swapped meal', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'PATCH /api/v1/meal-plans/plan-1/slots/slot-1': (body) => {
        const patch = body as Schemas['SlotUpdateRequest']
        const target = currentPlan.slots[1]!
        if (patch.meal_id) {
          target.meal_id = patch.meal_id
          target.meal = plannerMeal(patch.meal_id, 'Pasta Night', 'active')
        }
        if ('custom_kid_notes' in patch) target.custom_kid_notes = patch.custom_kid_notes ?? null
        if ('custom_pre_prep_notes' in patch) target.custom_pre_prep_notes = patch.custom_pre_prep_notes ?? null
        return { status: 200, body: target }
      },
    })
    renderApp()

    const monday = (await screen.findByRole('article', { name: 'Monday dinner' })) as HTMLElement
    await user.click(within(monday).getByRole('button', { name: 'More reroll options for Monday' }))
    await user.click(within(monday).getByRole('menuitem', { name: 'Pick a saved meal…' }))
    await user.selectOptions(within(monday).getByLabelText('Pick a saved meal for Monday'), 'meal-pasta')
    expect(await screen.findByRole('link', { name: 'Pasta Night' })).toBeInTheDocument()
    expect(within(monday).getByRole('button', { name: 'More reroll options for Monday' })).toHaveFocus()

    await waitFor(() =>
      expect(within(screen.getByRole('article', { name: 'Monday dinner' })).queryByLabelText('Kid Fork note')).not.toBeInTheDocument(),
    )
    const patchCalls = calls.filter((call) => call.route === 'PATCH /api/v1/meal-plans/plan-1/slots/slot-1')
    expect(patchCalls).toHaveLength(1)
    expect(patchCalls[0]?.body).toEqual({ meal_id: 'meal-pasta' })
  })

  it('can pick a saved meal on an unplanned night', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'PATCH /api/v1/meal-plans/plan-1/slots/slot-0': (body) => {
        const patch = body as Schemas['SlotUpdateRequest']
        const target = currentPlan.slots[0]!
        if (patch.meal_id) {
          target.slot_type = 'planned_meal'
          target.meal_id = patch.meal_id
          target.meal = plannerMeal(patch.meal_id, 'Pasta Night', 'active')
        }
        return { status: 200, body: target }
      },
    })
    renderApp()

    const skippedSunday = await screen.findByRole('article', { name: 'Sunday dinner' })
    await user.click(within(skippedSunday).getByRole('button', { name: 'More reroll options for Sunday' }))
    await user.click(within(skippedSunday).getByRole('menuitem', { name: 'Pick a saved meal…' }))
    await user.selectOptions(within(skippedSunday).getByLabelText('Pick a saved meal for Sunday'), 'meal-pasta')

    expect(await screen.findByRole('link', { name: 'Pasta Night' })).toBeInTheDocument()
    expect(calls).toContainEqual(
      expect.objectContaining({
        route: 'PATCH /api/v1/meal-plans/plan-1/slots/slot-0',
        body: { meal_id: 'meal-pasta' },
      }),
    )
  })

  it('shows inline retry for failed enrichment and posts the retry endpoint', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const failedMeal = plannerMeal('meal-failed', 'Failed Chicken', 'candidate')
    failedMeal.enrichment_status = 'failed'
    currentPlan.slots[2]!.meal = failedMeal
    currentPlan.slots[2]!.meal_id = failedMeal.id
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'POST /api/v1/meals/meal-failed/retry-enrichment': () => ({ status: 202, body: {} }),
    })
    renderApp()

    const tuesday = await screen.findByRole('article', { name: 'Tuesday dinner' })
    expect(within(tuesday).getByText('Recipe details failed')).toBeInTheDocument()
    await user.click(within(tuesday).getByRole('button', { name: 'Retry' }))

    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/meal-failed/retry-enrichment')).toBe(true),
    )
  })

  it('renders animated staged progress while generation is in flight', async () => {
    const user = userEvent.setup()
    let currentPlan: Plan | null = null
    let finishGenerate!: () => void
    const gate = new Promise<void>((resolve) => {
      finishGenerate = resolve
    })
    const generated = makePlan()
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meal-plans/current': () => ({
        status: 200,
        body: { week_start_date: weekStart, plan: currentPlan },
      }),
      'POST /api/v1/meal-plans/generate': async () => {
        await gate
        currentPlan = generated
        return { status: 201, body: generated }
      },
    })
    const { container } = renderApp()

    await user.click(await screen.findByRole('button', { name: 'Plan My Week' }))
    const status = await screen.findByRole('status', { name: 'Planning this week' })
    expect(status).toHaveTextContent('Picking this week')
    expect(status).toHaveTextContent('Writing recipes')
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(0)

    finishGenerate()
    // generated plan still has a pending recipe, so the progress view stays until enrichment finishes
    expect(await screen.findByText('Sheet Pan Chicken')).toBeInTheDocument()
  })

  it('scrolls and focuses generation progress when planning starts', async () => {
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView
    const scrollIntoView = vi.fn()
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const user = userEvent.setup()
      mockApi({
        ...baseRoutes(null),
        'POST /api/v1/meal-plans/generate': () => new Promise<HandlerResult>(() => undefined),
      })
      renderApp()

      await user.click(await screen.findByRole('button', { name: 'Plan My Week' }))
      expect(await screen.findByRole('status', { name: 'Planning this week' })).toBeInTheDocument()
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(screen.getByRole('heading', { name: 'Planning this week' })).toHaveFocus()
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('offers no first generation until a saved-week lookup finishes', async () => {
    let releaseLookup!: () => void
    const lookupGate = new Promise<void>((resolve) => {
      releaseLookup = resolve
    })
    mockApi({
      ...baseRoutes(null),
      'GET /api/v1/meal-plans/current': async () => {
        await lookupGate
        return { status: 200, body: { week_start_date: weekStart, plan: makePlan() } }
      },
    })
    renderApp()

    expect(await screen.findByText('Loading this week…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Plan My Week' })).not.toBeInTheDocument()
    releaseLookup()
    expect(await screen.findByRole('button', { name: 'Regenerate Week' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Plan My Week' })).not.toBeInTheDocument()
  })

  it('clears prior week meals from step 2 while regeneration is planning', async () => {
    const user = userEvent.setup()
    let finishGenerate!: () => void
    const gate = new Promise<void>((resolve) => {
      finishGenerate = resolve
    })
    const generated = makePlan()
    mockApi({
      ...baseRoutes(makePlan()),
      'POST /api/v1/meal-plans/generate': async () => {
        await gate
        return { status: 201, body: generated }
      },
    })
    renderApp()

    expect(await screen.findByRole('article', { name: 'Monday dinner' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Regenerate Week' }))
    expect(screen.getByText(/Replace this week's \d+ planned dinners with a fresh lineup\?/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, regenerate' }))
    const status = await screen.findByRole('status', { name: 'Planning this week' })

    expect(status).toHaveTextContent('Picking this week')
    expect(status).toHaveTextContent('Preparing recipes…')
    expect(within(status).queryByText('Taco Night')).not.toBeInTheDocument()
    expect(within(status).queryByText('Sheet Pan Chicken')).not.toBeInTheDocument()
    expect(within(status).queryByText(/\d+ of \d+ ready/)).not.toBeInTheDocument()

    finishGenerate()
    expect(await screen.findByText('Sheet Pan Chicken')).toBeInTheDocument()
  })

  it('blocks confirmed regeneration when dinner settings become invalid', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      ...baseRoutes(makePlan()),
      'POST /api/v1/meal-plans/generate': () => ({ status: 201, body: makePlan() }),
    })
    renderApp()

    expect(await screen.findByRole('article', { name: 'Monday dinner' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Customize this week' }))
    await user.click(screen.getByRole('button', { name: 'Regenerate Week' }))
    const yesButton = () => screen.getByRole('button', { name: 'Yes, regenerate' })
    expect(yesButton()).toBeEnabled()

    fireEvent.change(screen.getByLabelText('Dinners this week'), { target: { value: 'abc' } })
    expect(yesButton()).toBeDisabled()
    await user.click(yesButton())
    expect(calls.some((call) => call.route === 'POST /api/v1/meal-plans/generate')).toBe(false)

    fireEvent.change(screen.getByLabelText('Dinners this week'), { target: { value: '5' } })
    expect(yesButton()).toBeEnabled()
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
      await user.click(screen.getByRole('button', { name: `${day} · Dinner` }))
      await user.click(screen.getByRole('radio', { name: 'Skip' }))
    }
    expect(yesButton()).toBeDisabled()
    await user.click(yesButton())
    expect(calls.some((call) => call.route === 'POST /api/v1/meal-plans/generate')).toBe(false)
  })

  it('shows skipped nights in a compact editable strip below planned dinners', async () => {
    mockApi(baseRoutes(makePlan()))
    renderApp()

    expect(await screen.findByRole('article', { name: 'Monday dinner' })).toBeInTheDocument()
    expect(screen.getByText('Unplanned nights')).toBeInTheDocument()
    const sunday = screen.getByRole('article', { name: 'Sunday dinner' })
    expect(within(sunday).getByText('Unplanned / Skip')).toBeInTheDocument()
    expect(within(sunday).queryByRole('button', { name: 'Edit Night' })).not.toBeInTheDocument()
    expect(within(sunday).getByRole('button', { name: 'Plan dinner for Sunday' })).toHaveClass('min-h-11')
    expect(within(sunday).getByRole('button', { name: 'More reroll options for Sunday' })).toBeInTheDocument()
  })

  it('skips a planned dinner visibly and Undo restores the exact previous meal', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    currentPlan.slots[1]!.custom_kid_notes = 'No sauce for kids.'
    currentPlan.slots[1]!.custom_pre_prep_notes = 'Marinate tonight.'
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'PATCH /api/v1/meal-plans/plan-1/slots/slot-1': (body) => {
        const patch = body as Schemas['SlotUpdateRequest']
        const target = currentPlan.slots[1]!
        if (patch.slot_type === 'skip') {
          target.slot_type = 'skip'
          target.meal = null
          target.meal_id = null
          target.matched_deals = []
        }
        if (patch.meal_id) {
          target.slot_type = 'planned_meal'
          target.meal_id = patch.meal_id
          target.meal = plannerMeal(patch.meal_id, 'Taco Night', 'active')
        }
        if ('custom_kid_notes' in patch) target.custom_kid_notes = patch.custom_kid_notes ?? null
        if ('custom_pre_prep_notes' in patch) target.custom_pre_prep_notes = patch.custom_pre_prep_notes ?? null
        if ('reasoning_badge' in patch) target.reasoning_badge = patch.reasoning_badge ?? null
        if ('matched_deal_ids' in patch) {
          target.matched_deals = (patch.matched_deal_ids ?? []).map((id) => ({
            id,
            store_name: 'Hannaford',
            item_name: 'Chicken thighs',
            sale_price_text: '$1.99/lb',
          }))
        }
        return { status: 200, body: target }
      },
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    const skipButton = within(monday).getByRole('button', { name: 'Skip Monday dinner' })
    expect(skipButton).toHaveClass('min-h-11', 'min-w-11')
    await user.click(skipButton)

    expect(await screen.findByText('Skipped Monday dinner.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Taco Night' })).not.toBeInTheDocument()
    expect(calls).toContainEqual(
      expect.objectContaining({
        route: 'PATCH /api/v1/meal-plans/plan-1/slots/slot-1',
        body: { slot_type: 'skip' },
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('link', { name: 'Taco Night' })).toBeInTheDocument()
    expect(screen.getByText('Chicken thighs $1.99/lb')).toBeInTheDocument()
    expect(calls).toContainEqual(
      expect.objectContaining({
        route: 'PATCH /api/v1/meal-plans/plan-1/slots/slot-1',
        body: {
          slot_type: 'planned_meal',
          meal_id: 'meal-tacos',
          custom_kid_notes: 'No sauce for kids.',
          custom_pre_prep_notes: 'Marinate tonight.',
          reasoning_badge: 'Family favorite on sale',
          matched_deal_ids: ['deal-1'],
        },
      }),
    )
  })

  it('plans a skipped night in one tap with any-mode reroll', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'POST /api/v1/meal-plans/plan-1/slots/slot-0/reroll': () => {
        const target = currentPlan.slots[0]!
        target.slot_type = 'planned_meal'
        target.meal_id = 'meal-pasta'
        target.meal = plannerMeal('meal-pasta', 'Pasta Night', 'active')
        return { status: 200, body: target }
      },
    })
    renderApp()

    const sunday = await screen.findByRole('article', { name: 'Sunday dinner' })
    await user.click(within(sunday).getByRole('button', { name: 'Plan dinner for Sunday' }))

    expect(await screen.findByRole('link', { name: 'Pasta Night' })).toBeInTheDocument()
    expect(calls).toContainEqual(
      expect.objectContaining({
        route: 'POST /api/v1/meal-plans/plan-1/slots/slot-0/reroll',
        body: { mode: 'any' },
      }),
    )
  })

  it('keeps every non-completed plan directly editable without lock or draft ceremony', async () => {
    mockApi(baseRoutes(makePlan('locked')))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    expect(within(monday).getByRole('button', { name: 'Reroll' })).toBeInTheDocument()
    expect(within(monday).queryByRole('button', { name: 'Edit Night' })).not.toBeInTheDocument()
    expect(within(monday).getByLabelText('Meal feedback')).toBeInTheDocument()
    const shoppingLink = within(screen.getByRole('navigation', { name: 'Quick links' })).getByRole('link', { name: 'Shopping List' })
    expect(shoppingLink).toHaveAttribute('href', `/shopping?week_start=${weekStart}`)
    expect(screen.getByRole('button', { name: 'Regenerate Week' })).toHaveClass('btn-secondary')
    expect(screen.queryByRole('button', { name: 'Lock Plan' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Unlock to Edit' })).not.toBeInTheDocument()
    expect(screen.queryByText('Draft')).not.toBeInTheDocument()
    expect(screen.queryByText('Locked')).not.toBeInTheDocument()
    expect(screen.queryByText("This week's plan is locked")).not.toBeInTheDocument()
  })

  it('expands customization in place with a simple deals checkbox', async () => {
    const user = userEvent.setup()
    mockApi(baseRoutes(null))
    renderApp()

    const toggle = await screen.findByRole('button', { name: 'Customize this week' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Week notes')).not.toBeInTheDocument()
    expect(screen.getByText(/5 dinners · 35% new · Deals on/)).toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const dealsCheckbox = screen.getByRole('checkbox', { name: 'Use weekly store deals' })
    expect(dealsCheckbox).toBeChecked()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Week notes')).toBeInTheDocument()

    await user.click(toggle)
    await waitFor(() => expect(screen.queryByLabelText('Week notes')).not.toBeInTheDocument())
  })

  it('places Insights immediately above Settings at the bottom of the desktop sidebar', async () => {
    mockApi(baseRoutes(null))
    renderApp()

    const nav = await screen.findByRole('navigation', { name: 'Main' })
    const labels = within(nav).getAllByRole('link').map((link) => link.textContent)
    expect(labels).toEqual(['This Week', 'Shopping List', 'Meals', 'Staples', 'Deals', 'Insights', 'Settings'])
  })

  it('resets week customization when navigating to another week', async () => {
    const user = userEvent.setup()
    mockApi(baseRoutes(null))
    renderApp()

    await user.click(await screen.findByRole('button', { name: 'Customize this week' }))
    const notes = screen.getByLabelText('Week notes')
    await user.type(notes, 'quick meal Tuesday')
    await user.click(screen.getByRole('button', { name: 'Sunday · Skip' }))
    await user.click(screen.getByRole('radio', { name: 'Planned Dinner' }))

    await user.click(screen.getByRole('button', { name: 'Next Week' }))
    await waitFor(() => expect((screen.getByLabelText('Week notes') as HTMLInputElement).value).toBe(''))
    expect(screen.getByRole('radio', { name: 'Skip' })).toBeChecked()
  })

  it('keeps matched deals to one row and expands the +N overflow popover', async () => {
    const user = userEvent.setup()
    const plan = makePlan()
    plan.slots[1]!.matched_deals = [
      { id: 'deal-1', store_name: 'Hannaford', item_name: 'Chicken thighs', sale_price_text: '$1.99/lb' },
      { id: 'deal-2', store_name: 'Hannaford', item_name: 'Broccoli crowns', sale_price_text: '2/$4.00' },
      { id: 'deal-3', store_name: 'Aldi', item_name: 'Baby potatoes', sale_price_text: '$2.49' },
    ]
    mockApi(baseRoutes(plan))
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    expect(within(monday).getByText(/Chicken thighs \$1\.99\/lb/)).toBeInTheDocument()
    expect(within(monday).queryByText(/Broccoli crowns/)).not.toBeInTheDocument()
    expect(within(monday).queryByText(/Baby potatoes/)).not.toBeInTheDocument()
    const overflow = within(monday).getByRole('button', { name: '+2' })
    expect(overflow).toHaveAttribute('aria-expanded', 'false')

    await user.click(overflow)
    expect(overflow).toHaveAttribute('aria-expanded', 'true')
    expect(within(monday).getByText(/Broccoli crowns/)).toBeInTheDocument()
    expect(within(monday).getByText(/Baby potatoes/)).toBeInTheDocument()
    expect(within(monday).getAllByText(/Chicken thighs \$1\.99\/lb/).length).toBeGreaterThan(0)
  })

  it('saves a candidate meal as a favorite from the dinner card', async () => {
    const user = userEvent.setup()
    const currentPlan = makePlan()
    const calls = mockApi({
      ...baseRoutes(currentPlan),
      'PATCH /api/v1/meals/meal-sheet-pan': () => {
        currentPlan.slots[2]!.meal!.status = 'active'
        return { status: 200, body: {} }
      },
    })
    renderApp()

    const monday = await screen.findByRole('article', { name: 'Monday dinner' })
    expect(within(monday).queryByRole('button', { name: '+ Favorite' })).not.toBeInTheDocument()
    const tuesday = screen.getByRole('article', { name: 'Tuesday dinner' })
    await user.click(within(tuesday).getByRole('button', { name: '+ Favorite' }))

    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          route: 'PATCH /api/v1/meals/meal-sheet-pan',
          body: { status: 'active' },
        }),
      ),
    )
    expect(await within(tuesday).findByText('Favorite')).toBeInTheDocument()
    expect(within(tuesday).queryByRole('button', { name: '+ Favorite' })).not.toBeInTheDocument()
  })

  it('disables planning with an onboarding link when allergies are unconfirmed', async () => {
    mockApi(baseRoutes(null, session(false)))
    renderApp()

    const button = await screen.findByRole('button', { name: 'Plan My Week' })
    expect(button).toBeDisabled()
    expect(screen.getAllByRole('link', { name: /onboarding|Finish setup/i }).length).toBeGreaterThan(0)
  })
})
