import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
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
      className="card surface-cream relative"
      aria-label="Quick start"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss quick start"
        className="btn absolute top-3 right-3 p-1 text-stone-600 hover:text-stone-900 dark:text-stone-300 dark:hover:text-stone-100"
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
    <WeeklyPlanSection dealCount={dealCount} subtitle={`Welcome, ${user.display_name} · ${household.name}`}>
      {household.allergies_confirmed_at === null && (
        <section
          className="card surface-cream"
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
    </WeeklyPlanSection>
  )
}
