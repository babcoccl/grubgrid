import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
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

const existingToken: Schemas['CompanionTokenOut'] = {
  id: 'tok-existing',
  label: 'Laptop Edge',
  token_prefix: 'sgc_existing',
  user_display_name: 'Alex',
  last_used_at: null,
  created_at: '2030-01-01T00:00:00Z',
}

const createdToken: Schemas['CompanionTokenCreatedResponse'] = {
  id: 'tok-new',
  label: 'Windows Chrome',
  token_prefix: 'sgc_newtoke',
  token: 'sgc_newtokenplaintext',
  created_at: '2030-01-02T00:00:00Z',
}

const createdTokenListed: Schemas['CompanionTokenOut'] = {
  id: createdToken.id,
  label: createdToken.label,
  token_prefix: createdToken.token_prefix,
  user_display_name: 'Alex',
  last_used_at: null,
  created_at: createdToken.created_at,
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

describe('settings browser companion tokens', () => {
  it('creates a copy-once token, lists active tokens, and revokes one', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    let tokens = [existingToken]
    const calls = mockApi({
      'GET /api/v1/auth/me': () => ({ status: 200, body: session }),
      'GET /api/v1/health/ready': () => ({ status: 200, body: { status: 'ready', database: 'ok' } }),
      'GET /api/v1/households/invites': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/stores': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/store-presets': () => ({ status: 200, body: [] }),
      'GET /api/v1/households/companion-tokens': () => ({ status: 200, body: tokens }),
      'POST /api/v1/households/companion-tokens': () => {
        tokens = [createdTokenListed, ...tokens]
        return { status: 201, body: createdToken }
      },
      'DELETE /api/v1/households/companion-tokens/tok-existing': () => {
        tokens = tokens.filter((token) => token.id !== 'tok-existing')
        return { status: 204 }
      },
    })

    renderSettings()
    expect(await screen.findByRole('heading', { name: 'Browser Companion (Chrome & Edge)' })).toBeInTheDocument()
    expect(await screen.findByText('Laptop Edge')).toBeInTheDocument()
    expect(screen.getByText(/Never used/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('Companion token label'), 'Windows Chrome')
    await user.click(screen.getByRole('button', { name: 'Generate Companion Token' }))
    expect(await screen.findByText(/Copy this token now/)).toBeInTheDocument()
    expect(screen.getByLabelText('New companion token')).toHaveValue('sgc_newtokenplaintext')
    expect(calls.find((call) => call.route === 'POST /api/v1/households/companion-tokens')?.body).toEqual({
      label: 'Windows Chrome',
    })

    await user.click(screen.getByRole('button', { name: /^Copy$/ }))
    expect(writeText).toHaveBeenCalledWith('sgc_newtokenplaintext')
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(await screen.findByText('Windows Chrome')).toBeInTheDocument()

    const existingRow = screen.getByText('Laptop Edge').closest('li')!
    await user.click(within(existingRow).getByRole('button', { name: /Revoke/ }))
    await waitFor(() => expect(screen.queryByText('Laptop Edge')).not.toBeInTheDocument())
    expect(
      calls.some((call) => call.route === 'DELETE /api/v1/households/companion-tokens/tok-existing'),
    ).toBe(true)
  })
})
