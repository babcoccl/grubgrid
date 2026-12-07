import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Sparkles, X } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { MealEnrichmentFallbacks } from '../components/MealEnrichmentFallbacks'

type Meal = Schemas['MealSummaryOut']
type SourceType = NonNullable<Schemas['MealCreateRequest']['source_type']>

const SOURCE_OPTIONS: { value: '' | SourceType; label: string }[] = [
  { value: '', label: 'All types' },
  { value: 'text_casual', label: 'Casual' },
  { value: 'recipe_url', label: 'Recipe URL' },
  { value: 'meal_helper', label: 'Meal Helper' },
]

const STATUS_TABS = [
  { value: 'active', label: 'Active' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
] as const

function isUrl(value: string) {
  return /^https?:\/\/\S+$/i.test(value.trim())
}

function tagList(meal: Meal, key: 'proteins' | 'cuisines' | 'cooking_methods'): string[] {
  const value = meal.tags[key]
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function effortLabel(meal: Meal) {
  return typeof meal.tags.effort_level === 'string' ? meal.tags.effort_level : null
}

function sourceLabel(sourceType: string) {
  return sourceType.replace(/_/g, ' ')
}

function BulkSeedModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const [entries, setEntries] = useState('')
  const seed = useMutation({
    mutationFn: async () => {
      const lines = entries.split('\n').map((line) => line.trim()).filter(Boolean)
      const { error } = await api.POST('/api/v1/meals/bulk', {
        body: { entries: lines, auto_enrich: true },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['meals'] })
      onClose()
    },
  })

  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-zinc-950/50 p-4" role="dialog" aria-label="Quick seed multiple meals">
      <div className="card w-full max-w-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Quick Seed Multiple</h2>
          <button type="button" className="btn px-2" aria-label="Close quick seed" onClick={onClose}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="muted mb-3 text-sm">Paste up to 30 favorite dinners or recipe URLs, one per line.</p>
        <textarea
          className="input min-h-48"
          aria-label="Meal entries"
          placeholder={'Tacos: plain beef for kids\nhttps://example.com/chicken-rice\nPizza night'}
          value={entries}
          onChange={(event) => setEntries(event.target.value)}
        />
        {seed.error && <p role="alert" className="error-banner mt-3">{seed.error.message}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={seed.isPending || !entries.trim()}
            onClick={() => seed.mutate()}
          >
            Seed meals
          </button>
        </div>
      </div>
    </div>
  )
}

export function MealsPage() {
  const queryClient = useQueryClient()
  const [quickInput, setQuickInput] = useState('')
  const [quickError, setQuickError] = useState<string | null>(null)
  const [showBulk, setShowBulk] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]['value']>('active')
  const [sourceFilter, setSourceFilter] = useState<'' | SourceType>('')
  const [kidForkOnly, setKidForkOnly] = useState(false)

  const mealsQuery = useQuery({
    queryKey: ['meals', search, statusFilter, sourceFilter, kidForkOnly],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals', {
        params: {
          query: {
            q: search || null,
            status: statusFilter,
            source_type: sourceFilter || null,
            has_kid_fork: kidForkOnly ? true : null,
          },
        },
      })
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
    refetchInterval: (query) =>
      (query.state.data ?? []).some((meal) => meal.enrichment_status === 'pending') ? 2000 : false,
  })

  const quickAdd = useMutation({
    mutationFn: async () => {
      const value = quickInput.trim()
      const body: Schemas['MealCreateRequest'] = isUrl(value)
        ? { source_url: value, auto_enrich: true }
        : { raw_input: value, auto_enrich: true }
      const { error } = await api.POST('/api/v1/meals', { body })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setQuickInput('')
      setQuickError(null)
      await queryClient.invalidateQueries({ queryKey: ['meals'] })
    },
    onError: (error) => setQuickError(error.message),
  })

  const retry = useMutation({
    mutationFn: async (mealId: string) => {
      const { error } = await api.POST('/api/v1/meals/{meal_id}/enrich', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['meals'] }),
  })

  const retryAll = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/meals/retry-failed')
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['meals'] }),
  })

  const submitQuickAdd = (event: FormEvent) => {
    event.preventDefault()
    if (!quickInput.trim()) return
    quickAdd.mutate()
  }

  const meals = useMemo(() => mealsQuery.data ?? [], [mealsQuery.data])
  const failedCount = meals.filter((meal) => meal.enrichment_status === 'failed').length

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">Meals</h1>

      <section className="card" aria-label="Quick add meal">
        <form onSubmit={submitQuickAdd} className="flex flex-col gap-2 sm:flex-row">
          <input
            className="input flex-1"
            aria-label="Meal description or recipe URL"
            placeholder="Describe a dinner (e.g. Tacos: plain beef for kids, seasoned for adults, frozen Spanish rice) or paste a recipe URL"
            value={quickInput}
            onChange={(event) => setQuickInput(event.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={quickAdd.isPending}>
            <Plus className="size-4" aria-hidden="true" />
            Add Meal
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setShowBulk(true)}>
            <Sparkles className="size-4" aria-hidden="true" />
            Quick Seed Multiple
          </button>
        </form>
        {quickError && <p role="alert" className="error-banner mt-3">{quickError}</p>}
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {failedCount > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={retryAll.isPending}
            onClick={() => retryAll.mutate()}
          >
            Retry All Failed
          </button>
        )}
        <input
          className="input w-52"
          aria-label="Search meals"
          placeholder="Search meals…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.value}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                statusFilter === tab.value
                  ? 'bg-emerald-600 text-white'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
              onClick={() => setStatusFilter(tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <select
          className="input w-auto"
          aria-label="Filter by source"
          value={sourceFilter}
          onChange={(event) => setSourceFilter(event.target.value as '' | SourceType)}
        >
          {SOURCE_OPTIONS.map((option) => (
            <option key={option.value || 'all'} value={option.value}>{option.label}</option>
          ))}
        </select>
        <button
          type="button"
          role="switch"
          aria-checked={kidForkOnly}
          className={`btn ${kidForkOnly ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setKidForkOnly((value) => !value)}
        >
          Kid Fork Only
        </button>
      </div>

      {mealsQuery.isLoading && <p className="muted mt-6">Loading meals…</p>}
      {mealsQuery.error && <p role="alert" className="error-banner mt-6">{mealsQuery.error.message}</p>}

      {!mealsQuery.isLoading && meals.length === 0 && (
        <section className="card mt-6 text-center">
          <h2 className="font-semibold">Start your family meal corpus</h2>
          <p className="muted mt-2 text-sm">
            Add your first 10 family dinners with Quick Add or paste them all at once with Quick Seed Multiple.
          </p>
          <button type="button" className="btn btn-primary mt-4" onClick={() => setShowBulk(true)}>
            Quick Seed Multiple
          </button>
        </section>
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {meals.map((meal) => {
          const totalMinutes = (meal.prep_minutes ?? 0) + (meal.cook_minutes ?? 0)
          const tags = [
            ...tagList(meal, 'proteins'),
            ...tagList(meal, 'cuisines'),
            ...tagList(meal, 'cooking_methods'),
            ...(effortLabel(meal) ? [effortLabel(meal)!] : []),
          ]
          return (
            <article key={meal.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link to={`/meals/${meal.id}`} className="font-semibold hover:text-emerald-700 dark:hover:text-emerald-400">
                    {meal.title}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {sourceLabel(meal.source_type)}
                    </span>
                    {totalMinutes > 0 && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        {totalMinutes} min
                      </span>
                    )}
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {meal.ingredient_count} ingredients
                    </span>
                  </div>
                </div>
                {meal.enrichment_status === 'pending' && (
                  <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    Enriching with AI…
                  </span>
                )}
                {meal.enrichment_status === 'failed' && (
                  <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                    AI enrich failed
                  </span>
                )}
              </div>
              {meal.kid_variation_notes && (
                <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <strong>Kid fork:</strong> {meal.kid_variation_notes}
                </p>
              )}
              {tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {tags.slice(0, 8).map((tag) => (
                    <span key={tag} className="rounded-full border border-zinc-200 px-2 py-0.5 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              {meal.enrichment_status === 'failed' && (
                <div className="mt-3">
                  {meal.enrichment_error && (
                    <p role="alert" className="error-banner mb-2 text-xs">
                      {meal.enrichment_error.slice(0, 180)}
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={retry.isPending}
                    onClick={() => retry.mutate(meal.id)}
                  >
                    Retry
                  </button>
                  <MealEnrichmentFallbacks mealId={meal.id} />
                </div>
              )}
            </article>
          )
        })}
      </div>

      {showBulk && <BulkSeedModal onClose={() => setShowBulk(false)} />}
    </div>
  )
}
