import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

type Handler = (body: unknown) => { status: number; body?: unknown }

const session = (role: 'owner' | 'member' = 'owner'): Schemas['AuthSessionResponse'] => ({
  user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
  role,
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
  members: [
    { user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role },
    { user_id: 'u2', email: 'sam@example.com', display_name: 'Sam', role: 'member' },
  ],
})

const unauthenticated: Handler = () => ({ status: 401, body: { detail: 'Not authenticated' } })
const emptyCurrentPlan: Handler = () => ({
  status: 200,
  body: { week_start_date: '2030-01-06', plan: null },
})

/** Routes "METHOD /path" to canned responses; unknown calls fail the test loudly. */
function mockApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const route = `${request.method} ${new URL(request.url).pathname}`
    const handler = routes[route]
    if (!handler) throw new Error(`Unmocked API call: ${route}`)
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

describe('auth flows', () => {
  it('redirects unauthenticated visitors to the login page', async () => {
    mockApi({ 'GET /api/v1/auth/me': unauthenticated })
    renderApp('/meals')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument()
  })

  it('shows an error banner on bad credentials, then signs in to the dashboard', async () => {
    const user = userEvent.setup()
    let attempts = 0
    const calls = mockApi({
      'GET /api/v1/auth/me': unauthenticated,
      'POST /api/v1/auth/login': () =>
        ++attempts === 1
          ? { status: 401, body: { detail: 'Invalid email or password' } }
          : { status: 200, body: session('member') },
      'GET /api/v1/health/ready': () => ({
        status: 200,
        body: { status: 'ready', database: 'ok' },
      }),
      'GET /api/v1/meal-plans/current': emptyCurrentPlan,
      'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
    })
    renderApp('/login')

    await user.type(await screen.findByLabelText('Email'), 'alex@example.com')
    await user.type(screen.getByLabelText('Password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    // Kitchen screen is clean: no admin chrome on `/`.
    expect(screen.queryByText('Household Members')).not.toBeInTheDocument()
    expect(screen.queryByText('Invite Household Member')).not.toBeInTheDocument()
    expect(screen.queryByText(/API online|API unavailable/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/The Smiths/).length).toBeGreaterThan(0)

    // Admin surfaces live on `/settings`; members never trigger invite API calls.
    window.history.pushState({}, '', '/settings')
    await user.click(screen.getAllByRole('link', { name: 'Settings' })[0]!)
    expect(await screen.findByText('Household Members')).toBeInTheDocument()
    expect(screen.getByText('Sam')).toBeInTheDocument()
    expect(await screen.findByText('API online')).toBeInTheDocument()
    expect(screen.queryByText('Invite Household Member')).not.toBeInTheDocument()
    expect(calls.filter((call) => call.route.includes('/households/invites'))).toEqual([])
  })

  it('registers a new household without an invite', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/auth/me': unauthenticated,
      'POST /api/v1/auth/register': () => ({ status: 201, body: session() }),
      'GET /api/v1/health/ready': () => ({ status: 503, body: { detail: 'Database unavailable' } }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
      'GET /api/v1/meal-plans/current': emptyCurrentPlan,
      'GET /api/v1/deals': () => ({ status: 200, body: { week_start_date: '2030-01-06', deals: [] } }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: [] }),
    })
    renderApp('/register')

    await user.type(await screen.findByLabelText('Display name'), 'Alex')
    await user.type(screen.getByLabelText(/Household name/), 'The Smiths')
    await user.type(screen.getByLabelText('Email'), 'alex@example.com')
    await user.type(screen.getByLabelText('Password'), 'long-enough-password')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    await user.click(screen.getAllByRole('link', { name: 'Settings' })[0]!)
    expect(await screen.findByText('API unavailable')).toBeInTheDocument()
    expect(calls.find((call) => call.route === 'POST /api/v1/auth/register')?.body).toEqual({
      email: 'alex@example.com',
      password: 'long-enough-password',
      display_name: 'Alex',
      household_name: 'The Smiths',
      invite_token: null,
    })
  })

  it('shows the invite banner, hides Household Name and sends the invite token', async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      'GET /api/v1/auth/me': unauthenticated,
      'POST /api/v1/auth/register': () => ({
        status: 400,
        body: { detail: 'Invalid or expired invite' },
      }),
    })
    renderApp('/register?invite=tok-123')

    expect(await screen.findByText("You've been invited to join a household")).toBeInTheDocument()
    expect(screen.queryByLabelText(/Household name/)).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('Display name'), 'Sam')
    await user.type(screen.getByLabelText('Email'), 'sam@example.com')
    await user.type(screen.getByLabelText('Password'), 'long-enough-password')
    await user.click(screen.getByRole('button', { name: 'Join household' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or expired invite')
    expect(calls.at(-1)?.body).toMatchObject({ invite_token: 'tok-123', household_name: null })
  })

  it('lets an owner generate and revoke invite links, navigate, and sign out', async () => {
    const user = userEvent.setup()
    let invites: Schemas['InviteOut'][] = []
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session() }),
      'GET /api/v1/health/ready': () => ({
        status: 200,
        body: { status: 'ready', database: 'ok' },
      }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: invites }),
      'GET /api/v1/meal-plans/current': emptyCurrentPlan,
      'POST /api/v1/households/invites': () => {
        const expires_at = '2030-01-08T00:00:00Z'
        invites = [
          { id: 'i1', invited_email: null, expires_at, created_at: '2030-01-01T00:00:00Z' },
        ]
        return {
          status: 201,
          body: { invite_id: 'i1', invite_token: 'tok-abc', expires_at, invited_email: null },
        }
      },
      'DELETE /api/v1/households/invites/i1': () => {
        invites = []
        return { status: 204 }
      },
      'POST /api/v1/auth/logout': () => ({ status: 204 }),
      'GET /api/v1/shopping-lists/current': () => ({
        status: 200,
        body: { week_start_date: '2030-01-06', shopping_list: null },
      }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: [] }),
    })
    renderApp('/settings')

    expect(await screen.findByText('No active invites.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Generate Invite Link' }))
    expect(await screen.findByLabelText('Invite link')).toHaveValue(
      `${window.location.origin}/register?invite=tok-abc`,
    )
    expect(calls.find((call) => call.route === 'POST /api/v1/households/invites')?.body).toEqual({
      invited_email: null,
      expires_in_hours: 168,
    })

    await user.click(await screen.findByRole('button', { name: 'Revoke' }))
    expect(await screen.findByText('No active invites.')).toBeInTheDocument()

    await user.click(screen.getAllByRole('link', { name: 'Shopping' })[0]!)
    expect(
      await screen.findByRole('heading', { name: 'Weekly Shopping List' }),
    ).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument(),
    )
  })
})
