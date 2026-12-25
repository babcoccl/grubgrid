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
    enable_kid_forks: true,
    health_focus: 'balanced',
    nutrition_goals: [],
    complete_meals_with_sides: true,
      show_breakfast_lunch_on_week: true,
  },
  members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
}

function personOut(overrides: Partial<Schemas['HouseholdPersonOut']>): Schemas['HouseholdPersonOut'] {
  return {
    id: 'p1',
    household_id: 'h1',
    name: 'Emma',
    role: 'kid',
    linked_user_id: null,
    allergies: ['milk'],
    block_household_plan: false,
    dislikes: [],
    likes: [],
    notes: null,
    is_active: true,
    sort_order: 0,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    ...overrides,
  }
}

function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const handler = routes[route]
    if (!handler) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body })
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

describe('settings household people', () => {
  it('creates, edits, and deletes a household person profile', async () => {
    const user = userEvent.setup()
    let people: Schemas['HouseholdPersonOut'][] = []
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
      'GET /api/v1/households/people': () => ({ status: 200, body: people }),
      'POST /api/v1/households/people': (body) => {
        const created = personOut({ ...(body as Partial<Schemas['HouseholdPersonOut']>) })
        people = [created]
        return { status: 201, body: created }
      },
      'PATCH /api/v1/households/people/p1': (body) => {
        people = [{ ...people[0], ...(body as object) } as Schemas['HouseholdPersonOut']]
        return { status: 200, body: people[0] }
      },
      'DELETE /api/v1/households/people/p1': () => {
        people = []
        return { status: 204 }
      },
    })

    renderSettings()
    expect(await screen.findByRole('heading', { name: 'Family & Household Profiles' })).toBeInTheDocument()

    // Create
    await user.type(screen.getByLabelText(/^Name/), 'Emma')
    await user.click(screen.getByRole('button', { name: 'Person allergy milk' }))
    await user.click(screen.getByRole('button', { name: 'Add Person' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'POST /api/v1/households/people')).toBe(true),
    )
    const createBody = calls.find((call) => call.route === 'POST /api/v1/households/people')?.body as {
      name: string
      allergies: string[]
      block_household_plan: boolean
    }
    expect(createBody.name).toBe('Emma')
    expect(createBody.allergies).toEqual(['milk'])
    expect(createBody.block_household_plan).toBe(false)
    expect(await screen.findByText('Emma')).toBeInTheDocument()
    expect(screen.getByText('Flags meals')).toBeInTheDocument()
    expect(screen.getAllByText('Kid').length).toBeGreaterThan(0)

    // Edit: enable hard-block
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await user.click(screen.getByRole('checkbox', { name: /Hard-block meals/ }))
    await user.click(screen.getByRole('button', { name: 'Save Person' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'PATCH /api/v1/households/people/p1')).toBe(true),
    )
    const patchBody = calls.find((call) => call.route === 'PATCH /api/v1/households/people/p1')?.body as {
      block_household_plan: boolean
    }
    expect(patchBody.block_household_plan).toBe(true)
    expect(await screen.findByText('Blocks meals')).toBeInTheDocument()

    // Delete requires an inline named confirmation; cancel preserves the member.
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Remove Emma?')).toBeInTheDocument()
    expect(calls.some((call) => call.route === 'DELETE /api/v1/households/people/p1')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Remove Emma?')).not.toBeInTheDocument()
    expect(screen.getByText('Emma')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() =>
      expect(calls.some((call) => call.route === 'DELETE /api/v1/households/people/p1')).toBe(true),
    )
    await waitFor(() => expect(screen.queryByText('Emma')).not.toBeInTheDocument())
  })
})
