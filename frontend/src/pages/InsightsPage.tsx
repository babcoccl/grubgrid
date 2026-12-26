import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, Check, Sparkles, Star } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { EmptyStateCard } from '../components/EmptyStateCard'
import { GlidingTabs, glidingTabClass } from '../components/GlidingTabs'
import { StoreEmblem } from '../components/StoreEmblem'
import { ProgressTrack } from '../components/TactileCheckmark'

type Insights = Schemas['HouseholdInsightsOut']
type OverdueFavorite = Schemas['OverdueFavoriteOut']
type CurrentPlan = Schemas['CurrentMealPlanResponse']

const WEEK_OPTIONS = [4, 8, 16] as const

const SOURCE_LABELS: Record<string, string> = {
  text_casual: 'Casual',
  recipe_url: 'Recipe URL',
  ai_discovered: 'AI Discovered',
  meal_helper: 'Meal Helper',
}

// meal_plan_slots.day_of_week is 0=Sunday..6=Saturday; the picker shows Mon-first.
const DAY_PICKER: { label: string; dayOfWeek: number }[] = [
  { label: 'Mon', dayOfWeek: 1 },
  { label: 'Tue', dayOfWeek: 2 },
  { label: 'Wed', dayOfWeek: 3 },
  { label: 'Thu', dayOfWeek: 4 },
  { label: 'Fri', dayOfWeek: 5 },
  { label: 'Sat', dayOfWeek: 6 },
  { label: 'Sun', dayOfWeek: 0 },
]

function titleCase(value: string) {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
}

function useInsights(weeks: number) {
  return useQuery({
    queryKey: ['insights', 'summary', weeks],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/insights/summary', {
        params: { query: { weeks } },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    // Keeps the page and its period selector mounted while another window loads.
    placeholderData: keepPreviousData,
  })
}

function useStores() {
  return useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
}

