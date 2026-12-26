import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Clock, ExternalLink, Heart, ImagePlus, Pencil, RefreshCw, Trash2, Utensils, X } from 'lucide-react'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import { api, errorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { FeedbackBar } from '../components/FeedbackBar'
import { MealEditor, prepStyleLabel, roleLabel } from '../components/MealEditor'
import { MealEnrichmentFallbacks } from '../components/MealEnrichmentFallbacks'
import { MealPhoto } from '../components/MealPhoto'
import { SafetyBadge } from '../components/SafetyBadge'
import { mealTagValues, mealVisual, titleCase } from '../lib/mealVisuals'

import type { Schemas } from '../api/client'

type Meal = Schemas['MealDetailOut']

function uploadLabelKeyDown(event: KeyboardEvent<HTMLLabelElement>) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]')?.click()
  }
}

function timeLabel(meal: Meal) {
  if (meal.prep_minutes && meal.cook_minutes) return `Prep ${meal.prep_minutes}m · Cook ${meal.cook_minutes}m`
  const total = (meal.prep_minutes ?? 0) + (meal.cook_minutes ?? 0)
  return total > 0 ? `${total} min` : null
}

function statusPillClass(status: string) {
  if (status === 'active') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
  if (status === 'blocked') return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
  return 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
}

function statusPillLabel(status: string) {
  if (status === 'active') return 'Favorite'
  if (status === 'blocked') return 'Blocked'
  if (status === 'archived') return 'Archived'
  return null
}

function prepStyleClass(style: string) {
  if (style === 'store_bought') {
    return 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
  }
  if (style === 'semi_prepared') {
    return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
  }
  return 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
}

function formatQuantity(quantity: number | null) {
  if (quantity === null) return ''
  return Number.isInteger(quantity) ? String(quantity) : String(quantity)
}

function ingredientLine(ingredient: Meal['ingredients'][number], kidForksEnabled: boolean) {
  const parts: string[] = []
  const quantity = formatQuantity(ingredient.quantity)
  if (quantity) parts.push(quantity)
  if (ingredient.unit) parts.push(ingredient.unit)
  parts.push(ingredient.display_name)
  let line = parts.join(' ')
  const qualifiers: string[] = []
  if (ingredient.is_optional) qualifiers.push('optional')
  if (kidForksEnabled && ingredient.for_kid_variation) qualifiers.push('kid fork')
  if (qualifiers.length > 0) line += ` (${qualifiers.join(', ')})`
  return line
}

type CookProgress = {
  revision: string
  ingredients: string[]
  steps: string[]
}

function emptyCookProgress(revision: string): CookProgress {
  return { revision, ingredients: [], steps: [] }
}

function cookProgressKey(mealId: string) {
  return `suppergrid:cook-progress:${mealId}`
}

function readCookProgress(mealId: string, revision: string): CookProgress {
  try {
    const raw = window.localStorage.getItem(cookProgressKey(mealId))
    if (!raw) return emptyCookProgress(revision)
    const parsed = JSON.parse(raw) as Partial<CookProgress>
    if (parsed.revision !== revision) {
      if (typeof parsed.revision === 'string' && parsed.revision < revision) {
        window.localStorage.removeItem(cookProgressKey(mealId))
      }
      return emptyCookProgress(revision)
    }
    return {
      revision,
      ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients.filter((item): item is string => typeof item === 'string') : [],
      steps: Array.isArray(parsed.steps) ? parsed.steps.filter((item): item is string => typeof item === 'string') : [],
    }
  } catch {
    return emptyCookProgress(revision)
  }
}

