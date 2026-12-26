import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Clock, CookingPot, Pencil, Plus, SearchX, Sparkles, Trash2, X } from 'lucide-react'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { EmptyStateCard } from '../components/EmptyStateCard'
import { GlidingTabs, glidingTabClass } from '../components/GlidingTabs'
import { MealEditor } from '../components/MealEditor'
import { MealEnrichmentFallbacks } from '../components/MealEnrichmentFallbacks'
import { SafetyBadge } from '../components/SafetyBadge'
import { MealPhoto } from '../components/MealPhoto'
import { SmoothDisclosure } from '../components/SmoothDisclosure'
import { mealTagValues, titleCase } from '../lib/mealVisuals'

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

const INTAKE_EXAMPLES = [
  {
    label: 'Simple (2–3 words)',
    example: 'Beef tacos',
    help: 'AI expands the full dinner',
  },
  {
    label: 'With your tweaks',
    example: 'Beef tacos — plain beef for kids, frozen Spanish rice, broccoli',
    help: 'Match how your family cooks',
  },
  {
    label: 'Recipe URL',
    example: 'https://budgetbytes.com/...',
    help: 'Imports ingredients & link',
  },
]

function isUrl(value: string) {
  return /^https?:\/\/\S+$/i.test(value.trim())
}

function effortLabel(meal: Meal) {
  return typeof meal.tags.effort_level === 'string' ? meal.tags.effort_level : null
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
    <div className="fixed inset-0 z-40 grid place-items-center bg-stone-950/55 p-4" role="dialog" aria-label="Quick seed multiple meals">
      <div className="card w-full max-w-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Quick Seed Multiple</h2>
          <button type="button" className="btn px-2" aria-label="Close quick seed" onClick={onClose}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="muted mb-3 text-sm">
          Paste up to 30 favorites, one per line: simple 2–3 word dinners, casual notes with family tweaks, or recipe URLs.
        </p>
        <textarea
          className="input min-h-48"
          aria-label="Meal entries"
          placeholder={'Beef tacos\nBeef tacos — plain beef for kids, frozen Spanish rice, broccoli\nhttps://budgetbytes.com/...'}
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

function InPlaceMealEditor({
  mealId,
  kidForksEnabled,
  onClose,
}: {
  mealId: string
  kidForksEnabled: boolean
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const detailQuery = useQuery({
    queryKey: ['meal', mealId],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error, 'Meal not found'))
      return data
    },
    refetchInterval: (query) =>
      query.state.data?.enrichment_status === 'pending' ? 2000 : false,
  })

  if (detailQuery.isLoading) {
    return (
      <div className="card col-span-full p-4" aria-label="Loading meal editor">
        <p className="muted text-sm">Loading meal editor…</p>
      </div>
    )
  }
  if (!detailQuery.data) {
    return (
      <div className="card col-span-full p-4">
        <p role="alert" className="error-banner">Could not load this meal for editing.</p>
        <button type="button" className="btn btn-secondary mt-2" onClick={onClose}>Close</button>
      </div>
    )
  }
  return (
    <div className="col-span-full" data-testid="in-place-meal-editor">
      <MealEditor
        key={detailQuery.data.updated_at}
        meal={detailQuery.data}
        kidForksEnabled={kidForksEnabled}
        showDelete={false}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['meals'] })
          await queryClient.invalidateQueries({ queryKey: ['meal', mealId] })
          onClose()
        }}
        onCancel={onClose}
      />
    </div>
  )
}

