import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown, url: URL) => { status: number; body?: unknown }

const safeSafety: Schemas['AllergenAssessment'] = { status: 'safe', hits: [], detected_top9: [] }

const session: Schemas['AuthSessionResponse'] = {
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

function mealSummary(overrides: Partial<Schemas['MealSummaryOut']> = {}): Schemas['MealSummaryOut'] {
  return {
    id: 'm1',
    title: 'Tacos',
    source_type: 'text_casual',
    source_url: null,
    prep_minutes: 10,
    cook_minutes: 20,
    pre_prep_notes: null,
    kid_variation_notes: 'Plain beef for kids.',
    tags: { proteins: ['beef'], cuisines: ['mexican'], cooking_methods: ['stovetop'], effort_level: 'quick' },
    allergen_flags: [],
    safety: safeSafety,
    status: 'active',
    enrichment_status: 'ready',
    enrichment_error: null,
    ingredient_count: 2,
    component_count: 2,
    last_planned_at: null,
    times_planned: 0,
    avg_rating: null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    ...overrides,
  }
}

function mealDetail(overrides: Partial<Schemas['MealDetailOut']> = {}): Schemas['MealDetailOut'] {
  return {
    ...mealSummary(),
    raw_input: 'Tacos: plain beef for kids',
    components: [
      {
        id: 'c1',
        role: 'main',
        name: 'Taco beef',
        prep_style: 'from_scratch',
        instructions: 'Brown beef.',
        recipe_url: null,
        sort_order: 0,
      },
    ],
    ingredients: [
      {
        id: 'i1',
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
    ...overrides,
  }
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown; url: URL }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}${url.search}`)
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body, url })
    const result = handler(body, url)
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return calls
}

function renderApp(path: string, state?: Record<string, string>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[{ pathname: path, state }]}>
            <App />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

function routes(meals: Schemas['MealSummaryOut'][], extra: Record<string, Handler> = {}) {
  return {
    'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
    'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
    'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
    'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
    'GET /api/v1/meals': () => ({ status: 200, body: meals }),
    'GET /api/v1/meals/m1/feedback': () => ({ status: 200, body: [] }),
    ...extra,
  }
}

describe('meals library', () => {
  it('teaches the 3-path intake model and quick-adds casual text and recipe URL meals', async () => {
    const user = userEvent.setup()
    const calls = mockApi(routes([], {
      'POST /api/v1/meals': (body) => ({ status: 201, body: mealDetail({ title: (body as { raw_input?: string }).raw_input ?? 'Recipe' }) }),
    }))
    renderApp('/meals')

    expect(await screen.findByText('Simple (2–3 words)')).toBeInTheDocument()
    expect(screen.getByText('With your tweaks')).toBeInTheDocument()
    expect(screen.getByText('Imports ingredients & link')).toBeInTheDocument()
    expect(screen.getByText(/adding ~10 go-to dinners/i)).toBeInTheDocument()

    const input = await screen.findByLabelText('Meal description or recipe URL')
    await user.type(input, 'Tacos: plain beef for kids')
    await user.click(screen.getByRole('button', { name: /Add Meal/ }))
    await waitFor(() => expect(calls.some((call) => call.route === 'POST /api/v1/meals')).toBe(true))
    const firstPost = calls.filter((call) => call.route === 'POST /api/v1/meals').at(-1)
    expect(firstPost?.body).toMatchObject({ raw_input: 'Tacos: plain beef for kids', auto_enrich: true })

    await user.type(input, 'https://example.com/chicken-rice')
    await user.click(screen.getByRole('button', { name: /Add Meal/ }))
    await waitFor(() =>
      expect(calls.filter((call) => call.route === 'POST /api/v1/meals')).toHaveLength(2),
    )
    const secondPost = calls.filter((call) => call.route === 'POST /api/v1/meals').at(-1)
    expect(secondPost?.body).toMatchObject({
      source_url: 'https://example.com/chicken-rice',
      auto_enrich: true,
    })
  })

  it('leads returning libraries with search, collapses examples, and clears the query', async () => {
    const user = userEvent.setup()
    mockApi(routes([mealSummary()]))
    renderApp('/meals')

    await screen.findByRole('link', { name: 'Tacos' })
    expect(screen.queryByText('Simple (2–3 words)')).not.toBeInTheDocument()
    const search = screen.getByLabelText('Search meals')
    expect(search).toHaveClass('min-h-10')
    expect(screen.getByRole('tab', { name: 'Active' })).toHaveClass('min-h-10')
    const examplesToggle = screen.getByText('Show examples')
    expect(search.compareDocumentPosition(examplesToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(examplesToggle)
    expect(screen.getByText('Simple (2–3 words)')).toBeInTheDocument()

    await user.type(search, 'pasta')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(search).toHaveValue('')
  })

  it('keeps the returning-library layout when a search matches no meals', async () => {
    const user = userEvent.setup()
    mockApi(routes([], {
      'GET /api/v1/meals': (_body, url) => ({
        status: 200,
        body: url.searchParams.get('q') ? [] : [mealSummary()],
      }),
    }))
    renderApp('/meals')

    expect(await screen.findByRole('link', { name: 'Tacos' })).toBeInTheDocument()
    const search = screen.getByLabelText('Search meals')
    await user.type(search, 'zz')

    await waitFor(() => expect(screen.queryByRole('link', { name: 'Tacos' })).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Show examples')).toBeInTheDocument())
    expect(screen.queryByText('Build your family rotation')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByRole('link', { name: 'Tacos' })).toBeInTheDocument()
    expect(search).toHaveValue('')
  })

  it('offers every saved meal when none are active', async () => {
    const user = userEvent.setup()
    mockApi(routes([], {
      'GET /api/v1/meals': (_body, url) => ({
        status: 200,
        body: url.searchParams.get('status') === 'all' ? [mealSummary()] : [],
      }),
    }))
    renderApp('/meals')

    await user.click(await screen.findByRole('button', { name: 'Show all meals' }))
    expect(await screen.findByRole('link', { name: 'Tacos' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
  })

  it('starts an empty library with an editable example', async () => {
    const user = userEvent.setup()
    mockApi(routes([]))
    renderApp('/meals')

    await user.click(await screen.findByRole('button', { name: 'Start with an example' }))
    const input = screen.getByLabelText('Meal description or recipe URL')
    expect(input).toHaveValue('Beef tacos')
    expect(input).toHaveFocus()
  })

  it('opens quick seed multiple and submits one meal per line', async () => {
    const user = userEvent.setup()
    const calls = mockApi(routes([], {
      'POST /api/v1/meals/bulk': () => ({ status: 201, body: { created: [] } }),
    }))
    renderApp('/meals')

    await user.click(await screen.findByRole('button', { name: /Quick Seed Multiple/ }))
    await user.type(
      screen.getByLabelText('Meal entries'),
      'Pizza night\nhttps://example.com/chicken-rice\nTacos',
    )
    await user.click(screen.getByRole('button', { name: 'Seed meals' }))
    await waitFor(() => expect(calls.some((call) => call.route === 'POST /api/v1/meals/bulk')).toBe(true))
    const bulk = calls.find((call) => call.route === 'POST /api/v1/meals/bulk')
    expect((bulk?.body as { entries: string[] }).entries).toEqual([
      'Pizza night',
      'https://example.com/chicken-rice',
      'Tacos',
    ])
  })


  it('shows expandable verify-label badges on meal cards', async () => {
    const user = userEvent.setup()
    const warningMeal = mealSummary({
      safety: {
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
      },
    })
    mockApi(routes([warningMeal]))
    renderApp('/meals')

    const badge = await screen.findByRole('button', { name: /Verify label/ })
    await user.click(badge)
    expect(screen.getByText(/taco seasoning/)).toBeInTheDocument()
  })

  it('filters meals, shows pending state, and preserves failed-enrichment recovery actions', async () => {
    const user = userEvent.setup()
    const meals = [
      mealSummary({ id: 'm-pending', title: 'Pending pasta', enrichment_status: 'pending' }),
      mealSummary({
        id: 'm-failed',
        title: 'Failed chicken',
        enrichment_status: 'failed',
        enrichment_error: 'Recipe site returned 403 Forbidden',
      }),
    ]
    const calls = mockApi(routes(meals, {
      'POST /api/v1/meals/m-failed/enrich': () => ({ status: 202, body: mealDetail({ id: 'm-failed' }) }),
      'POST /api/v1/meals/retry-failed': () => ({ status: 202, body: { queued_count: 1, meal_ids: ['m-failed'] } }),
    }))
    renderApp('/meals')

    expect(await screen.findByText('Writing recipe…')).toBeInTheDocument()
    expect(screen.getByText('AI enrich failed')).toBeInTheDocument()
    expect(screen.getByText(/403 Forbidden/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/m-failed/enrich')).toBe(true),
    )

    await user.click(screen.getByRole('button', { name: 'Retry All Failed' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/retry-failed')).toBe(true),
    )

    await user.click(screen.getByRole('button', { name: 'Paste Recipe Text' }))
    await user.type(screen.getByLabelText('Paste recipe text'), 'Chicken and rice ingredients')
    await user.click(screen.getByRole('button', { name: 'Enrich from Pasted Text' }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/meals/m-failed/enrich' &&
            (call.body as { pasted_text?: string } | undefined)?.pasted_text === 'Chicken and rice ingredients',
        ),
      ).toBe(true),
    )

    await user.click(screen.getByRole('button', { name: 'Enrich from Title' }))
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.route === 'POST /api/v1/meals/m-failed/enrich' &&
            (call.body as { title_only?: boolean } | undefined)?.title_only === true,
        ),
      ).toBe(true),
    )

    await user.type(screen.getByLabelText('Search meals'), 'pasta')
    await user.click(screen.getByRole('tab', { name: 'All' }))
    await user.click(screen.getByRole('switch', { name: 'Kid Fork Only' }))
    await waitFor(() => {
      const listCalls = calls.filter((call) => call.route === 'GET /api/v1/meals')
      expect(listCalls.some((call) =>
        call.url.searchParams.get('q') === 'pasta' &&
        call.url.searchParams.get('status') === 'all' &&
        call.url.searchParams.get('has_kid_fork') === 'true',
      )).toBe(true)
    })
  })
})

describe('meal detail recipe card', () => {
  it('defaults to a read-first recipe card with ingredients, steps, callouts, and source link', async () => {
    const detail = mealDetail({
      source_url: 'https://example.com/tacos',
      pre_prep_notes: 'Chop toppings ahead.',
      components: [
        {
          id: 'c1',
          role: 'main',
          name: 'Taco beef',
          prep_style: 'from_scratch',
          instructions: 'Brown beef.',
          recipe_url: null,
          sort_order: 0,
        },
        {
          id: 'c2',
          role: 'side',
          name: 'Frozen Spanish rice',
          prep_style: 'store_bought',
          instructions: 'Heat according to package directions.',
          recipe_url: null,
          sort_order: 1,
        },
      ],
    })
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    expect(await screen.findByRole('heading', { name: 'Tacos' })).toBeInTheDocument()
    expect(screen.getByText('Prep 10m · Cook 20m')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open Original Recipe/ })).toHaveAttribute('href', 'https://example.com/tacos')
    expect(screen.getByRole('heading', { name: 'Kid Fork' })).toBeInTheDocument()
    expect(screen.getByText('Plain beef for kids.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pre-Prep Ahead' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ingredients' })).toBeInTheDocument()
    expect(screen.getByText(/Ground beef/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Assembly & Steps' })).toBeInTheDocument()
    expect(screen.getByText('Frozen Spanish rice')).toBeInTheDocument()
    expect(screen.getByText('Store-Bought Shortcut')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Family Feedback' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Kid Variation Notes')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Meals' })).toHaveClass('min-h-10', 'gap-1.5')
    expect(screen.getByRole('button', { name: 'Jump to Ingredients & Steps' })).toHaveClass('min-h-10')
  })

  it('checks ingredients and steps, persists across remount, and resets the checklist', async () => {
    const user = userEvent.setup()
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: mealDetail() }),
    }))
    const firstRender = renderApp('/meals/m1')

    const ingredients = await screen.findByLabelText('Ingredients')
    const ingredient = within(ingredients).getByRole('checkbox', { name: /Ground beef/ })
    const steps = screen.getByLabelText('Assembly and steps')
    const step = within(steps).getByRole('checkbox', { name: /Taco beef/ })
    expect(ingredient).toHaveAttribute('aria-checked', 'false')
    expect(step).toHaveAttribute('aria-checked', 'false')
    const progress = (name: string) => screen.getByRole('progressbar', { name: `${name} progress` })
    expect(screen.getByLabelText('Cooking progress')).not.toHaveClass('sticky')

    await user.click(ingredient)
    expect(progress('Ingredients')).toHaveAttribute('aria-valuenow', '100')
    expect(progress('Steps')).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByLabelText('Cooking progress')).toHaveClass('sticky')
    await user.click(step)
    expect(ingredient).toHaveAttribute('aria-checked', 'true')
    expect(step).toHaveAttribute('aria-checked', 'true')
    expect(progress('Steps')).toHaveAttribute('aria-valuetext', '1 of 1')
    expect(within(step).getByText('Taco beef')).toHaveClass('line-through')
    expect(within(step).getByText('Brown beef.')).not.toHaveClass('line-through')
    expect(localStorage.getItem('suppergrid:cook-progress:m1')).toBe(JSON.stringify({
      revision: '2030-01-01T00:00:00Z',
      ingredients: ['i1'],
      steps: ['c1'],
    }))

    firstRender.unmount()
    renderApp('/meals/m1')
    const remountedIngredients = await screen.findByLabelText('Ingredients')
    expect(within(remountedIngredients).getByRole('checkbox', { name: /Ground beef/ })).toHaveAttribute('aria-checked', 'true')
    expect(within(screen.getByLabelText('Assembly and steps')).getByRole('checkbox', { name: /Taco beef/ })).toHaveAttribute('aria-checked', 'true')

    await user.click(screen.getByRole('button', { name: 'Reset checklist' }))
    expect(progress('Ingredients')).toHaveAttribute('aria-valuenow', '0')
    expect(progress('Steps')).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByLabelText('Cooking progress')).not.toHaveClass('sticky')
    expect(within(remountedIngredients).getByRole('checkbox', { name: /Ground beef/ })).toHaveAttribute('aria-checked', 'false')
    expect(localStorage.getItem('suppergrid:cook-progress:m1')).toBe(JSON.stringify({
      revision: '2030-01-01T00:00:00Z',
      ingredients: [],
      steps: [],
    }))
  })

  it('merges a new check with checklist progress saved by another tab', async () => {
    const user = userEvent.setup()
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: mealDetail() }),
    }))
    renderApp('/meals/m1')

    const steps = await screen.findByLabelText('Assembly and steps')
    localStorage.setItem('suppergrid:cook-progress:m1', JSON.stringify({
      revision: '2030-01-01T00:00:00Z',
      ingredients: ['i1'],
      steps: [],
    }))
    await user.click(within(steps).getByRole('checkbox', { name: /Taco beef/ }))

    expect(localStorage.getItem('suppergrid:cook-progress:m1')).toBe(JSON.stringify({
      revision: '2030-01-01T00:00:00Z',
      ingredients: ['i1'],
      steps: ['c1'],
    }))
  })

  it('invalidates a stored checklist when the meal revision changes', async () => {
    localStorage.setItem('suppergrid:cook-progress:m1', JSON.stringify({
      revision: '2029-01-01T00:00:00Z',
      ingredients: ['i1'],
      steps: ['c1'],
    }))
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: mealDetail() }),
    }))
    renderApp('/meals/m1')

    const ingredients = await screen.findByLabelText('Ingredients')
    expect(within(ingredients).getByRole('checkbox', { name: /Ground beef/ })).toHaveAttribute('aria-checked', 'false')
    expect(within(screen.getByLabelText('Assembly and steps')).getByRole('checkbox', { name: /Taco beef/ })).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('button', { name: 'Reset checklist' })).not.toBeInTheDocument()
    expect(localStorage.getItem('suppergrid:cook-progress:m1')).toBeNull()
  })

  it('preserves newer checklist progress while an older cached meal revision is visible', async () => {
    const newerProgress = JSON.stringify({
      revision: '2030-01-02T00:00:00Z',
      ingredients: ['i1'],
      steps: ['c1'],
    })
    localStorage.setItem('suppergrid:cook-progress:m1', newerProgress)
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: mealDetail() }),
    }))
    renderApp('/meals/m1')

    const ingredients = await screen.findByLabelText('Ingredients')
    expect(within(ingredients).getByRole('checkbox', { name: /Ground beef/ })).toHaveAttribute('aria-checked', 'false')
    expect(localStorage.getItem('suppergrid:cook-progress:m1')).toBe(newerProgress)
  })

  it('hides internal planner briefs and writes the full recipe in one click', async () => {
    const user = userEvent.setup()
    const detail = mealDetail({
      components: [],
      ingredients: [],
      raw_input: 'AI-planned meal brief:\nTitle: Sheet Pan Salmon\nDetails: salmon with carrots',
    })
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'POST /api/v1/meals/m1/enrich': () => ({ status: 202, body: detail }),
    }))
    renderApp('/meals/m1')

    expect(await screen.findByText("Cooking steps haven't been written for this meal yet.")).toBeInTheDocument()
    expect(screen.queryByText(/AI-planned meal brief:/)).not.toBeInTheDocument()
    expect(screen.queryByText('Kitchen Notes')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Write full recipe' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/meals/m1/enrich')).toBe(true),
    )
  })

  it('uses title-only enrichment when writing a recipe for a title-only meal', async () => {
    const user = userEvent.setup()
    const detail = mealDetail({
      components: [],
      ingredients: [],
      raw_input: null,
      source_url: null,
    })
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'POST /api/v1/meals/m1/enrich': () => ({ status: 202, body: detail }),
    }))
    renderApp('/meals/m1')

    await user.click(await screen.findByRole('button', { name: 'Write full recipe' }))

    await waitFor(() =>
      expect(calls.some((call) =>
        call.route === 'POST /api/v1/meals/m1/enrich' &&
        (call.body as { title_only?: boolean } | undefined)?.title_only === true,
      )).toBe(true),
    )
  })

  it('keeps Kitchen Notes for user-written meal notes when steps are missing', async () => {
    const detail = mealDetail({
      components: [],
      raw_input: 'Brown beef, serve with shells',
    })
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    expect(await screen.findByText('Kitchen Notes')).toBeInTheDocument()
    expect(screen.getByText('Brown beef, serve with shells')).toBeInTheDocument()
    expect(screen.queryByText("Cooking steps haven't been written for this meal yet.")).not.toBeInTheDocument()
  })

  it('shows a prominent allergen conflict callout and informational contains line', async () => {
    const detail = mealDetail({
      safety: {
        status: 'blocked_allergen',
        hits: [
          {
            allergen: 'wheat',
            ingredient: 'soy sauce',
            reason: 'traditional soy sauce is brewed with wheat',
            severity: 'confirmed',
          },
        ],
        detected_top9: ['wheat', 'soy'],
      },
    })
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    expect(await screen.findByRole('heading', { name: 'Allergen safety' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Allergen conflict/ })).toBeInTheDocument()
    expect(screen.getByText(/brewed with wheat/)).toBeInTheDocument()
    expect(screen.getByText('Contains: Wheat, Soy')).toBeInTheDocument()
  })

  it('finds and renders similar recipe citations', async () => {
    const user = userEvent.setup()
    const detail = mealDetail({ reference_recipes: [] })
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'POST /api/v1/meals/m1/find-references': () => {
        detail.reference_recipes = [
          {
            title: 'Best Taco Recipe',
            url: 'https://www.budgetbytes.com/tacos',
            domain: 'budgetbytes.com',
            snippet: 'A practical homemade taco dinner.',
          },
        ]
        return { status: 200, body: detail }
      },
    }))
    renderApp('/meals/m1')

    expect(await screen.findByRole('heading', { name: 'Similar Recipes & Citations' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Find similar recipes' }))

    const link = await screen.findByRole('link', { name: /Best Taco Recipe/ })
    expect(link).toHaveAttribute('href', 'https://www.budgetbytes.com/tacos')
    expect(link).toHaveAttribute('target', '_blank')
    expect(screen.getByText('budgetbytes.com')).toBeInTheDocument()
    expect(screen.getByText(/practical homemade taco dinner/)).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'POST /api/v1/meals/m1/find-references')).toBe(true)
  })

  it('keeps Phase 1F paste, title, and URL recovery actions on failed detail enrichment', async () => {
    const user = userEvent.setup()
    const detail = mealDetail({
      source_url: 'https://example.com/blocked',
      enrichment_status: 'failed',
      enrichment_error: 'Recipe site returned 403 Forbidden',
    })
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'POST /api/v1/meals/m1/enrich': () => ({ status: 202, body: detail }),
    }))
    renderApp('/meals/m1')

    expect(await screen.findByText(/403 Forbidden/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Paste Recipe Text' }))
    await user.type(screen.getByLabelText('Paste recipe text'), 'Taco recipe text')
    await user.click(screen.getByRole('button', { name: 'Enrich from Pasted Text' }))
    await user.click(screen.getByRole('button', { name: 'Enrich from Title' }))
    await user.click(screen.getByRole('button', { name: 'Retry URL' }))

    await waitFor(() => {
      const enrichCalls = calls.filter((call) => call.route === 'POST /api/v1/meals/m1/enrich')
      expect(enrichCalls.some((call) => (call.body as { pasted_text?: string } | undefined)?.pasted_text === 'Taco recipe text')).toBe(true)
      expect(enrichCalls.some((call) => (call.body as { title_only?: boolean } | undefined)?.title_only === true)).toBe(true)
      expect(enrichCalls.some((call) => call.body === undefined)).toBe(true)
    })
  })

  it('enters edit mode, edits notes and ingredients, saves, and returns to read view', async () => {
    const user = userEvent.setup()
    let detail = mealDetail()
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'PATCH /api/v1/meals/m1': (body) => {
        detail = { ...detail, ...(body as object) } as Schemas['MealDetailOut']
        return { status: 200, body: detail }
      },
    }))
    renderApp('/meals/m1')

    await user.click(await screen.findByRole('button', { name: 'Edit Meal' }))
    const kidNotes = await screen.findByLabelText('Kid Variation Notes')
    await user.clear(kidNotes)
    await user.type(kidNotes, 'Serve butter noodles before adding sauce.')
    await user.click(screen.getByRole('button', { name: 'Remove ingredient 1' }))
    await user.click(screen.getByRole('button', { name: /Add ingredient/ }))
    await user.type(screen.getByLabelText('Ingredient 1 name'), 'Parmesan')
    await user.type(screen.getByLabelText('Ingredient 1 quantity'), '1/2')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/meals/m1')).toBe(true))
    const patch = calls.find((call) => call.route === 'PATCH /api/v1/meals/m1')?.body as Schemas['MealUpdateRequest']
    expect(patch.kid_variation_notes).toBe('Serve butter noodles before adding sauce.')
    expect(patch.ingredients).toHaveLength(1)
    expect(patch.ingredients?.[0]).toMatchObject({ display_name: 'Parmesan', category: 'other', quantity: 0.5 })
    expect(await screen.findByText('Saved changes.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Edit Meal' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Kid Variation Notes')).not.toBeInTheDocument()
  })

  it('preserves the saved description when editing only tag metadata', async () => {
    const user = userEvent.setup()
    const detail = mealDetail({
      tags: {
        ...mealSummary().tags,
        summary: 'Seasoned beef tacos with crisp toppings.',
      },
    })
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'PATCH /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    await user.click(await screen.findByRole('button', { name: 'Edit Meal' }))
    await user.selectOptions(await screen.findByLabelText('Effort Level'), 'medium')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/meals/m1')).toBe(true))
    const patch = calls.find((call) => call.route === 'PATCH /api/v1/meals/m1')?.body as Schemas['MealUpdateRequest']
    expect(patch.tags?.summary).toBe('Seasoned beef tacos with crisp toppings.')
    expect(patch.tags?.effort_level).toBe('medium')
  })

  it('saving only note edits does not replace enriched ingredients or steps', async () => {
    const user = userEvent.setup()
    const detail = mealDetail()
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'PATCH /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    await user.click(await screen.findByRole('button', { name: 'Edit Meal' }))
    const kidNotes = await screen.findByLabelText('Kid Variation Notes')
    await user.clear(kidNotes)
    await user.type(kidNotes, 'Keep sauce on the side.')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/meals/m1')).toBe(true))
    const patch = calls.find((call) => call.route === 'PATCH /api/v1/meals/m1')?.body as Schemas['MealUpdateRequest']
    expect(patch).toEqual({ kid_variation_notes: 'Keep sauce on the side.' })
    expect(patch).not.toHaveProperty('ingredients')
    expect(patch).not.toHaveProperty('components')
  })

  it('rejects quantities the backend cannot store exactly', async () => {
    const user = userEvent.setup()
    const detail = mealDetail()
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'PATCH /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    await user.click(await screen.findByRole('button', { name: 'Edit Meal' }))
    const quantity = await screen.findByLabelText('Ingredient 1 quantity')
    await user.clear(quantity)
    await user.type(quantity, '1/8')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(await screen.findAllByText('Quantity must have at most two decimal places')).not.toHaveLength(0)
    expect(calls.some((call) => call.route === 'PATCH /api/v1/meals/m1')).toBe(false)
  })

  it('uses context-aware back navigation from location state', async () => {
    const detail = mealDetail()
    mockApi(routes([], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1', { backTo: '/', backLabel: 'Back to This Week' })

    const backLink = await screen.findByRole('link', { name: 'Back to This Week' })
    expect(backLink).toHaveAttribute('href', '/')
  })

  it('saves a candidate meal to favorites from the detail header', async () => {
    const user = userEvent.setup()
    let detail = mealDetail({ status: 'candidate' })
    const calls = mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
      'PATCH /api/v1/meals/m1': () => {
        detail = { ...detail, status: 'active' }
        return { status: 200, body: detail }
      },
    }))
    renderApp('/meals/m1')

    expect(await screen.findByRole('button', { name: 'Save to Favorites' })).toBeInTheDocument()
    expect(screen.queryByText('Candidate')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save to Favorites' }))

    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          route: 'PATCH /api/v1/meals/m1',
          body: { status: 'active' },
        }),
      ),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save to Favorites' })).not.toBeInTheDocument(),
    )
    expect(await screen.findByText('Favorite')).toBeInTheDocument()
  })

  it('hides Save to Favorites for an already active favorite', async () => {
    const detail = mealDetail({ status: 'active' })
    mockApi(routes([mealSummary()], {
      'GET /api/v1/meals/m1': () => ({ status: 200, body: detail }),
    }))
    renderApp('/meals/m1')

    expect(await screen.findByRole('heading', { name: 'Tacos' })).toBeInTheDocument()
    expect(screen.getByText('Favorite')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save to Favorites' })).not.toBeInTheDocument()
  })

  it('shows a not-found error instead of loading forever', async () => {
    mockApi(routes([], {
      'GET /api/v1/meals/missing': () => ({ status: 404, body: { detail: 'Meal not found' } }),
    }))
    renderApp('/meals/missing')

    expect(await screen.findByRole('alert')).toHaveTextContent('Meal not found or could not be loaded.')
    expect(screen.getByRole('link', { name: /Back to Meals/ })).toBeInTheDocument()
    expect(screen.queryByText('Loading meal…')).not.toBeInTheDocument()
  })
})