function useCookProgress(meal: Meal | undefined) {
  const mealId = meal?.id ?? ''
  const revision = meal?.updated_at ?? ''
  const progressKey = `${mealId}:${revision}`
  const storedProgress = useMemo(
    () => (mealId ? readCookProgress(mealId, revision) : emptyCookProgress('')),
    [mealId, revision],
  )
  const [localProgress, setLocalProgress] = useState<{ key: string; value: CookProgress } | null>(null)
  const progress = localProgress?.key === progressKey ? localProgress.value : storedProgress

  const updateProgress = (updater: (current: CookProgress) => CookProgress) => {
    if (!mealId) return
    const next = updater(readCookProgress(mealId, revision))
    try {
      window.localStorage.setItem(cookProgressKey(mealId), JSON.stringify(next))
    } catch {
      // Cooking progress is a convenience, never a reason to block recipe reading.
    }
    setLocalProgress({ key: progressKey, value: next })
  }

  const toggleIngredient = (ingredientId: string) => {
    updateProgress((current) => ({
      ...current,
      ingredients: current.ingredients.includes(ingredientId)
        ? current.ingredients.filter((id) => id !== ingredientId)
        : [...current.ingredients, ingredientId],
    }))
  }
  const toggleStep = (stepId: string) => {
    updateProgress((current) => ({
      ...current,
      steps: current.steps.includes(stepId)
        ? current.steps.filter((id) => id !== stepId)
        : [...current.steps, stepId],
    }))
  }
  const reset = () => updateProgress((current) => emptyCookProgress(current.revision))

  return { progress, toggleIngredient, toggleStep, reset }
}