function MealCard({
  meal,
  kidForksEnabled,
  editing,
  onEdit,
  onCloseEditor,
}: {
  meal: Meal
  kidForksEnabled: boolean
  editing: boolean
  onEdit: () => void
  onCloseEditor: () => void
}) {
  const queryClient = useQueryClient()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: meal.id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['meals'] })
    },
  })

  const retry = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/meals/{meal_id}/enrich', {
        params: { path: { meal_id: meal.id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['meals'] }),
  })

  const totalMinutes = (meal.prep_minutes ?? 0) + (meal.cook_minutes ?? 0)
  const tags = [...mealTagValues(meal.tags), ...(effortLabel(meal) ? [effortLabel(meal)!] : [])]

  if (editing) {
    return <InPlaceMealEditor mealId={meal.id} kidForksEnabled={kidForksEnabled} onClose={onCloseEditor} />
  }

  return (
    <article className="card-raised flex min-w-0 flex-col p-4">
      <MealPhoto
        mealId={meal.id}
        tags={meal.tags}
        variant="library"
        imageUrl={meal.image_url}
        alt={meal.title}
        className="-mx-4 -mt-4 mb-3"
        imageSource={meal.image_source}
        attributionUrl={meal.image_attribution_url}
        attributionLabel={meal.image_attribution_label}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to={`/meals/${meal.id}`} className="block min-w-0 font-editorial text-[1.3125rem]/6.25 text-stone-900 [overflow-wrap:anywhere] lg:text-2xl/7 hover:text-emerald-700 dark:text-stone-100 dark:hover:text-emerald-400">
            {meal.title}
          </Link>
          <div className="muted mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm tabular-meta">
            {totalMinutes > 0 && (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3.5" aria-hidden="true" />
                {totalMinutes} min
              </span>
            )}
            <span>{meal.ingredient_count} ingredients</span>
            <SafetyBadge safety={meal.safety} />
          </div>
        </div>
        {meal.enrichment_status === 'pending' && (
          <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            Writing recipe…
          </span>
        )}
        {meal.enrichment_status === 'failed' && (
          <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
            AI enrich failed
          </span>
        )}
      </div>
      {meal.enrichment_notice && (
        <p
          role="status"
          className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          {meal.enrichment_notice}
        </p>
      )}
      {meal.recipe_summary && (
        <p className="mt-3 line-clamp-2 text-sm text-stone-700 dark:text-stone-300">{meal.recipe_summary}</p>
      )}
      {kidForksEnabled && meal.kid_variation_notes && (
        <p className="muted mt-2 truncate text-xs">
          <span className="font-medium">Kid Fork:</span> {meal.kid_variation_notes}
        </p>
      )}
      {tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {tags.slice(0, 8).map((tag) => (
            <span key={tag} className="rounded-full border border-stone-200 px-2 py-0.5 text-xs text-stone-600 dark:border-stone-700 dark:text-stone-400">
              {titleCase(tag)}
            </span>
          ))}
        </div>
      )}
      {meal.enrichment_status === 'failed' && (
        <div className="mt-3 rounded-xl border border-red-200 bg-red-50/60 p-3 dark:border-red-900/70 dark:bg-red-950/20">
          {meal.enrichment_error && (
            <p role="alert" className="error-banner mb-2 text-xs">
              {meal.enrichment_error.slice(0, 180)}
            </p>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={retry.isPending}
            onClick={() => retry.mutate()}
          >
            Retry
          </button>
          <MealEnrichmentFallbacks mealId={meal.id} />
        </div>
      )}
      {remove.error && <p role="alert" className="error-banner mt-3">{remove.error.message}</p>}
      <div className="mt-auto -mb-2 flex flex-wrap items-center gap-1 pt-3">
        <button type="button" className="btn muted min-h-10 px-2.5 py-1.5 hover:bg-stone-100 dark:hover:bg-stone-700/60" onClick={onEdit}>
          <Pencil className="size-4" aria-hidden="true" />
          Edit
        </button>
        {confirmDelete ? (
          <span className="flex items-center gap-2">
            <span className="text-sm font-medium text-red-700 dark:text-red-300">Delete?</span>
            <button type="button" className="btn bg-red-600 px-2.5 py-1.5 text-white hover:bg-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Confirm
            </button>
            <button type="button" className="btn btn-secondary px-2.5 py-1.5" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="btn muted min-h-10 px-2.5 py-1.5 hover:bg-stone-100 dark:hover:bg-stone-700/60" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-4" aria-hidden="true" />
            Delete
          </button>
        )}
      </div>
    </article>
  )
}

