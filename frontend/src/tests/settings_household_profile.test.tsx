import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown) => { status: number; body?: unknown }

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
    preferred_recipe_sites: [],
    preferred_cuisines: ['italian'],
    enable_kid_forks: true,
    health_focus: 'balanced',
    nutrition_goals: [],
    complete_meals_with_sides: true,
    show_breakfast_lunch_on_week: true,
  },
  members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
}

const cuisines: Schemas['CuisinePresetOut'][] = [
  { slug: 'italian', label: 'Italian' },
  { slug: 'mexican', label: 'Mexican / Tex-Mex' },
]

const profile: Schemas['HouseholdProfile'] = {
  schema_version: 1,
  deterministic: {
    household_name: 'The Smiths',
    adults_count: 2,
    kids_count: 1,
    people: [],
    hard_allergies: [],
    household_dislikes: [],
    dietary_notes: null,
    appliances: ['oven'],
    dinner_nights: [],
    preferred_cuisines: ['italian'],
    preferred_recipe_sites: [],
    health_focus: 'balanced',
    nutrition_goals: [],
    complete_meals_with_sides: true,
    pantry_on_hand: ['Olive oil'],
    stores: ['Hannaford'],
    favorite_meal_titles: ['Baked Ziti'],
  },
  llm_brief: {
    cooking_persona: 'A practical Italian-leaning family kitchen.',
    weeknight_strategy: 'Use fast oven dinners with shared ingredients.',
    flavor_directions: ['italian', 'comfort'],
    kid_friendly_strategy: 'Keep sauce on the side.',
    protein_rotation_hints: ['chicken'],
    search_query_themes: ['easy italian baked chicken dinner'],
  },
  brief_source: 'llm',
  updated_at: '2030-01-02T12:00:00Z',
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const route = `${request.method} ${new URL(request.url).pathname}`
    const handler = routes[route]
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body })
    if (!handler) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const result = handler(body)
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return calls
}

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/settings']}>
            <App />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

describe('settings preferred cuisines and household profile', () => {
  it('toggles cuisines, renders the profile brief and advanced details, and refreshes', async () => {
    const user = userEvent.setup()
    let currentProfile = profile
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
      'GET /api/v1/households/cuisines': () => ({ status: 200, body: cuisines }),
      'GET /api/v1/households/profile': () => ({ status: 200, body: currentProfile }),
      'PATCH /api/v1/households/current': (body) => ({
        status: 200,
        body: { ...session.household, ...(body as object) },
      }),
      'POST /api/v1/households/profile/generate': () => {
        currentProfile = {
          ...profile,
          llm_brief: { ...profile.llm_brief, cooking_persona: 'A rebuilt family kitchen.' },
        }
        return { status: 200, body: currentProfile }
      },
    })

    renderSettings()

    const italian = await screen.findByRole('button', { name: 'Italian' })
    const mexican = screen.getByRole('button', { name: 'Mexican / Tex-Mex' })
    expect(italian).toHaveAttribute('aria-pressed', 'true')
    expect(mexican).toHaveAttribute('aria-pressed', 'false')

    await user.click(mexican)
    expect(mexican).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    expect(
      calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body,
    ).toEqual({ preferred_cuisines: ['italian', 'mexican'] })

    expect(await screen.findByText('A practical Italian-leaning family kitchen.')).toBeInTheDocument()
    expect(screen.getByText('Use fast oven dinners with shared ingredients.')).toBeInTheDocument()
    expect(screen.getByText('easy italian baked chicken dinner')).toBeInTheDocument()

    await user.click(screen.getByText('View profile details (advanced)'))
    expect(screen.getByText(/"schema_version": 1/)).toBeInTheDocument()
    expect(screen.getByText(/"pantry_on_hand"/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Refresh profile' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/households/profile/generate')).toBe(true),
    )
    expect(await screen.findByText('A rebuilt family kitchen.')).toBeInTheDocument()
  })

  it('toggles health style, nutrition goals, and complete dinner sides in household defaults', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
      'GET /api/v1/households/cuisines': () => ({ status: 200, body: cuisines }),
      'GET /api/v1/households/profile': () => ({ status: 200, body: profile }),
      'PATCH /api/v1/households/current': (body) => ({
        status: 200,
        body: { ...session.household, ...(body as object) },
      }),
    })

    renderSettings()

    const healthy = await screen.findByRole('button', { name: 'Healthy & Whole-Food' })
    expect(screen.getByRole('button', { name: 'Balanced Everyday' })).toHaveAttribute('aria-pressed', 'true')
    expect(healthy).toHaveAttribute('aria-pressed', 'false')
    await user.click(healthy)
    expect(healthy).toHaveAttribute('aria-pressed', 'true')

    const highProtein = screen.getByRole('button', { name: 'High-Protein' })
    const lowerCarb = screen.getByRole('button', { name: 'Lighter / Lower-Carb' })
    expect(highProtein).toHaveAttribute('aria-pressed', 'false')
    await user.click(highProtein)
    await user.click(lowerCarb)
    expect(highProtein).toHaveAttribute('aria-pressed', 'true')
    expect(lowerCarb).toHaveAttribute('aria-pressed', 'true')

    const completeDinners = screen.getByRole('checkbox', {
      name: /Include veggie & starch sides with standalone entrees/,
    })
    expect(completeDinners).toBeChecked()
    await user.click(completeDinners)
    expect(completeDinners).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Save defaults' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true),
    )
    expect(calls.find((call) => call.route === 'PATCH /api/v1/households/current')?.body).toMatchObject({
      health_focus: 'healthy',
      nutrition_goals: ['high_protein', 'lower_carb'],
      complete_meals_with_sides: false,
    })
  })

})
