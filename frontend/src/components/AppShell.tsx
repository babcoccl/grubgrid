import { CalendarDays, CookingPot, LogOut, Settings, ShoppingCart, Sprout, Tag } from 'lucide-react'
import { NavLink, Outlet } from 'react-router'

import { useAuth } from '../auth/AuthContext'
import { ThemeToggle } from '../theme/ThemeToggle'

const NAV_ITEMS = [
  { to: '/', label: 'This Week', Icon: CalendarDays },
  { to: '/meals', label: 'Meals', Icon: CookingPot },
  { to: '/shopping', label: 'Shopping', Icon: ShoppingCart },
  { to: '/staples', label: 'Staples', Icon: Sprout },
  { to: '/settings', label: 'Settings', Icon: Settings },
]

const active = 'text-emerald-700 dark:text-emerald-400'
const inactive = 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'

export function AppShell() {
  const { logout } = useAuth()
  return (
    <div className="min-h-dvh md:flex">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-zinc-200 bg-white p-4 md:flex dark:border-zinc-800 dark:bg-zinc-900">
        <span className="mb-6 flex items-center gap-2 px-2 text-lg font-semibold">
          <img src="/favicon.svg" alt="" className="size-7" />
          SupperGrid
        </span>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
          {NAV_ITEMS.flatMap(({ to, label, Icon }) =>
            to === '/meals'
              ? [
                  { to, label, Icon },
                  { to: '/deals', label: 'Deals', Icon: Tag },
                ]
              : [{ to, label, Icon }],
          ).map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
                  isActive ? `bg-emerald-50 dark:bg-emerald-950/40 ${active}` : inactive
                }`
              }
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center justify-between">
          <ThemeToggle />
          <button type="button" onClick={logout} className={`btn px-2 ${inactive}`}>
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>

      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-200 bg-white/90 px-4 py-2.5 backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-900/90">
        <span className="flex items-center gap-2 font-semibold">
          <img src="/favicon.svg" alt="" className="size-6" />
          SupperGrid
        </span>
        <div className="flex items-center gap-1">
          <NavLink
            to="/deals"
            aria-label="Deals"
            className={({ isActive }) => `btn px-2 ${isActive ? active : inactive}`}
          >
            <Tag className="size-4" aria-hidden="true" />
          </NavLink>
          <ThemeToggle />
          <button
            type="button"
            onClick={logout}
            aria-label="Sign out"
            className={`btn px-2 ${inactive}`}
          >
            <LogOut className="size-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 p-4 pb-24 md:p-8">
        <Outlet />
      </main>

      <nav
        aria-label="Main mobile"
        className="fixed inset-x-0 bottom-0 z-10 flex border-t border-zinc-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden dark:border-zinc-800 dark:bg-zinc-900"
      >
        {NAV_ITEMS.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
                isActive ? active : inactive
              }`
            }
          >
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
