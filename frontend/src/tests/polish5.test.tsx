import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Sprout } from 'lucide-react'
import { useState } from 'react'
import { Link, MemoryRouter, Route, Routes } from 'react-router'

import { AuthProvider } from '../auth/AuthContext'
import { AppShell } from '../components/AppShell'
import { EmptyStateCard } from '../components/EmptyStateCard'
import { GlidingTabs } from '../components/GlidingTabs'
import { UnsavedChangesProvider } from '../components/UnsavedChangesContext'
import { ThemeProvider } from '../theme/ThemeProvider'

/** jsdom has no layout; each option reads its position from data attributes. */
function mockLayout() {
  const spies = (['offsetLeft', 'offsetTop', 'offsetWidth'] as const).map((property) =>
    vi.spyOn(HTMLElement.prototype, property, 'get').mockImplementation(function (this: HTMLElement) {
      return Number(this.dataset[property] ?? 0)
    }),
  )
  return () => spies.forEach((spy) => spy.mockRestore())
}

function TabsExample() {
  const [value, setValue] = useState('one')
  const options = [
    { key: 'one', left: 0, top: 0, width: 40 },
    { key: 'two', left: 48, top: 0, width: 60 },
    { key: 'wrapped', left: 0, top: 44, width: 80 },
  ]
  return (
    <GlidingTabs activeKey={value} role="tablist" aria-label="Example">
      {options.map(({ key, left, top, width }) => (
        <button
          key={key}
          role="tab"
          aria-selected={value === key}
          data-active={value === key}
          data-offset-left={left}
          data-offset-top={top}
          data-offset-width={width}
          onClick={() => setValue(key)}
        >
          {key}
        </button>
      ))}
    </GlidingTabs>
  )
}

it('glides one decorative pill along a row and snaps on first paint or a wrapped row', async () => {
  const restore = mockLayout()
  try {
    const user = userEvent.setup()
    render(<TabsExample />)
    const pill = screen.getByRole('tablist').querySelector<HTMLElement>('[aria-hidden="true"]')!
    expect(pill).toHaveClass('pointer-events-none')
    expect(pill.style).toMatchObject({ width: '40px', transform: 'translateX(0px)', transitionDuration: '0ms' })

    await user.click(screen.getByRole('tab', { name: 'two' }))
    expect(screen.getByRole('tab', { name: 'two' })).toHaveAttribute('aria-selected', 'true')
    expect(pill.style).toMatchObject({
      width: '60px',
      transform: 'translateX(48px)',
      transitionDuration: 'var(--sg-duration-base)',
    })

    await user.click(screen.getByRole('tab', { name: 'wrapped' }))
    expect(pill.style).toMatchObject({ top: '44px', width: '80px', transitionDuration: '0ms' })
  } finally {
    restore()
  }
})

it('renders an empty state with a heading and working actions', async () => {
  const user = userEvent.setup()
  const onAdd = vi.fn()
  render(
    <EmptyStateCard
      icon={Sprout}
      title="Nothing here"
      description="Add one to begin."
      primaryAction={<button onClick={onAdd}>Add</button>}
      secondaryAction={<button>Later</button>}
    />,
  )
  expect(screen.getByRole('heading', { name: 'Nothing here' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Later' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(onAdd).toHaveBeenCalledOnce()
})

it('moves the mobile lozenge and fades routes, but not first loads or query changes', async () => {
  const user = userEvent.setup()
  vi.mocked(fetch).mockImplementation(async () =>
    new Response(
      JSON.stringify({ user: { id: 'u1' }, household: { id: 'h1', name: 'Home' }, members: [], role: 'owner' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <AuthProvider>
          <UnsavedChangesProvider>
            <MemoryRouter>
              <Routes>
                <Route element={<AppShell />}>
                  <Route path="/" element={<p>Week</p>} />
                  <Route path="/staples" element={<Link to="?tab=routines">Routines</Link>} />
                  <Route path="/insights" element={<p>Charts</p>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </UnsavedChangesProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  const nav = within(await screen.findByRole('navigation', { name: 'Main mobile' }))
  const lozenge = () => screen.getByRole('navigation', { name: 'Main mobile' }).querySelector<HTMLElement>('span[aria-hidden]')
  expect(nav.getAllByRole('link')).toHaveLength(5)
  expect(lozenge()).toHaveStyle({ transform: 'translateX(0%)' })
  expect(screen.getByText('Week').parentElement).not.toHaveClass('sg-route-fade')

  await user.click(nav.getByRole('link', { name: 'Staples' }))
  expect(nav.getByRole('link', { name: 'Staples' })).toHaveAttribute('aria-current', 'page')
  expect(lozenge()).toHaveStyle({ transform: 'translateX(300%)' })
  const container = screen.getByText('Routines').parentElement!
  expect(container).toHaveClass('sg-route-fade')

  await user.click(screen.getByRole('link', { name: 'Routines' }))
  expect(screen.getByText('Routines').parentElement).toBe(container)

  // Insights is not a bottom tab, so no tab is highlighted.
  await user.click(screen.getAllByRole('link', { name: 'Insights' })[0]!)
  expect(lozenge()).not.toBeInTheDocument()
})
