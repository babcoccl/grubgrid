import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'

import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { AppShell } from '../components/AppShell'
import { UnsavedChangesProvider } from '../components/UnsavedChangesContext'
import { ThemeProvider } from '../theme/ThemeProvider'

const welcome = {
  title: 'Welcome Chef!',
  message: 'Line 1\nLine 2',
  from_name: 'Love, Family',
}

function sessionWith(
  welcomeEasterEgg: Schemas['AuthSessionResponse']['welcome_easter_egg'],
  allergiesConfirmedAt: string | null = null,
): Schemas['AuthSessionResponse'] {
  return {
    user: { id: 'u1', email: 'vip@example.com', display_name: 'Test User' },
    role: 'owner',
    allow_third_party_store_logos: true,
    household: {
      id: 'h1',
      appliances: ['oven'],
      name: 'Test Household',
      zip_code: null,
      timezone: 'America/New_York',
      default_dinners_per_week: 5,
      default_new_meal_ratio: 0.35,
      allergies_confirmed_at: allergiesConfirmedAt,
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
      { user_id: 'u1', email: 'vip@example.com', display_name: 'Test User', role: 'owner' },
    ],
    welcome_easter_egg: welcomeEasterEgg,
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockSession(session: Schemas['AuthSessionResponse']) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const route = `${request.method} ${new URL(request.url).pathname}`
    if (route === 'GET /api/v1/auth/me') return json(session)
    throw new Error(`Unmocked API call: ${route}`)
  })
}

function renderShell(path = '/onboarding') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <UnsavedChangesProvider>
            <MemoryRouter initialEntries={[path]}>
              <Routes>
                <Route element={<AppShell />}>
                  <Route path="/onboarding" element={<div>Onboarding step one</div>} />
                  <Route path="/" element={<div>This Week kitchen</div>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </UnsavedChangesProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

describe('UX6-F welcome easter egg overlay', () => {
  it.each([null, undefined])('renders nothing when the session payload is %s', async (value) => {
    mockSession(sessionWith(value))
    renderShell()

    expect(await screen.findByText('Onboarding step one')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders the multi-line welcome, signature, and onboarding CTA', async () => {
    mockSession(sessionWith(welcome))
    renderShell()

    const dialog = await screen.findByRole('dialog', { name: 'Welcome Chef!' })
    expect(within(dialog).getByText('A little kitchen surprise')).toBeInTheDocument()
    expect(dialog).toHaveTextContent(/Line 1\s+Line 2/)
    expect(within(dialog).getByText('— Love, Family')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: "Let's set up our kitchen" })).toBeInTheDocument()
  })

  it('keeps keyboard focus cycling inside the dialog', async () => {
    const user = userEvent.setup()
    mockSession(sessionWith(welcome))
    renderShell()

    const dialog = await screen.findByRole('dialog', { name: 'Welcome Chef!' })
    const close = within(dialog).getByRole('button', { name: 'Close welcome message' })
    const cta = within(dialog).getByRole('button', { name: "Let's set up our kitchen" })
    expect(cta).toHaveFocus()

    await user.keyboard('{Tab}')
    expect(close).toHaveFocus()
    await user.keyboard('{Tab}')
    expect(cta).toHaveFocus()
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(close).toHaveFocus()
  })

  it('dismisses from the CTA, stores the per-user seen key, and stays hidden on remount', async () => {
    const user = userEvent.setup()
    mockSession(sessionWith(welcome))
    const first = renderShell()

    const dialog = await screen.findByRole('dialog', { name: 'Welcome Chef!' })
    await user.click(within(dialog).getByRole('button', { name: "Let's set up our kitchen" }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('Onboarding step one')).toBeInTheDocument()
    expect(localStorage.getItem('suppergrid:welcome-easter-egg-seen:u1')).toBe('1')
    first.unmount()

    mockSession(sessionWith(welcome))
    renderShell()
    expect(await screen.findByText('Onboarding step one')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('uses the Open SupperGrid CTA after allergy confirmation and dismisses on Escape', async () => {
    const user = userEvent.setup()
    mockSession(sessionWith(welcome, '2030-01-01T00:00:00Z'))
    renderShell('/')

    const dialog = await screen.findByRole('dialog', { name: 'Welcome Chef!' })
    expect(within(dialog).getByRole('button', { name: 'Open SupperGrid' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('This Week kitchen')).toBeInTheDocument()
    expect(localStorage.getItem('suppergrid:welcome-easter-egg-seen:u1')).toBe('1')
  })
})