function useCurrentPlan() {
  return useQuery({
    queryKey: ['meal-plan', 'current', 'household-current'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meal-plans/current', {
        params: { query: {} },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
  })
}

function StatCard({
  label,
  value,
  footnote,
  visual,
}: {
  label: string
  value: string
  footnote?: string
  visual?: ReactNode
}) {
  return (
    <div className="card min-w-0 !p-4" aria-label={label}>
      <p className="muted text-xs font-medium tracking-wide uppercase">{label}</p>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="text-2xl font-semibold tabular-meta">{value}</p>
        {visual}
      </div>
      {footnote && <p className="muted mt-1 text-xs tabular-meta">{footnote}</p>}
    </div>
  )
}

/** Decorative 36px ring; `percent` is null when there is nothing to measure. */
function ProgressRing({ percent }: { percent: number | null }) {
  return (
    <svg viewBox="0 0 36 36" className="size-9 shrink-0" fill="none" strokeWidth={4} aria-hidden="true">
      <circle cx={18} cy={18} r={16} className="stroke-stone-200 dark:stroke-stone-700" />
      {percent === null ? (
        <path d="M13 18h10" strokeWidth={2} strokeLinecap="round" className="stroke-stone-500 dark:stroke-stone-400" />
      ) : (
        <circle
          cx={18}
          cy={18}
          r={16}
          pathLength={100}
          strokeDasharray={100}
          strokeDashoffset={100 - percent}
          transform="rotate(-90 18 18)"
          className="stroke-emerald-600 transition-[stroke-dashoffset] duration-[var(--sg-duration-base)] ease-[var(--sg-ease-out)] dark:stroke-emerald-500"
        />
      )}
    </svg>
  )
}

function HorizontalBars({
  title,
  rows,
  colorClass,
}: {
  title: string
  rows: { label: string; count: number }[]
  colorClass: string
}) {
  const max = Math.max(1, ...rows.map((row) => row.count))
  return (
    <div>
      <h3 className="muted mb-2 text-xs font-semibold tracking-wide uppercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="muted text-sm">No data yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.label} className="flex items-center gap-2 text-sm">
              <span className="w-28 shrink-0 wrap-anywhere">{row.label}</span>
              <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
                <span
                  className={`block h-full rounded-full ${colorClass}`}
                  style={{ width: `${Math.max(6, Math.round((row.count / max) * 100))}%` }}
                />
              </span>
              <span className="muted w-6 text-right text-xs tabular-meta">{row.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RatingBadge({ rating }: { rating: number | null }) {
  if (rating === null) return null
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
      <Star className="size-3 fill-current" aria-hidden="true" />
      {rating.toFixed(1)}
    </span>
  )
}

function AddToWeekPicker({
  favorite,
  plan,
}: {
  favorite: OverdueFavorite
  plan: NonNullable<CurrentPlan['plan']>
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [addedDay, setAddedDay] = useState<number | null>(null)
  const mutation = useMutation({
    mutationFn: async ({ slotId, day }: { slotId: string; day: number }) => {
      const { data, error } = await api.PATCH('/api/v1/meal-plans/{plan_id}/slots/{slot_id}', {
        params: { path: { plan_id: plan.id, slot_id: slotId } },
        body: { meal_id: favorite.meal_id },
      })
      if (!data) throw new Error(errorMessage(error))
      return { day }
    },
    onSuccess: async ({ day }) => {
      setAddedDay(day)
      setOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
    },
  })

  if (addedDay !== null) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
        <Check className="size-3" aria-hidden="true" />
        Added {DAY_PICKER.find((d) => d.dayOfWeek === addedDay)?.label}
      </span>
    )
  }

  const dinnerSlots = plan.slots.filter((slot) => slot.meal_period === 'dinner')
  return (
    <span className="relative inline-block">
      <button
        type="button"
        className="btn btn-secondary px-2.5 py-1 text-xs font-semibold"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={`Add ${favorite.title} to this week`}
      >
        Add to This Week
      </button>
      {open && (
        <span className="absolute right-0 z-10 mt-1 grid w-56 grid-cols-4 gap-2 rounded-lg border border-stone-200 bg-white p-2 shadow-lg dark:border-stone-700 dark:bg-stone-900">
          {DAY_PICKER.map(({ label, dayOfWeek }) => {
            const slot = dinnerSlots.find((item) => item.day_of_week === dayOfWeek)
            // Only open days: never silently replace a planned dinner, leftovers, or eating out.
            const isOpen =
              slot !== undefined &&
              slot.meal_id === null &&
              (slot.slot_type === 'planned_meal' || slot.slot_type === 'skip')
            return (
              <button
                key={label}
                type="button"
                disabled={!slot || !isOpen || mutation.isPending}
                onClick={() => slot && mutation.mutate({ slotId: slot.id, day: dayOfWeek })}
                className="btn min-h-10 rounded-md border border-stone-200 px-2 py-1 text-xs font-medium hover:border-emerald-400 hover:bg-emerald-50 disabled:opacity-40 dark:border-stone-700 dark:hover:bg-emerald-950/40"
              >
                {label}
              </button>
            )
          })}
        </span>
      )}
      {mutation.isError && (
        <span className="mt-1 block text-xs text-red-600 dark:text-red-400">
          {errorMessage(mutation.error)}
        </span>
      )}
    </span>
  )
}

export function InsightsPage() {
  const [weeks, setWeeks] = useState<number>(8)
  const insights = useInsights(weeks)
  const planQuery = useCurrentPlan()
  const storesQuery = useStores()

  if (insights.isLoading) {
    return <p className="muted p-4 text-sm">Loading insights…</p>
  }
  if (insights.isError || !insights.data) {
    return (
      <p className="p-4 text-sm text-red-600 dark:text-red-400">
        {errorMessage(insights.error, 'Could not load insights.')}
      </p>
    )
  }
  const data: Insights = insights.data
  const { overview, deal_utilization: deals } = data
  const plan = planQuery.data?.plan ?? null
  const draftPlan = plan?.status === 'draft' ? plan : null
  // Ranked by the API, highest rating first with unrated meals last.
  const topMeal = data.top_favorites[0]?.avg_rating != null ? data.top_favorites[0] : null
  const hasMeals = overview.total_active_meals > 0
  const isBrandNew = !hasMeals && overview.total_plans_locked === 0

  return (
    <div className="min-w-0 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-editorial">
            <BarChart3 className="size-6 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Kitchen Insights
          </h1>
          <p className="muted mt-1 text-sm">
            How your family eats, rotates favorites, and saves on weekly deals.
          </p>
        </div>
        <GlidingTabs
          activeKey={weeks}
          role="group"
          aria-label="Lookback window"
          className="flex gap-2 rounded-full border border-stone-200 p-1 dark:border-stone-700"
        >
          {WEEK_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setWeeks(option)}
              aria-pressed={weeks === option}
              data-active={weeks === option}
              className={`inline-flex min-h-10 items-center rounded-full px-3 py-1 text-xs font-semibold ${glidingTabClass(weeks === option)}`}
            >
              {option} weeks
            </button>
          ))}
        </GlidingTabs>
      </header>

      {isBrandNew ? (
        <EmptyStateCard
          icon={Sparkles}
          title="Your kitchen story starts here"
          description="Add a few family favorites and plan a week to see tastes, rotation, and deal savings."
          primaryAction={<Link to="/meals" className="btn btn-primary min-h-11">Add Meals</Link>}
          secondaryAction={<Link to="/" className="btn btn-secondary min-h-11">Plan My Week</Link>}
        />
      ) : (
        <>
          {topMeal && (
            <section className="card surface-cream" aria-label="Top-rated family meal">
              <p className="muted flex items-center gap-1.5 text-xs font-bold tracking-wide uppercase">
                <Star className="size-3.5 fill-current text-amber-600 dark:text-amber-400" aria-hidden="true" />
                Family favorite #1
              </p>
              <h2 className="font-editorial mt-1.5 text-2xl wrap-anywhere md:text-3xl">
                <Link
                  to={`/meals/${topMeal.meal_id}`}
                  state={{ backTo: '/insights', backLabel: 'Back to Insights' }}
                  className="hover:underline"
                >
                  {topMeal.title}
                </Link>
              </h2>
              <p className="muted mt-1.5 text-sm tabular-meta">
                {`${topMeal.avg_rating!.toFixed(1)} average rating · planned ${topMeal.times_planned} ${topMeal.times_planned === 1 ? 'time' : 'times'}`}
              </p>
            </section>
          )}

          <section
            className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4"
            aria-label="Family overview"
          >
            <StatCard
              label="Meals in Library"
              value={String(overview.total_active_meals)}
              footnote={
                overview.blocked_meals_count > 0
                  ? `${overview.blocked_meals_count} blocked for safety`
                  : undefined
              }
            />
            <StatCard
              label="Kid-Fork Ready"
              value={hasMeals ? `${overview.kid_fork_coverage_pct}%` : '—'}
              footnote={hasMeals ? `${overview.meals_with_kid_forks} of ${overview.total_active_meals} meals` : 'No meals yet'}
              visual={<ProgressRing percent={hasMeals ? overview.kid_fork_coverage_pct : null} />}
            />
            <StatCard
              label="Weeks Locked"
              value={String(overview.total_plans_locked)}
              footnote={`${overview.total_feedback_count} feedback ratings`}
            />
            <StatCard
              label="Deal-Powered Dinners"
              value={String(deals.deal_matched_dinners)}
              footnote={`${deals.shopping_items_on_sale} sale items shopped`}
            />
          </section>

          {data.overdue_favorites.length === 0 ? (
            <p className="muted px-1 text-sm">
              <span className="font-semibold">Bring These Back:</span> Nice rotation! Every favorite is fresh in the mix.
            </p>
          ) : (
            <section className="card" aria-labelledby="overdue-heading">
              <h2 id="overdue-heading" className="text-lg font-semibold">
                Bring These Back
              </h2>
              <p className="muted mt-0.5 text-sm">
                Loved meals your family hasn&apos;t had in 3+ weeks.
              </p>
              <ul className="mt-3 divide-y divide-stone-100 dark:divide-stone-800">
                {data.overdue_favorites.map((favorite) => (
                  <li
                    key={favorite.meal_id}
                    className="flex flex-wrap items-center gap-2 py-2.5"
                  >
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold tabular-meta text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      {favorite.days_since_planned} days ago
                    </span>
                    <Link
                      to={`/meals/${favorite.meal_id}`}
                      state={{ backTo: '/insights', backLabel: 'Back to Insights' }}
                      className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      {favorite.title}
                    </Link>
                    <RatingBadge rating={favorite.avg_rating} />
                    <span className="muted text-xs tabular-meta">{favorite.times_planned}× planned</span>
                    <span className="ml-auto">
                      {draftPlan ? (
                        <AddToWeekPicker favorite={favorite} plan={draftPlan} />
                      ) : (
                        <Link
                          to="/"
                          className="btn btn-secondary px-2.5 py-1 text-xs font-semibold"
                        >
                          Plan This Week
                        </Link>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="card" aria-labelledby="hits-heading">
              <h2 id="hits-heading" className="text-lg font-semibold">
                Top Family Hits
              </h2>
              {data.top_favorites.length === 0 ? (
                <p className="muted mt-2 text-sm">
                  Rate a few dinners after eating and your greatest hits will rank here.
                </p>
              ) : (
                <ol className="mt-3 space-y-2">
                  {data.top_favorites.map((favorite, index) => (
                    <li key={favorite.meal_id} className="flex items-center gap-2 text-sm">
                      <span className="muted w-5 shrink-0 text-right text-xs font-semibold tabular-meta">
                        {index + 1}
                      </span>
                      <Link
                        to={`/meals/${favorite.meal_id}`}
                        state={{ backTo: '/insights', backLabel: 'Back to Insights' }}
                        className="truncate font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {favorite.title}
                      </Link>
                      <RatingBadge rating={favorite.avg_rating} />
                      <span className="muted text-xs tabular-meta">{favorite.times_planned}×</span>
                      {favorite.kid_variation_notes &&
                        favorite.kid_variation_notes.trim() !== '' && (
                          <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                            Kid Fork
                          </span>
                        )}
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="card" aria-labelledby="deals-heading">
              <h2 id="deals-heading" className="text-lg font-semibold">
                Weekly Deal Wins
              </h2>
              <h3 className="mt-3 mb-1.5 text-sm font-semibold">Deal adoption</h3>
              <ProgressTrack value={deals.plans_using_deals} total={deals.plans_in_window} label="Deal adoption" />
              <p className="muted mt-1.5 text-sm tabular-meta">
                {deals.plans_in_window > 0
                  ? `${deals.plans_using_deals} of ${deals.plans_in_window} plans in the last ${deals.weeks_analyzed} weeks used store deals.`
                  : `No plans in the last ${deals.weeks_analyzed} weeks.`}
              </p>
              {deals.top_deal_stores.length === 0 ? (
                <p className="muted mt-2 text-sm">
                  No deal matches yet — refresh weekly flyers and plan a week to start saving.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {deals.top_deal_stores.map((store) => {
                    const max = Math.max(
                      ...deals.top_deal_stores.map((item) => item.matched_count),
                    )
                    return (
                      <li key={store.store_id} className="flex items-center gap-2.5">
                        <StoreEmblem slug={store.store_slug} name={store.store_name} logoUrl={(storesQuery.data ?? []).find((item) => item.id === store.store_id)?.logo_url} size="sm" />
                        <span className="w-28 shrink-0 text-sm font-medium wrap-anywhere">
                          {store.store_name}
                        </span>
                        <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
                          <span
                            className="block h-full rounded-full bg-emerald-500 dark:bg-emerald-600"
                            style={{
                              width: `${Math.max(6, Math.round((store.matched_count / max) * 100))}%`,
                            }}
                          />
                        </span>
                        <span className="muted w-8 text-right text-xs font-semibold tabular-meta">
                          {store.matched_count}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>

          <section className="card" aria-labelledby="mix-heading">
            <h2 id="mix-heading" className="text-lg font-semibold">
              Rotation &amp; Corpus Mix
            </h2>
            <div className="mt-4 grid min-w-0 gap-6 md:grid-cols-3">
              <HorizontalBars
                title="Top Proteins"
                rows={data.top_proteins.map((row) => ({
                  label: titleCase(row.label),
                  count: row.count,
                }))}
                colorClass="bg-emerald-500 dark:bg-emerald-600"
              />
              <HorizontalBars
                title="Top Cuisines"
                rows={data.top_cuisines.map((row) => ({
                  label: titleCase(row.label),
                  count: row.count,
                }))}
                colorClass="bg-amber-500 dark:bg-amber-600"
              />
              <HorizontalBars
                title="Meal Sources"
                rows={overview.source_breakdown.map((row) => ({
                  label: SOURCE_LABELS[row.label] ?? titleCase(row.label),
                  count: row.count,
                }))}
                colorClass="bg-stone-400 dark:bg-stone-500"
              />
            </div>
          </section>
        </>
      )}
    </div>
  )
}