export function MealsPage() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const kidForksEnabled = session?.household.enable_kid_forks ?? true
  const [quickInput, setQuickInput] = useState('')
  const [quickError, setQuickError] = useState<string | null>(null)
  const quickInputRef = useRef<HTMLInputElement>(null)
  const [showBulk, setShowBulk] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]['value']>('active')
  const [sourceFilter, setSourceFilter] = useState<'' | SourceType>('')
  const [kidForkOnly, setKidForkOnly] = useState(false)
  const [editingMealId, setEditingMealId] = useState<string | null>(null)
  const [photoStatus, setPhotoStatus] = useState<string | null>(null)
  const [showExamples, setShowExamples] = useState(false)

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

  const libraryPresenceQuery = useQuery({
    queryKey: ['meals', 'library-presence'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals', {
        params: { query: { q: null, status: 'all', source_type: null, has_kid_fork: null } },
      })
      if (error) throw new Error(errorMessage(error))
      return (data ?? []).length > 0
    },
    enabled: mealsQuery.isSuccess && (mealsQuery.data ?? []).length === 0,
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

  const retryAll = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/meals/retry-failed')
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['meals'] }),
  })

  const invalidatePhotoQueries = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meals'] })
    await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
  }

  const refreshPhotos = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/meals/photos/refresh', {
        body: { scope: 'missing_or_legacy' },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async (data) => {
      setPhotoStatus(
        `Refreshing linked recipe photos for ${data?.queued_count ?? 0} meals in the background…`,
      )
      await invalidatePhotoQueries()
      // Gently refetch a few times so newly cached photos appear without a manual reload.
      for (let step = 1; step <= 5; step += 1) {
        window.setTimeout(() => {
          void invalidatePhotoQueries()
        }, step * 3000)
      }
    },
  })

  const clearStockPhotos = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/meals/photos/clear-stock')
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setPhotoStatus(null)
      await invalidatePhotoQueries()
    },
  })

  const submitQuickAdd = (event: FormEvent) => {
    event.preventDefault()
    if (!quickInput.trim()) return
    quickAdd.mutate()
  }

  const meals = useMemo(() => mealsQuery.data ?? [], [mealsQuery.data])
  const failedCount = meals.filter((meal) => meal.enrichment_status === 'failed').length
  const legacyStockCount = meals.filter((meal) => meal.image_source === 'pixabay').length
  const missingPhotoCount = meals.filter((meal) => !meal.image_url).length
  const hasLibraryMeals = mealsQuery.isSuccess && meals.length > 0
    ? true
    : mealsQuery.isSuccess
      ? libraryPresenceQuery.data ?? (libraryPresenceQuery.isError ? false : undefined)
      : undefined

  const examplesGrid = (
    <div className="grid min-w-0 gap-2 sm:grid-cols-3">
      {INTAKE_EXAMPLES.map((item) => (
        <button
          key={item.label}
          type="button"
          className="w-full min-w-0 overflow-hidden rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/60 dark:border-stone-700 dark:bg-stone-950/40 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/25"
          onClick={() => {
            if (!quickInput.trim()) setQuickInput(item.example)
          }}
        >
          <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">{item.label}</span>
          <span className="mt-1 block truncate text-sm text-stone-900 dark:text-stone-100">{item.example}</span>
          <span className="muted mt-1 block text-xs">{item.help}</span>
        </button>
      ))}
    </div>
  )

  const quickSeedButton = (
    <button type="button" className="btn btn-secondary min-h-10" onClick={() => setShowBulk(true)}>
      <Sparkles className="size-4" aria-hidden="true" />
      Quick Seed Multiple
    </button>
  )

  const filtersActive = Boolean(search || sourceFilter || kidForkOnly || statusFilter !== 'active')
  const resetFilters = () => {
    setSearch('')
    setSourceFilter('')
    setKidForkOnly(false)
    // With nothing filtered, every saved meal is blocked or archived, so widen instead.
    setStatusFilter(filtersActive ? 'active' : 'all')
  }

  const quickAddSection = (examplesExpanded: boolean) => (
    <section className={`card ${examplesExpanded ? '' : 'mt-4 p-4'}`} aria-label="Quick add meal">
      <h2 className="font-semibold">Add a meal</h2>
      <form onSubmit={submitQuickAdd} className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          ref={quickInputRef}
          className="input min-h-10 flex-1"
          aria-label="Meal description or recipe URL"
          placeholder="Beef tacos, Beef tacos — plain beef for kids…, or paste a recipe URL"
          value={quickInput}
          onChange={(event) => setQuickInput(event.target.value)}
        />
        <button type="submit" className="btn btn-primary min-h-11" disabled={quickAdd.isPending}>
          <Plus className="size-4" aria-hidden="true" />
          Add Meal
        </button>
        {!examplesExpanded && quickSeedButton}
      </form>
      {examplesExpanded ? (
        <div className="mt-4">{examplesGrid}</div>
      ) : (
        <div className="mt-1">
          <button
            type="button"
            aria-expanded={showExamples}
            className="-ml-3 inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
            onClick={() => setShowExamples((current) => !current)}
          >
            Show examples
            <ChevronDown className={`size-4 transition-transform ${showExamples ? 'rotate-180 duration-[var(--sg-duration-base)]' : ''}`} aria-hidden="true" />
          </button>
          <SmoothDisclosure open={showExamples}>
            <div className="mt-2">{examplesGrid}</div>
          </SmoothDisclosure>
        </div>
      )}
      <p className="muted mt-1 text-xs">
        Short names work great — add more detail whenever you want an exact match to how your family cooks.
      </p>
      {quickError && <p role="alert" className="error-banner mt-3">{quickError}</p>}
    </section>
  )

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="font-editorial">Meals</h1>
        {missingPhotoCount > 0 && legacyStockCount === 0 && (
          <button
            type="button"
            className="btn btn-secondary min-h-10 shrink-0"
            disabled={refreshPhotos.isPending}
            onClick={() => refreshPhotos.mutate()}
          >
            Refresh photos
          </button>
        )}
      </div>

      {hasLibraryMeals === false && (
        <>
          <EmptyStateCard
            icon={CookingPot}
            title="Build your family rotation"
            description="Adding ~10 go-to dinners teaches SupperGrid what your family loves, and AI fills in the details."
            primaryAction={
              <button
                type="button"
                className="btn btn-primary min-h-11"
                onClick={() => {
                  if (!quickInput.trim()) setQuickInput(INTAKE_EXAMPLES[0]!.example)
                  quickInputRef.current?.focus()
                }}
              >
                Start with an example
              </button>
            }
            secondaryAction={quickSeedButton}
          />
          <div className="mt-4">{quickAddSection(true)}</div>
        </>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-52">
          <input
            className="input min-h-10 w-full pr-10"
            aria-label="Search meals"
            placeholder="Search meals…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-1 top-1/2 inline-flex min-h-9 min-w-9 -translate-y-1/2 items-center justify-center rounded-full text-lg text-stone-500 hover:bg-stone-100 hover:text-stone-800 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
              onClick={() => setSearch('')}
            >
              ×
            </button>
          )}
        </div>
        <GlidingTabs activeKey={statusFilter} className="flex flex-wrap gap-2" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.value}
              data-active={statusFilter === tab.value}
              className={`inline-flex min-h-10 items-center rounded-full px-3 py-1.5 text-sm font-medium ${glidingTabClass(statusFilter === tab.value)}`}
              onClick={() => setStatusFilter(tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </GlidingTabs>
        {failedCount > 0 && (
          <button
            type="button"
            className="btn btn-primary min-h-11"
            disabled={retryAll.isPending}
            onClick={() => retryAll.mutate()}
          >
            Retry All Failed
          </button>
        )}
        <select
          className="input min-h-10 w-auto"
          aria-label="Filter by source"
          value={sourceFilter}
          onChange={(event) => setSourceFilter(event.target.value as '' | SourceType)}
        >
          {SOURCE_OPTIONS.map((option) => (
            <option key={option.value || 'all'} value={option.value}>{option.label}</option>
          ))}
        </select>
        {kidForksEnabled && (
          <button
            type="button"
            role="switch"
            aria-checked={kidForkOnly}
            className={`btn min-h-10 ${kidForkOnly ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setKidForkOnly((value) => !value)}
          >
            Kid Fork Only
          </button>
        )}
      </div>

      {hasLibraryMeals === true && quickAddSection(false)}

      {legacyStockCount > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="min-w-0 flex-1">
            {legacyStockCount} meal(s) still have older stock photos.
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={refreshPhotos.isPending}
            onClick={() => refreshPhotos.mutate()}
          >
            Replace with recipe photos
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={clearStockPhotos.isPending}
            onClick={() => clearStockPhotos.mutate()}
          >
            Clear stock photos
          </button>
        </div>
      )}

      {photoStatus && (
        <p role="status" className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span className="min-w-0 flex-1">{photoStatus}</span>
          <button type="button" aria-label="Dismiss photo status" className="shrink-0" onClick={() => setPhotoStatus(null)}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </p>
      )}
      {(refreshPhotos.error || clearStockPhotos.error) && (
        <p role="alert" className="error-banner mt-4">
          {(refreshPhotos.error ?? clearStockPhotos.error)?.message}
        </p>
      )}

      {mealsQuery.isLoading && <p className="muted mt-6">Loading meals…</p>}
      {mealsQuery.error && <p role="alert" className="error-banner mt-6">{mealsQuery.error.message}</p>}

      {hasLibraryMeals && meals.length === 0 && (
        <div className="mt-6">
          <EmptyStateCard
            icon={SearchX}
            title={filtersActive ? 'No meals match your filters' : 'No active meals right now'}
            description={
              filtersActive
                ? 'Clear the filters to get back to your active family dinners.'
                : 'Your saved meals are blocked or archived. Show them all to review what you have.'
            }
            primaryAction={
              <button type="button" className="btn btn-primary min-h-11" onClick={resetFilters}>
                {filtersActive ? 'Clear filters' : 'Show all meals'}
              </button>
            }
          />
        </div>
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {meals.map((meal) => (
          <MealCard
            key={meal.id}
            meal={meal}
            kidForksEnabled={kidForksEnabled}
            editing={editingMealId === meal.id}
            onEdit={() => setEditingMealId(meal.id)}
            onCloseEditor={() => setEditingMealId(null)}
          />
        ))}
      </div>

      {showBulk && <BulkSeedModal onClose={() => setShowBulk(false)} />}
    </div>
  )
}
