import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Lock, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { FeedbackBar } from './FeedbackBar'
import { useAuth } from '../auth/AuthContext'

type Plan = Schemas['MealPlanOut']
type Slot = Schemas['MealPlanSlotOut']
type Meal = Schemas['MealSummaryOut']
type SlotType = 'planned_meal' | 'leftovers' | 'eat_out' | 'skip'
type RerollMode = Schemas['SlotRerollRequest']['mode']

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DAY_PRIORITY = [1, 2, 3, 4, 5, 0, 6]
const SLOT_LABELS: Record<SlotType, string> = {
  planned_meal: 'Dinner',
  leftovers: 'Leftovers',
  eat_out: 'Eat Out',
  skip: 'Skip',
}
const REROLL_LABELS: Record<RerollMode, string> = {
  any: 'Any',
  favorite: 'Favorite',
  new: 'New',
  deal_focused: 'On Sale',
}

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function toDateInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function currentSunday() {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  date.setDate(date.getDate() - date.getDay())
  return date
}

function addWeeks(weekStart: string, weeks: number) {
  const date = new Date(`${weekStart}T00:00:00`)
  date.setDate(date.getDate() + weeks * 7)
  return toDateInput(date)
}

function formatWeekLabel(weekStart: string) {
  const date = new Date(`${weekStart}T00:00:00`)
  return `Week of ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

function formatSlotDate(slot: Slot) {
  const date = new Date(`${slot.slot_date}T00:00:00`)
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
}

function totalMinutes(slot: Slot) {
  if (!slot.meal) return null
  const total = (slot.meal.prep_minutes ?? 0) + (slot.meal.cook_minutes ?? 0)
  return total > 0 ? total : null
}

function defaultDayTypes(dinnerCount: number): Record<number, SlotType> {
  const entries = Array.from({ length: 7 }, (_, day) => [day, 'skip' as SlotType] as const)
  const result = Object.fromEntries(entries) as Record<number, SlotType>
  DAY_PRIORITY.slice(0, dinnerCount).forEach((day) => {
    result[day] = 'planned_meal'
  })
  return result
}

function mutationError(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function DinnerSlotCard({
  plan,
  slot,
  meals,
  disabled,
  onPatch,
  onReroll,
  onFeedbackSaved,
}: {
  plan: Plan
  slot: Slot
  meals: Meal[]
  disabled: boolean
  onPatch: (slot: Slot, body: Schemas['SlotUpdateRequest']) => void
  onReroll: (slot: Slot, mode: RerollMode) => void
  onFeedbackSaved: () => void
}) {
  const [rerollMode, setRerollMode] = useState<RerollMode>('any')
  const [editing, setEditing] = useState(false)
  const [kidNotes, setKidNotes] = useState(slot.custom_kid_notes ?? '')
  const [prePrepNotes, setPrePrepNotes] = useState(slot.custom_pre_prep_notes ?? '')
  const dayName = DAY_NAMES[slot.day_of_week] ?? 'Day'
  const total = totalMinutes(slot)
  const meal = slot.meal
  const unlocked = plan.status === 'draft'

  return (
    <article className="card p-4" aria-label={`${dayName} dinner`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{formatSlotDate(slot)}</h3>
          {slot.slot_type !== 'planned_meal' && (
            <p className="muted mt-1 text-sm">
              {slot.slot_type === 'skip' ? 'Unplanned / Skip' : SLOT_LABELS[slot.slot_type as SlotType]}
            </p>
          )}
        </div>
        {total && (
          <span className="rounded-full bg-zinc-100 px-2 py-1 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            {total} min
          </span>
        )}
      </div>

      {slot.slot_type === 'planned_meal' && meal ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/meals/${meal.id}`} className="font-medium text-emerald-700 hover:underline dark:text-emerald-400">
              {meal.title}
            </Link>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                meal.status === 'candidate'
                  ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
              }`}
            >
              {meal.status === 'candidate' ? 'New Idea' : 'Favorite'}
            </span>
          </div>
          {(slot.reasoning_badge || slot.matched_deals.length > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {slot.reasoning_badge && (
                <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  {slot.reasoning_badge}
                </span>
              )}
              {slot.matched_deals.map((deal) => (
                <span
                  key={deal.id}
                  className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                >
                  {deal.item_name} {deal.sale_price_text}
                </span>
              ))}
            </div>
          )}
          {(slot.custom_kid_notes ?? meal.kid_variation_notes) && (
            <p className="text-sm">
              <span className="font-medium">Kid Fork:</span> {slot.custom_kid_notes ?? meal.kid_variation_notes}
            </p>
          )}
          {(slot.custom_pre_prep_notes ?? meal.pre_prep_notes) && (
            <p className="text-sm">
              <span className="font-medium">Pre-Prep:</span> {slot.custom_pre_prep_notes ?? meal.pre_prep_notes}
            </p>
          )}
          <FeedbackBar
            mealId={meal.id}
            slotId={slot.id}
            latestRating={slot.latest_feedback?.rating ?? null}
            onSaved={onFeedbackSaved}
          />
        </div>
      ) : (
        slot.slot_type === 'planned_meal' && <p className="muted mt-3 text-sm">No meal assigned yet.</p>
      )}

      {unlocked && (
        <div className="mt-4 space-y-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
          <div className="flex flex-wrap gap-2">
            <select
              className="input w-auto min-w-28"
              aria-label={`Reroll mode for ${dayName}`}
              value={rerollMode}
              onChange={(event) => setRerollMode(event.target.value as RerollMode)}
              disabled={disabled}
            >
              {Object.entries(REROLL_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary px-2.5 py-1.5"
              onClick={() => onReroll(slot, rerollMode)}
              disabled={disabled}
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Reroll
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <select
              className="input"
              aria-label={`Swap meal for ${dayName}`}
              value=""
              onChange={(event) => {
                if (event.target.value) onPatch(slot, { meal_id: event.target.value })
              }}
              disabled={disabled}
            >
              <option value="">Swap Meal…</option>
              {meals.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <select
              className="input"
              aria-label={`Dinner type for ${dayName}`}
              value={slot.slot_type}
              onChange={(event) => onPatch(slot, { slot_type: event.target.value as SlotType })}
              disabled={disabled}
            >
              {Object.entries(SLOT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <button
              type="button"
              className="btn btn-secondary px-2.5 py-1.5"
              onClick={() => {
                setKidNotes(slot.custom_kid_notes ?? meal?.kid_variation_notes ?? '')
                setPrePrepNotes(slot.custom_pre_prep_notes ?? meal?.pre_prep_notes ?? '')
                setEditing((value) => !value)
              }}
              disabled={disabled}
            >
              Edit Notes
            </button>
            {editing && (
              <div className="mt-3 space-y-2">
                <label className="label" htmlFor={`kid-notes-${slot.id}`}>
                  Kid Fork note
                </label>
                <textarea
                  id={`kid-notes-${slot.id}`}
                  className="input min-h-16"
                  value={kidNotes}
                  onChange={(event) => setKidNotes(event.target.value)}
                />
                <label className="label" htmlFor={`prep-notes-${slot.id}`}>
                  Pre-Prep note
                </label>
                <textarea
                  id={`prep-notes-${slot.id}`}
                  className="input min-h-16"
                  value={prePrepNotes}
                  onChange={(event) => setPrePrepNotes(event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-primary px-2.5 py-1.5"
                  onClick={() => {
                    onPatch(slot, {
                      custom_kid_notes: kidNotes || null,
                      custom_pre_prep_notes: prePrepNotes || null,
                    })
                    setEditing(false)
                  }}
                  disabled={disabled}
                >
                  Save Notes
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

export function WeeklyPlanSection() {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [dinnerCount, setDinnerCount] = useState(session?.household.default_dinners_per_week ?? 5)
  const [useDeals, setUseDeals] = useState(true)
  const [notes, setNotes] = useState('')
  const [dayTypes, setDayTypes] = useState<Record<number, SlotType>>(() =>
    defaultDayTypes(session?.household.default_dinners_per_week ?? 5),
  )

  const planQuery = useQuery({
    queryKey: ['meal-plan', 'current', weekStart ?? 'household-current'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meal-plans/current', {
        params: { query: { week_start: weekStart ?? undefined } },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
  })
  const plan = planQuery.data?.plan ?? null
  const displayedWeekStart = planQuery.data?.week_start_date ?? weekStart ?? toDateInput(currentSunday())

  const navigateWeeks = (weeks: number) => {
    const defaultCount = session?.household.default_dinners_per_week ?? 5
    setDinnerCount(defaultCount)
    setUseDeals(true)
    setNotes('')
    setDayTypes(defaultDayTypes(defaultCount))
    setWeekStart(addWeeks(displayedWeekStart, weeks))
  }

  const mealsQuery = useQuery({
    queryKey: ['meals', 'planner-active'],
    enabled: plan?.status === 'draft',
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals', { params: { query: { status: 'active' } } })
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  const invalidatePlan = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
  }

  const generate = useMutation({
    mutationFn: async () => {
      const currentWeek = planQuery.data ?? (await planQuery.refetch()).data
      if (!currentWeek) throw new Error('Unable to determine the household week. Try again.')
      const plannedDays = DAY_PRIORITY.filter((day) => dayTypes[day] === 'planned_meal')
      const overrides = Object.fromEntries(
        Object.entries(dayTypes)
          .filter(([, type]) => type !== 'planned_meal')
          .map(([day, type]) => [day, type]),
      ) as Schemas['MealPlanGenerateRequest']['slot_overrides']
      const body: Schemas['MealPlanGenerateRequest'] = {
        week_start_date: currentWeek.week_start_date,
        dinners_count: Math.max(1, Math.min(7, plannedDays.length || dinnerCount)),
        days: plannedDays,
        slot_overrides: overrides,
        use_deals: useDeals,
        notes: notes.trim() || null,
        replace_locked: false,
      }
      const { data, error } = await api.POST('/api/v1/meal-plans/generate', { body })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })

  const lock = useMutation({
    mutationFn: async (planId: string) => {
      const { data, error } = await api.POST('/api/v1/meal-plans/{plan_id}/lock', {
        params: { path: { plan_id: planId } },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })
  const unlock = useMutation({
    mutationFn: async (planId: string) => {
      const { data, error } = await api.POST('/api/v1/meal-plans/{plan_id}/unlock', {
        params: { path: { plan_id: planId } },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })
  const patchSlot = useMutation({
    mutationFn: async ({ slot, body }: { slot: Slot; body: Schemas['SlotUpdateRequest'] }) => {
      if (!plan) throw new Error('No meal plan loaded.')
      const { data, error } = await api.PATCH('/api/v1/meal-plans/{plan_id}/slots/{slot_id}', {
        params: { path: { plan_id: plan.id, slot_id: slot.id } },
        body,
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })
  const reroll = useMutation({
    mutationFn: async ({ slot, mode }: { slot: Slot; mode: RerollMode }) => {
      if (!plan) throw new Error('No meal plan loaded.')
      const { data, error } = await api.POST('/api/v1/meal-plans/{plan_id}/slots/{slot_id}/reroll', {
        params: { path: { plan_id: plan.id, slot_id: slot.id } },
        body: { mode },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })

  const allergiesConfirmed = Boolean(session?.household.allergies_confirmed_at)
  const busy = generate.isPending || lock.isPending || unlock.isPending || patchSlot.isPending || reroll.isPending
  const plannedDays = DAY_PRIORITY.filter((day) => dayTypes[day] === 'planned_meal')
  const actionError = generate.error ?? lock.error ?? unlock.error ?? patchSlot.error ?? reroll.error
  const statusLabel = plan ? (plan.status === 'locked' ? 'Locked' : plan.status === 'draft' ? 'Draft' : 'Completed') : 'No Plan Yet'

  const updateDinnerCount = (count: number) => {
    const clamped = Math.max(1, Math.min(7, count))
    setDinnerCount(clamped)
    setDayTypes(defaultDayTypes(clamped))
  }

  return (
    <section className="card" aria-labelledby="weekly-plan-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="weekly-plan-heading" className="flex items-center gap-2 text-lg font-semibold">
            <CalendarDays className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            This Week's Dinners
          </h2>
          <p className="muted mt-1 text-sm">Plan proven favorites and a few sale-inspired new ideas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-secondary px-2.5 py-1.5" onClick={() => navigateWeeks(-1)} disabled={planQuery.isPending}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            Prev Week
          </button>
          <span className="min-w-28 text-center text-sm font-medium">{formatWeekLabel(displayedWeekStart)}</span>
          <button type="button" className="btn btn-secondary px-2.5 py-1.5" onClick={() => navigateWeeks(1)} disabled={planQuery.isPending}>
            Next Week
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              plan?.status === 'locked'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
            }`}
          >
            {statusLabel}
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!allergiesConfirmed ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" disabled>
              Plan My Week
            </button>
            <span className="muted text-sm">
              Confirm allergies first. <Link to="/onboarding" className="text-emerald-700 underline dark:text-emerald-400">Finish onboarding</Link>
            </span>
          </div>
        ) : (!plan || plan.status === 'draft') && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => generate.mutate()}
            disabled={busy || plannedDays.length === 0}
          >
            {generate.isPending ? 'Planning…' : plan ? 'Regenerate Draft' : 'Plan My Week'}
          </button>
        )}
        {plan?.status === 'draft' && (
          <button type="button" className="btn btn-primary" onClick={() => lock.mutate(plan.id)} disabled={busy}>
            <Lock className="size-4" aria-hidden="true" />
            Lock Plan
          </button>
        )}
        {plan?.status === 'locked' && (
          <button type="button" className="btn btn-secondary" onClick={() => unlock.mutate(plan.id)} disabled={busy}>
            Unlock to Edit
          </button>
        )}
        {plan && (
          <Link to={`/shopping?week_start=${displayedWeekStart}`} className="btn btn-secondary">
            {plan.status === 'locked' ? 'Build Shopping List' : 'View Shopping List'}
          </Link>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={customizeOpen}
          onClick={() => setCustomizeOpen((value) => !value)}
        >
          Customize this week
          <ChevronDown className={`size-4 transition-transform ${customizeOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </div>

      {plan?.status === 'locked' && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          <span>This week&apos;s plan is locked</span>{' '}
          <Link to={`/shopping?week_start=${displayedWeekStart}`} className="underline">
            Build Shopping List
          </Link>
        </div>
      )}
      {plan && (plan.generation_summary.warnings?.length ?? 0) > 0 && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          {(plan.generation_summary.warnings ?? []).map((warning, index) => (
            <p key={`${warning}-${index}`}>{warning}</p>
          ))}
        </div>
      )}
      {actionError && <p role="alert" className="error-banner mt-4">{mutationError(actionError)}</p>}
      {planQuery.error && <p role="alert" className="error-banner mt-4">{planQuery.error.message}</p>}

      {customizeOpen && (
        <div className="mt-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <label htmlFor="planner-dinner-count" className="label">
                Dinners this week
              </label>
              <input
                id="planner-dinner-count"
                className="input"
                type="number"
                min={1}
                max={7}
                value={dinnerCount}
                onChange={(event) => updateDinnerCount(Number(event.target.value))}
              />
            </div>
            <div>
              <span className="label">Weekly store deals</span>
              <button
                type="button"
                role="switch"
                aria-checked={useDeals}
                className={`btn ${useDeals ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setUseDeals((value) => !value)}
              >
                Use weekly store deals
              </button>
            </div>
            <div>
              <label htmlFor="planner-week-notes" className="label">
                Week notes
              </label>
              <input
                id="planner-week-notes"
                className="input"
                placeholder="e.g., quick 30-min meal Tuesday"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {DAY_NAMES.map((name, day) => (
              <label key={name} className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                {name.slice(0, 3)}
                <select
                  className="input mt-1"
                  aria-label={`${name} plan type`}
                  value={dayTypes[day]}
                  onChange={(event) =>
                    setDayTypes((current) => ({ ...current, [day]: event.target.value as SlotType }))
                  }
                >
                  {Object.entries(SLOT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {planQuery.isPending ? (
        <p className="muted mt-5">Loading this week…</p>
      ) : plan ? (
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {plan.slots.map((slot) => (
            <DinnerSlotCard
              key={slot.id}
              plan={plan}
              slot={slot}
              meals={mealsQuery.data ?? []}
              disabled={busy}
              onPatch={(target, body) => patchSlot.mutate({ slot: target, body })}
              onReroll={(target, mode) => reroll.mutate({ slot: target, mode })}
              onFeedbackSaved={() => void invalidatePlan()}
            />
          ))}
        </div>
      ) : (
        <div className="mt-5 rounded-lg border border-dashed border-zinc-300 px-4 py-8 text-center dark:border-zinc-700">
          <h3 className="font-semibold">No dinner plan for this week yet</h3>
          <p className="muted mt-1 text-sm">Use Plan My Week to create a draft in seconds.</p>
        </div>
      )}
    </section>
  )
}
