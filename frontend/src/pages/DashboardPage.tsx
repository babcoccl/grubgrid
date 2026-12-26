import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'

import { api } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { WeeklyPlanSection } from '../components/WeeklyPlanSection'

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
    </WeeklyPlanSection>
  )
}
