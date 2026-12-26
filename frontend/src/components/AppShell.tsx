import { BarChart3, CalendarDays, CookingPot, LogOut, Settings, ShoppingCart, Sprout, Tag } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router'

import { useAuth } from '../auth/AuthContext'
import { ThemeToggle } from '../theme/ThemeToggle'
import { useUnsavedChanges } from './UnsavedChangesContext'
import { WelcomeEasterEggOverlay } from './WelcomeEasterEggOverlay'

const WORKFLOW_NAV_ITEMS = [
  { to: '/', label: 'This Week', Icon: CalendarDays },
  { to: '/shopping', label: 'Shopping List', Icon: ShoppingCart },
  { to: '/meals', label: 'Meals', Icon: CookingPot },
  { to: '/staples', label: 'Staples', Icon: Sprout },
  { to: '/deals', label: 'Deals', Icon: Tag },
]
const SECONDARY_NAV_ITEMS = [
  { to: '/insights', label: 'Insights', Icon: BarChart3 },
  { to: '/settings', label: 'Settings', Icon: Settings },
]
const MOBILE_NAV_ITEMS = [
  { to: '/', label: 'This Week', Icon: CalendarDays },
  { to: '/meals', label: 'Meals', Icon: CookingPot },
  { to: '/shopping', label: 'Shopping', Icon: ShoppingCart },
  { to: '/staples', label: 'Staples', Icon: Sprout },
  { to: '/settings', label: 'Settings', Icon: Settings },
]

function navClass(isActive: boolean) {
  return `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
    isActive ? `bg-emerald-50 dark:bg-emerald-950/40 ${active}` : inactive
  }`
}

const active = 'text-emerald-700 dark:text-emerald-400'
const inactive = 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'

/** Keyed by pathname, so query-only changes and blocked navigation never replay the fade. */
function RouteFade() {
  const navigationType = useNavigationType()
  // Decided once per route: Back/Forward and the first load restore instantly.
  const [fade] = useState(navigationType !== 'POP')
  return (
    <div className={fade ? 'sg-route-fade' : undefined}>
      <Outlet />
    </div>
  )
}

export function AppShell() {
  const { logout, session } = useAuth()
  const { dirtySections, setDirtySections } = useUnsavedChanges()
  const navigate = useNavigate()
  const location = useLocation()
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null)

  useEffect(() => {
    if (!pendingNavigation) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingNavigation(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [pendingNavigation])

  const interceptNavigationClick = (event: MouseEvent<HTMLElement>) => {
    if (!dirtySections.length) return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]')
    const href = anchor?.getAttribute('href')
    if (!anchor || !href?.startsWith('/')) return
    if (anchor.target && anchor.target !== '_self') return
    if (href === `${location.pathname}${location.search}${location.hash}`) return
    event.preventDefault()
    event.stopPropagation()
    setPendingNavigation(href)
  }

  const discardAndLeave = () => {
    if (!pendingNavigation) return
    const destination = pendingNavigation
    setDirtySections([])
    setPendingNavigation(null)
    navigate(destination)
  }

  const activeMobileIndex = MOBILE_NAV_ITEMS.findIndex(
    ({ to }) => location.pathname === to || (to !== '/' && location.pathname.startsWith(`${to}/`)),
  )

  return (
    <div className="min-h-dvh max-w-full overflow-x-clip md:flex" onClickCapture={interceptNavigationClick}>
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col overflow-y-auto border-r border-stone-200 bg-white p-4 md:flex dark:border-stone-800 dark:bg-stone-900">
        <div className="mb-6 px-2">
          <span className="flex items-center gap-2 text-lg font-semibold">
            <img src="/favicon.svg" alt="" className="size-7" />
            SupperGrid
          </span>
          {session?.household.name && (
            <span className="mt-1 block truncate text-xs text-stone-500 dark:text-stone-400">
              {session.household.name}
            </span>
          )}
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
          {WORKFLOW_NAV_ITEMS.map(({ to, label, Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => navClass(isActive)}>
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
          <div className="mt-auto flex flex-col gap-1 pt-4">
            {SECONDARY_NAV_ITEMS.map(({ to, label, Icon }) => (
              <NavLink key={to} to={to} className={({ isActive }) => navClass(isActive)}>
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </NavLink>
            ))}
          </div>
        </nav>
        <div className="flex items-center justify-between">
          <ThemeToggle />
          <button type="button" onClick={logout} className={`btn px-2 ${inactive}`}>
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>

      <header className="surface-floating sticky top-0 z-30 flex min-w-0 max-w-full items-center justify-between gap-1.5 border-b border-stone-200 px-3 py-2 md:hidden dark:border-stone-800">
        <span className="flex min-w-0 items-center gap-1.5 font-semibold">
          <img src="/favicon.svg" alt="" className="size-6 shrink-0" />
          SupperGrid
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <NavLink
            to="/insights"
            aria-label="Insights"
            className={({ isActive }) =>
              `btn min-h-10 gap-1.5 rounded-full border border-stone-300 px-3 py-1.5 text-sm font-semibold dark:border-stone-700 ${isActive ? active : inactive}`
            }
          >
            <BarChart3 className="size-4" aria-hidden="true" />
            Insights
          </NavLink>
          <NavLink
            to="/deals"
            aria-label="Deals"
            className={({ isActive }) =>
              `btn min-h-10 gap-1.5 rounded-full border border-stone-300 px-3 py-1.5 text-sm font-semibold dark:border-stone-700 ${isActive ? active : inactive}`
            }
          >
            <Tag className="size-4" aria-hidden="true" />
            Deals
          </NavLink>
        </div>
      </header>

      <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 overflow-x-clip p-4 pb-24 md:p-8">
        <RouteFade key={location.pathname} />
      </main>

      <nav
        aria-label="Main mobile"
        className="surface-floating fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 pb-[env(safe-area-inset-bottom)] md:hidden dark:border-stone-800"
      >
        <div className="relative isolate grid grid-cols-5">
          {activeMobileIndex >= 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 -z-10 w-1/5 p-1 transition-transform duration-[var(--sg-duration-base)] ease-[var(--sg-ease-out)]"
              style={{ transform: `translateX(${activeMobileIndex * 100}%)` }}
            >
              <span className="block h-full rounded-xl bg-emerald-50 dark:bg-emerald-950/60" />
            </span>
          )}
          {MOBILE_NAV_ITEMS.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `group flex min-h-11 min-w-0 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
                  isActive ? active : inactive
                }`
              }
            >
              <Icon
                className="size-5 transition-[translate] duration-[var(--sg-duration-base)] ease-[var(--sg-ease-out)] group-aria-[current=page]:-translate-y-0.5 motion-reduce:translate-y-0!"
                aria-hidden="true"
              />
              {label}
            </NavLink>
          ))}
        </div>
      </nav>

      {session?.welcome_easter_egg && <WelcomeEasterEggOverlay />}

      {pendingNavigation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="unsaved-navigation-title"
            className="card w-full max-w-md space-y-4"
          >
            <div>
              <h2 id="unsaved-navigation-title" className="text-lg font-semibold">Leave without saving?</h2>
              <p className="muted mt-1 text-sm">You have unsaved changes in {dirtySections.join(', ')}.</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-primary min-h-11" autoFocus onClick={() => setPendingNavigation(null)}>
                Stay on Settings
              </button>
              <button type="button" className="btn btn-secondary min-h-11 text-red-700 dark:text-red-300" onClick={discardAndLeave}>
                Discard & leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
