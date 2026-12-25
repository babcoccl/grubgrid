import { useQuery } from '@tanstack/react-query'
import { ShoppingCart, Tag, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { api, errorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { WeeklyPlanSection } from '../components/WeeklyPlanSection'

const QUICKSTART_DISMISS_KEY = 'suppergrid-quickstart-dismissed'

function QuickStartBanner() {
  const [dismissed, setDismissed] = useState(
    () => window.localStorage.getItem(QUICKSTART_DISMISS_KEY) === '1',
  )
  // Reuses the exact TanStack Query cache key WeeklyPlanSection starts with,
  // so this check adds zero extra network calls.
  const planQuery = useQuery({
    queryKey: ['meal-plan', 'current', 'household-current'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meal-plans/current', {
        params: { query: {} },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
  })
  if (dismissed || !planQuery.data || planQuery.data.plan !== null) return null

  const dismiss = () => {
    window.localStorage.setItem(QUICKSTART_DISMISS_KEY, '1')
    setDismissed(true)
  }

  return (
    <section
      className="card relative border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/60 dark:bg-emerald-950/20"
      aria-label="Quick start"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss quick start"
        className="btn absolute top-3 right-3 p-1 text-stone-400 hover:text-stone-600 dark:hover:text-stone-300"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      <h2 className="font-semibold">Ready to plan your first week</h2>
      <p className="muted mt-1 max-w-xl text-sm">
        Click Plan My Week below to generate tonight&apos;s menu and shopping list. You can also
        add more family favorites or refresh local store flyers anytime.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link to="/meals" className="btn btn-secondary px-3 py-1.5 text-xs">
          Add Favorite Meals
        </Link>
        <Link to="/deals" className="btn btn-secondary px-3 py-1.5 text-xs">
          Browse Store Deals
        </Link>
      </div>
    </section>
  )
}

export function DashboardPage() {
  const { session } = useAuth()
  const deals = useQuery({
    queryKey: ['deals', 'summary'],
    queryFn: async () => (await api.GET('/api/v1/deals')).data,
    retry: false,
  })
  if (!session) return null
  const { user, household } = session
  const dealCount = deals.data?.deals.length ?? 0

  return (
    <div className="space-y-4 sm:space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div>
          <h1 className="text-xl font-semibold sm:text-2xl">This Week</h1>
          <p className="muted mt-1 hidden text-sm sm:block">
            Welcome, {user.display_name} · {household.name}
          </p>
        </div>
        <nav aria-label="Quick links" className="flex items-center gap-2">
          <Link
            to="/deals"
            className="btn btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            <Tag className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Weekly Deals
            {dealCount > 0 && (
              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                {dealCount}
              </span>
            )}
          </Link>
          <Link
            to="/shopping"
            className="btn btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            <ShoppingCart className="size-3.5" aria-hidden="true" />
            Shopping List
          </Link>
        </nav>
      </header>

      {household.allergies_confirmed_at === null && (
        <section
          className="card border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30"
          aria-label="Finish setup"
        >
          <h2 className="font-semibold">Finish setting up {household.name}</h2>
          <p className="muted mt-1 text-sm">
            Confirm allergies, pick your stores, and start planning dinners in 2 minutes.
          </p>
          <Link to="/onboarding" className="btn btn-primary mt-3 inline-flex">
            Finish setup
          </Link>
        </section>
      )}

      {household.allergies_confirmed_at !== null && <QuickStartBanner />}

      <WeeklyPlanSection />
    </div>
  )
}
