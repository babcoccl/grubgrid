import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { App } from '../App'
import type { Schemas } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { ThemeProvider } from '../theme/ThemeProvider'

const timestamp = '2030-01-01T00:00:00Z'

const session: Schemas['AuthSessionResponse'] = {
  user: { id: 'u1', email: 'alex@example.com', display_name: 'Alex' },
  role: 'owner',
  allow_third_party_store_logos: true,
  household: {
    id: 'h1',
    appliances: ['oven'],
    name: 'The Smiths',
    zip_code: null,
    timezone: 'America/New_York',
    default_dinners_per_week: 5,
    default_new_meal_ratio: 0.35,
    allergies_confirmed_at: timestamp,
    allergies: [],
    dislikes: [],
    dietary_notes: null,
    preferred_cuisines: [],
    preferred_recipe_sites: [],
    enable_kid_forks: true,
    health_focus: 'balanced',
    nutrition_goals: [],
    complete_meals_with_sides: true,
    show_breakfast_lunch_on_week: true,
  },
  members: [{ user_id: 'u1', email: 'alex@example.com', display_name: 'Alex', role: 'owner' }],
}

function mockSettingsApi() {
  const calls: { route: string; body: unknown }[] = []
  vi.mocked(fetch).mockImplementation(async (input) => {
    const request = input as Request
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`
    const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined)
    calls.push({ route, body })

    if (route === 'GET /api/v1/auth/me') return json(session)
    if (route === 'POST /api/v1/auth/logout') return new Response(null, { status: 204 })
    if (route === 'PATCH /api/v1/households/current') return json({ ...session.household, ...(body as object) })
    if (route === 'GET /api/v1/health/ready') return json({ status: 'ready', database: 'ok' })
    if (route === 'GET /api/v1/meal-plans/current') return json({ week_start_date: '2030-01-06', plan: null })
    if (route === 'GET /api/v1/deals') return json({ week_start_date: '2030-01-06', deals: [] })
    return json([])
  })
  return calls
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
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

async function dirtyZip(user: ReturnType<typeof userEvent.setup>) {
  const zip = await screen.findByLabelText('ZIP code')
  await user.type(zip, '04101')
  await waitFor(() => expect(screen.getByText(/Unsaved changes in Defaults/)).toBeInTheDocument())
}

async function clickThisWeek(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getAllByRole('link', { name: /This Week/ })[0]!)
}

describe('UX6-E settings navigation and unsaved changes', () => {
  it('renders six section links and marks Defaults unsaved when ZIP changes', async () => {
    const user = userEvent.setup()
    mockSettingsApi()
    renderSettings()

    const nav = await screen.findByRole('navigation', { name: 'Settings sections' })
    expect(within(nav).getAllByRole('link')).toHaveLength(6)
    const expectedTargets: [string, string][] = [
      ['Defaults', '#household-settings'],
      ['Schedule', '#kitchen-appliances-heading'],
      ['Family & Allergies', '#people-settings'],
      ['Taste & Profile', '#preferred-cuisines-heading'],
      ['Stores & Products', '#store-settings'],
      ['Account', '#account-appearance-heading'],
    ]
    for (const [label, target] of expectedTargets) {
      expect(within(nav).getByRole('link', { name: label })).toHaveAttribute('href', target)
    }

    await dirtyZip(user)
    expect(within(nav).getByLabelText('Unsaved changes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Jump to first unsaved' })).toBeInTheDocument()
  })

  it('jumps directly to the first dirty form save button', async () => {
    const user = userEvent.setup()
    mockSettingsApi()
    renderSettings()
    const scrolled: Element[] = []
    const originalScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolled.push(this)
    }

    try {
      await user.type(await screen.findByLabelText('Item name'), 'Peanut butter')
      await waitFor(() => expect(screen.getByText(/Unsaved changes in Stores & Products/)).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Jump to first unsaved' }))
      expect(scrolled[0]).toBe(screen.getByRole('button', { name: 'Save Product' }))
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('guards navigation, keeps drafts when staying, and navigates cleanly after save', async () => {
    const user = userEvent.setup()
    const calls = mockSettingsApi()
    renderSettings()

    await dirtyZip(user)
    await clickThisWeek(user)
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    expect(screen.getByText('You have unsaved changes in Defaults.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Stay on Settings' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('ZIP code')).toHaveValue('04101')

    await user.click(screen.getByRole('button', { name: 'Save defaults' }))
    await waitFor(() => expect(calls.some((call) => call.route === 'PATCH /api/v1/households/current')).toBe(true))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/Unsaved changes in Defaults/)).not.toBeInTheDocument())

    await clickThisWeek(user)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
  })

  it('guards internal content links as well as navigation chrome', async () => {
    const user = userEvent.setup()
    mockSettingsApi()
    renderSettings()

    await dirtyZip(user)
    await user.click(screen.getByRole('link', { name: 'View Kitchen Insights' }))

    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    expect(screen.getByLabelText('ZIP code')).toHaveValue('04101')
  })

  it('allows modified clicks to open internal links outside the current tab', async () => {
    const user = userEvent.setup()
    mockSettingsApi()
    renderSettings()

    await dirtyZip(user)
    window.addEventListener('click', (event) => event.preventDefault(), { once: true })
    fireEvent.click(screen.getByRole('link', { name: 'View Kitchen Insights' }), { button: 0, ctrlKey: true })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByLabelText('ZIP code')).toHaveValue('04101')
  })

  it('discards the draft after confirmation and leaves Settings', async () => {
    const user = userEvent.setup()
    mockSettingsApi()
    renderSettings()

    await dirtyZip(user)
    await clickThisWeek(user)
    await user.click(await screen.findByRole('button', { name: 'Discard & leave' }))

    expect(await screen.findByRole('heading', { name: 'This Week' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('clears onboarding drafts on logout', async () => {
    const user = userEvent.setup()
    window.sessionStorage.setItem('suppergrid:onboarding-draft:h1', JSON.stringify({ step: 3 }))
    mockSettingsApi()
    renderSettings()

    await screen.findByRole('heading', { name: 'Settings' })
    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)

    await waitFor(() => expect(window.sessionStorage.getItem('suppergrid:onboarding-draft:h1')).toBeNull())
  })
})