function IngredientsList({
  meal,
  kidForksEnabled,
  checkedIngredients,
  checkedStepCount,
  totalStepCount,
  onToggleIngredient,
  onReset,
}: {
  meal: Meal
  kidForksEnabled: boolean
  checkedIngredients: string[]
  checkedStepCount: number
  totalStepCount: number
  onToggleIngredient: (ingredientId: string) => void
  onReset: () => void
}) {
  const checkedCount = checkedIngredients.length + checkedStepCount
  return (
    <section id="recipe-ingredients" className="card scroll-mt-20 p-4" aria-label="Ingredients">
      {checkedCount > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <span className="tabular-meta">
            {checkedIngredients.length}/{meal.ingredients.length} ingredients · {checkedStepCount}/{totalStepCount} steps
          </span>
          <button
            type="button"
            className="min-h-9 rounded-full px-2.5 text-emerald-800 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
            onClick={onReset}
          >
            Reset checklist
          </button>
        </div>
      )}
      <div className="mb-3 flex items-center gap-2">
        <h2 className="font-semibold">Ingredients</h2>
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
          {meal.ingredients.length} items
        </span>
      </div>
      {meal.ingredients.length === 0 ? (
        <p className="muted text-sm">No ingredients listed yet — click Edit Meal or Re-run AI Enrich.</p>
      ) : (
        <ul className="space-y-1 text-sm text-stone-800 dark:text-stone-200">
          {meal.ingredients.map((ingredient) => {
            const line = ingredientLine(ingredient, kidForksEnabled)
            const done = checkedIngredients.includes(ingredient.id)
            return (
              <li key={ingredient.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  className="flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-stone-50 focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus-visible:outline-none dark:hover:bg-stone-800/60"
                  onClick={() => onToggleIngredient(ingredient.id)}
                >
                  <span className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border ${done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-stone-300 text-transparent dark:border-stone-700'}`}>
                    <Check className="size-3.5" aria-hidden="true" />
                  </span>
                  <span className={`min-w-0 [overflow-wrap:anywhere] ${done ? 'text-stone-500 line-through dark:text-stone-500' : ''}`}>{line}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function AssemblySteps({
  meal,
  kidForksEnabled,
  checkedSteps,
  onToggleStep,
  onWriteRecipe,
  writeRecipePending,
}: {
  meal: Meal
  kidForksEnabled: boolean
  checkedSteps: string[]
  onToggleStep: (stepId: string) => void
  onWriteRecipe: () => void
  writeRecipePending: boolean
}) {
  const components = [...meal.components].sort((a, b) => a.sort_order - b.sort_order)
  const isInternalBrief = Boolean(meal.raw_input && /^AI-planned meal brief:/i.test(meal.raw_input.trim()))
  return (
    <section id="recipe-steps" className="card scroll-mt-20 p-4" aria-label="Assembly and steps">
      <h2 className="mb-3 font-semibold">Assembly & Steps</h2>
      {components.length > 0 ? (
        <ol className="space-y-3">
          {components.map((component, index) => {
            const done = checkedSteps.includes(component.id)
            return (
              <li key={component.id} className="rounded-xl border border-stone-200 p-2 dark:border-stone-800">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  className="min-h-11 w-full rounded-lg px-1 py-1 text-left hover:bg-stone-50 focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus-visible:outline-none dark:hover:bg-stone-800/60"
                  onClick={() => onToggleStep(component.id)}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full border ${done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-stone-300 text-transparent dark:border-stone-700'}`}>
                      <Check className="size-3.5" aria-hidden="true" />
                    </span>
                    <span className="inline-flex size-6 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white dark:bg-emerald-500 dark:text-stone-950">
                      {index + 1}
                    </span>
                    <span className={`min-w-0 font-semibold [overflow-wrap:anywhere] ${done ? 'text-stone-500 line-through dark:text-stone-500' : ''}`}>{component.name}</span>
                    {(kidForksEnabled || component.role !== 'kid_fork') && (
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                        {roleLabel(component.role)}
                      </span>
                    )}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${prepStyleClass(component.prep_style)}`}>
                      {prepStyleLabel(component.prep_style)}
                    </span>
                  </span>
                  {component.instructions && (
                    <span className={`mt-2 block min-w-0 whitespace-pre-line pl-7 text-sm text-stone-700 [overflow-wrap:anywhere] dark:text-stone-300 ${done ? 'text-stone-500 line-through dark:text-stone-500' : ''}`}>
                      {component.instructions}
                    </span>
                  )}
                </button>
                {component.recipe_url && (
                  <a
                    href={component.recipe_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 px-1 text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    View component recipe ↗
                  </a>
                )}
              </li>
            )
          })}
        </ol>
      ) : isInternalBrief || !meal.raw_input ? (
        meal.enrichment_status === 'pending' ? (
          <p className="muted text-sm">Writing cooking steps…</p>
        ) : (
          <div>
            <p className="text-sm text-stone-700 dark:text-stone-300">
              Cooking steps haven't been written for this meal yet.
            </p>
            <button
              type="button"
              className="btn btn-secondary mt-3"
              disabled={writeRecipePending}
              onClick={onWriteRecipe}
            >
              Write full recipe
            </button>
          </div>
        )
      ) : (
        <div>
          <h3 className="text-sm font-semibold">Kitchen Notes</h3>
          <p className="mt-2 whitespace-pre-line rounded-xl bg-stone-100 px-3 py-2 text-sm text-stone-700 dark:bg-stone-800 dark:text-stone-300">
            {meal.raw_input}
          </p>
        </div>
      )}
    </section>
  )
}

export function MealDetailPage() {
  const { mealId = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const backState = location.state as { backTo?: string; backLabel?: string } | null
  const backTo = backState?.backTo ?? '/meals'
  const backLabel = backState?.backLabel ?? 'Back to Meals'
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const kidForksEnabled = session?.household.enable_kid_forks ?? true
  const [isEditing, setIsEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [ratingOverride, setRatingOverride] = useState<number | null>(null)
  const [failedPhotoKey, setFailedPhotoKey] = useState<string | null>(null)

  const mealQuery = useQuery({
    queryKey: ['meal', mealId],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error, 'Meal not found'))
      return data
    },
    refetchInterval: (query) => query.state.data?.enrichment_status === 'pending' ? 2000 : false,
  })
  const feedbackQuery = useQuery({
    queryKey: ['meal-feedback', mealId],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals/{meal_id}/feedback', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meal', mealId] })
    await queryClient.invalidateQueries({ queryKey: ['meals'] })
    await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
  }

  const enrich = useMutation({
    mutationFn: async (titleOnly: boolean) => {
      const { error } = await api.POST('/api/v1/meals/{meal_id}/enrich', {
        params: { path: { meal_id: mealId } },
        body: titleOnly ? { title_only: true } : undefined,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })

  const findReferences = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/meals/{meal_id}/find-references', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidate,
  })

  const saveFavorite = useMutation({
    mutationFn: async () => {
      const { error } = await api.PATCH('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
        body: { status: 'active' },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['meals'] })
      navigate('/meals')
    },
  })

  const refreshImage = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/meals/{meal_id}/refresh-image', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error, 'No photo is available for this meal yet.'))
    },
    onSuccess: invalidate,
  })

  const uploadImage = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      const baseUrl = (
        import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')
      ).replace(/\/+$/, '')
      const response = await fetch(`${baseUrl}/api/v1/meals/${mealId}/upload-image`, {
        method: 'POST',
        body: form,
        credentials: 'include',
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { detail?: string } | null
        throw new Error(body?.detail ?? 'Photo upload failed. Try a JPEG, PNG, or WebP under 3 MB.')
      }
    },
    onSuccess: invalidate,
  })

  const removeImage = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE('/api/v1/meals/{meal_id}/image', {
        params: { path: { meal_id: mealId } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })

  const meal = mealQuery.data
  const cookProgress = useCookProgress(meal)
  if (mealQuery.isLoading) {
    return <p className="muted">Loading meal…</p>
  }
  if (!meal) {
    return (
      <div>
        <Link to={backTo} className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          <ArrowLeft className="size-4" aria-hidden="true" /> {backLabel}
        </Link>
        <p role="alert" className="error-banner">Meal not found or could not be loaded.</p>
      </div>
    )
  }

  const visual = mealVisual(meal.tags)
  const totalTime = timeLabel(meal)
  const tags = mealTagValues(meal.tags)
  const photoKey = meal.image_url ? `${meal.id}:${meal.image_url}` : null
  const photoFailed = Boolean(photoKey && failedPhotoKey === photoKey)
  const totalStepCount = meal.components.length
  const scrollToRecipe = () => {
    const element = document.getElementById('recipe-ingredients')
    if (element && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  return (
    <div>
      <Link to={backTo} className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <ArrowLeft className="size-4" aria-hidden="true" /> {backLabel}
      </Link>

      <section className="card-raised" aria-label="Recipe overview">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            {!meal.image_url && (
              <span className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full ${visual.badgeClass}`}>
                <visual.Icon className="size-5" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              <h1 className="min-w-0 font-editorial">{isEditing ? `Editing: ${meal.title}` : meal.title}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {totalTime && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium tabular-meta text-stone-700 dark:bg-stone-700/60 dark:text-stone-300">
                    <Clock className="size-3" aria-hidden="true" />
                    {totalTime}
                  </span>
                )}
                {typeof meal.tags.effort_level === 'string' && (
                  <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 dark:bg-stone-700/60 dark:text-stone-300">
                    {titleCase(meal.tags.effort_level)}
                  </span>
                )}
                {statusPillLabel(meal.status) && (
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusPillClass(meal.status)}`}>{statusPillLabel(meal.status)}</span>
                )}
                <SafetyBadge safety={meal.safety} />
              </div>
              {!isEditing && (
                <button
                  type="button"
                  className="btn btn-secondary mt-3 min-h-10 px-3 text-sm"
                  onClick={scrollToRecipe}
                >
                  Jump to Ingredients & Steps
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isEditing ? (
              <button type="button" className="btn btn-secondary" onClick={() => setIsEditing(false)}>Cancel</button>
            ) : (
              <>
                {meal.status === 'candidate' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={saveFavorite.isPending}
                    onClick={() => saveFavorite.mutate()}
                  >
                    <Heart className="size-4" aria-hidden="true" />
                    {saveFavorite.isPending ? 'Saving…' : 'Save to Favorites'}
                  </button>
                )}
                <button type="button" className="btn btn-secondary" onClick={() => { setNotice(null); setConfirmDelete(false); setIsEditing(true) }}>
                  <Pencil className="size-4" aria-hidden="true" />
                  Edit Meal
                </button>
                {confirmDelete ? (
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-medium text-red-700 dark:text-red-300">Delete?</span>
                    <button type="button" className="btn bg-red-600 text-white hover:bg-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
                      Confirm
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(true)}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    Delete
                  </button>
                )}
              </>
            )}
            {(meal.raw_input || meal.source_url) && (
              <button type="button" className="btn btn-secondary" disabled={enrich.isPending} onClick={() => enrich.mutate(false)}>
                Re-run AI Enrich
              </button>
            )}
          </div>
        </div>
        {!isEditing && (
          <div className="my-4">
            {meal.image_url && !photoFailed ? (
              <div className="relative">
                <MealPhoto
                  imageUrl={meal.image_url}
                  alt={meal.title}
                  className="h-full w-full object-cover"
                  wrapperClassName="relative h-48 w-full overflow-hidden rounded-2xl sm:h-56"
                  imageSource={meal.image_source}
                  attributionUrl={meal.image_attribution_url}
                  attributionLabel={meal.image_attribution_label}
                  onImageError={() => setFailedPhotoKey(photoKey)}
                />
                <div className="absolute right-2 top-2 flex flex-wrap items-center justify-end gap-1.5">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm hover:bg-black/70 disabled:opacity-60"
                    onClick={() => refreshImage.mutate()}
                    disabled={refreshImage.isPending}
                  >
                    <RefreshCw className="size-3" aria-hidden="true" />
                    {refreshImage.isPending ? 'Trying…' : 'Try another photo'}
                  </button>
                  <label tabIndex={0} onKeyDown={uploadLabelKeyDown} className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm hover:bg-black/70">
                    <ImagePlus className="size-3" aria-hidden="true" />
                    Upload photo
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      aria-label="Upload photo"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        if (file) uploadImage.mutate(file)
                        event.target.value = ''
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Remove photo"
                    className="inline-flex items-center rounded-full bg-black/50 p-1.5 text-white backdrop-blur-sm hover:bg-black/70 disabled:opacity-60"
                    onClick={() => removeImage.mutate()}
                    disabled={removeImage.isPending}
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <div data-testid="meal-photo-fallback" className="flex min-h-48 flex-col rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-4 sm:min-h-56 dark:border-stone-700 dark:bg-stone-950/40">
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center text-center">
                  <Utensils className="size-8 text-stone-400 dark:text-stone-500" aria-hidden="true" />
                  <p className="muted mt-2 text-sm">
                    {photoFailed ? 'Photo unavailable' : 'No photo yet'}
                  </p>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary min-h-10 px-3 text-xs"
                    onClick={() => {
                      setFailedPhotoKey(null)
                      refreshImage.mutate()
                    }}
                    disabled={refreshImage.isPending}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    {refreshImage.isPending
                      ? photoFailed
                        ? 'Trying…'
                        : 'Finding photo…'
                      : photoFailed
                        ? 'Try another photo'
                        : 'Find a photo'}
                  </button>
                  <label tabIndex={0} onKeyDown={uploadLabelKeyDown} className="btn btn-secondary min-h-10 cursor-pointer px-3 text-xs">
                    <ImagePlus className="size-3.5" aria-hidden="true" />
                    Upload photo
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      aria-label="Upload photo"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        if (file) uploadImage.mutate(file)
                        event.target.value = ''
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Remove photo"
                    className="btn btn-secondary min-h-10 px-3 text-xs"
                    onClick={() => removeImage.mutate()}
                    disabled={!meal.image_url || removeImage.isPending}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </div>
            )}
            {refreshImage.error && <p role="alert" className="error-banner mt-2">{refreshImage.error.message}</p>}
            {uploadImage.error && <p role="alert" className="error-banner mt-2">{uploadImage.error.message}</p>}
            {removeImage.error && <p role="alert" className="error-banner mt-2">{removeImage.error.message}</p>}
          </div>
        )}
        {remove.error && <p role="alert" className="error-banner mt-3">{remove.error.message}</p>}
        {saveFavorite.error && <p role="alert" className="error-banner mt-3">{saveFavorite.error.message}</p>}

        {meal.safety.status !== 'safe' && (
          <section
            className={`mt-4 rounded-xl border p-3 ${
              meal.safety.status === 'blocked_allergen'
                ? 'border-red-200 bg-red-50/70 dark:border-red-900/70 dark:bg-red-950/20'
                : 'border-amber-200 bg-amber-50/70 dark:border-amber-900/70 dark:bg-amber-950/20'
            }`}
            aria-label="Allergen safety"
          >
            <h2 className="mb-2 text-sm font-semibold">Allergen safety</h2>
            <ul className="space-y-1 text-sm">
              {meal.safety.hits.map((hit, index) => (
                <li key={`${hit.ingredient}-${hit.allergen}-${index}`}>
                  <span className="font-medium">{hit.ingredient}</span> — {hit.reason}
                </li>
              ))}
            </ul>
          </section>
        )}
        {meal.safety.detected_top9.length > 0 && (
          <p className="muted mt-3 text-xs">
            Contains: {meal.safety.detected_top9.map((item) => titleCase(item)).join(', ')}
          </p>
        )}

        {meal.enrichment_notice && (
          <p
            role="status"
            className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            {meal.enrichment_notice}
          </p>
        )}
        {meal.source_url && (
          <a href={meal.source_url} target="_blank" rel="noopener noreferrer" className="btn btn-primary mt-4">
            <ExternalLink className="size-4" aria-hidden="true" />
            Open Original Recipe
          </a>
        )}
        {tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span key={tag} className="rounded-full border border-stone-200 px-2 py-0.5 text-xs text-stone-600 dark:border-stone-700 dark:text-stone-400">
                {titleCase(tag)}
              </span>
            ))}
          </div>
        )}
      </section>

      {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">{notice}</p>}
      {enrich.error && <p role="alert" className="error-banner mt-4">{enrich.error.message}</p>}

      {meal.enrichment_status === 'pending' && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200">
          Writing recipe…
          {meal.ingredients.length === 0 && meal.components.length === 0 && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="skeleton-shimmer h-8" />
              <div className="skeleton-shimmer h-8" />
            </div>
          )}
        </div>
      )}

      {meal.enrichment_status === 'failed' && (
        <section className="card mt-4 border-red-200 dark:border-red-900/70" aria-label="Enrichment failure">
          <h2 className="font-semibold text-red-800 dark:text-red-300">Could not finish this recipe</h2>
          {meal.enrichment_error && (
            <p role="alert" className="error-banner mt-3">
              {meal.enrichment_error.slice(0, 240)}
            </p>
          )}
          <MealEnrichmentFallbacks mealId={mealId} includeRetryUrl />
        </section>
      )}

      {!isEditing && (
        <>
          {((kidForksEnabled && meal.kid_variation_notes) || meal.pre_prep_notes) && (
            <div className={`mt-4 grid gap-3 ${kidForksEnabled && meal.kid_variation_notes && meal.pre_prep_notes ? 'sm:grid-cols-2' : ''}`}>
              {kidForksEnabled && meal.kid_variation_notes && (
                <section className="callout-kid" aria-label="Kid Fork">
                  <h2 className="font-semibold">Kid Fork</h2>
                  <p className="mt-1 whitespace-pre-line">{meal.kid_variation_notes}</p>
                </section>
              )}
              {meal.pre_prep_notes && (
                <section className="callout-prep" aria-label="Pre-Prep Ahead">
                  <h2 className="font-semibold">Pre-Prep Ahead</h2>
                  <p className="mt-1 whitespace-pre-line">{meal.pre_prep_notes}</p>
                </section>
              )}
            </div>
          )}

          <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <IngredientsList
              meal={meal}
              kidForksEnabled={kidForksEnabled}
              checkedIngredients={cookProgress.progress.ingredients}
              checkedStepCount={cookProgress.progress.steps.length}
              totalStepCount={totalStepCount}
              onToggleIngredient={cookProgress.toggleIngredient}
              onReset={cookProgress.reset}
            />
            <AssemblySteps
              meal={meal}
              kidForksEnabled={kidForksEnabled}
              checkedSteps={cookProgress.progress.steps}
              onToggleStep={cookProgress.toggleStep}
              onWriteRecipe={() => enrich.mutate(!meal.raw_input && !meal.source_url)}
              writeRecipePending={enrich.isPending}
            />
          </div>

          <section className="card mt-4" aria-label="Similar Recipes & Citations">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">Similar Recipes & Citations</h2>
                <p className="muted mt-1 text-sm">Compare trusted online versions of this dinner.</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary px-2.5 py-1.5"
                disabled={findReferences.isPending}
                onClick={() => findReferences.mutate()}
              >
                <ExternalLink className="size-4" aria-hidden="true" />
                {findReferences.isPending
                  ? 'Searching…'
                  : (meal.reference_recipes ?? []).length > 0
                    ? 'Refresh'
                    : 'Find similar recipes'}
              </button>
            </div>
            {findReferences.error && (
              <p role="alert" className="error-banner mt-3">{findReferences.error.message}</p>
            )}
            {(meal.reference_recipes ?? []).length > 0 ? (
              <ul className="mt-3 space-y-2">
                {(meal.reference_recipes ?? []).map((reference) => (
                  <li key={reference.url} className="rounded-xl border border-stone-200 px-3 py-2 dark:border-stone-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={reference.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {reference.title}
                      </a>
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                        {reference.domain}
                      </span>
                    </div>
                    {reference.snippet && <p className="muted mt-1 line-clamp-1 text-sm">{reference.snippet}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted mt-3 text-sm">No citations saved yet — find similar recipes in one click.</p>
            )}
          </section>

          <section className="card mt-4" aria-label="Family feedback">
            <h2 className="mb-2 font-semibold">Family Feedback</h2>
            {(ratingOverride ?? meal.avg_rating) != null && (
              <p className="muted mb-2 text-sm">Average rating: {(ratingOverride ?? meal.avg_rating)!.toFixed(1)} / 5</p>
            )}
            <FeedbackBar
              mealId={mealId}
              onSaved={(result) => {
                setRatingOverride(result.meal_avg_rating)
                void feedbackQuery.refetch()
              }}
            />
            <ul className="mt-3 space-y-2">
              {(feedbackQuery.data ?? []).map((entry) => (
                <li key={entry.id} className="rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm dark:border-stone-800 dark:bg-stone-950/30">
                  <span className="font-medium capitalize">{entry.rating.replace(/_/g, ' ')}</span>
                  {entry.user_display_name && <span className="muted"> by {entry.user_display_name}</span>}
                  <span className="muted"> — {new Date(entry.created_at).toLocaleDateString()}</span>
                  {entry.notes && <p className="muted mt-0.5">{entry.notes}</p>}
                  {(entry.person_reactions ?? []).length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                      {(entry.person_reactions ?? []).map((reaction) => (
                        <span key={`${entry.id}-${reaction.person_id}`} className="rounded-full bg-stone-200 px-2 py-0.5 text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                          {reaction.person_name ?? 'Household member'}: {reaction.reaction}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              ))}
              {feedbackQuery.data?.length === 0 && <li className="muted text-sm">No feedback yet.</li>}
            </ul>
          </section>
        </>
      )}

      {isEditing && (
        <MealEditor
          meal={meal}
          kidForksEnabled={kidForksEnabled}
          onSaved={async () => {
            setNotice('Saved changes.')
            setIsEditing(false)
            await invalidate()
          }}
          onCancel={() => setIsEditing(false)}
          onDeleted={async () => {
            await queryClient.invalidateQueries({ queryKey: ['meals'] })
            navigate('/meals')
          }}
        />
      )}
    </div>
  )
}
