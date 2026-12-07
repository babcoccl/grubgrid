import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { FeedbackBar } from '../components/FeedbackBar'
import { MealEnrichmentFallbacks } from '../components/MealEnrichmentFallbacks'

type Meal = Schemas['MealDetailOut']
type ComponentRole = NonNullable<Schemas['MealComponentIn']['role']>
type PrepStyle = NonNullable<Schemas['MealComponentIn']['prep_style']>
type Category = NonNullable<Schemas['MealIngredientIn']['category']>
type SourceType = NonNullable<Schemas['MealUpdateRequest']['source_type']>
type MealStatus = NonNullable<Schemas['MealUpdateRequest']['status']>

type EditableComponent = {
  role: ComponentRole
  name: string
  prep_style: PrepStyle
  instructions: string
  recipe_url: string
}

type EditableIngredient = {
  display_name: string
  quantity: string
  unit: string
  category: Category
  default_store_id: string
  is_optional: boolean
  for_kid_variation: boolean
}

type MealForm = {
  title: string
  source_type: SourceType
  source_url: string
  raw_input: string
  prep_minutes: string
  cook_minutes: string
  pre_prep_notes: string
  kid_variation_notes: string
  status: MealStatus
  proteins: string
  cuisines: string
  cooking_methods: string
  effort_level: '' | 'quick' | 'medium' | 'project'
  components: EditableComponent[]
  ingredients: EditableIngredient[]
}

const CATEGORIES: Category[] = ['produce', 'meat', 'dairy', 'pantry', 'frozen', 'bakery', 'household', 'other']
const ROLES: ComponentRole[] = ['main', 'side', 'kid_fork', 'sauce_topping']
const PREP_STYLES: PrepStyle[] = ['from_scratch', 'semi_prepared', 'store_bought']

const label = (value: string) => value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
const csv = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').join(', ') : '')
const tagsFromCsv = (value: string) => value.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)

function parseQuantity(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  let numeric: number | undefined
  const mixed = trimmed.match(/^(\d+(?:\.\d+)?)\s+(\d+)\/(\d+)$/)
  if (mixed) {
    const denominator = Number(mixed[3])
    if (denominator !== 0) numeric = Number(mixed[1]) + Number(mixed[2]) / denominator
  }
  const fraction = trimmed.match(/^([+-]?\d+(?:\.\d+)?)\/(\d+)$/)
  if (fraction) {
    const denominator = Number(fraction[2])
    if (denominator !== 0) numeric = Number(fraction[1]) / denominator
  }
  numeric ??= Number(trimmed)
  if (!Number.isFinite(numeric)) throw new Error(`Quantity must be a number or fraction: ${trimmed}`)
  const cents = numeric * 100
  if (Math.abs(cents - Math.round(cents)) > 1e-9) {
    throw new Error('Quantity must have at most two decimal places')
  }
  return Math.round(cents) / 100
}

function blankComponent(): EditableComponent {
  return { role: 'main', name: '', prep_style: 'from_scratch', instructions: '', recipe_url: '' }
}

function blankIngredient(): EditableIngredient {
  return {
    display_name: '',
    quantity: '',
    unit: '',
    category: 'other',
    default_store_id: '',
    is_optional: false,
    for_kid_variation: false,
  }
}

function formFromMeal(meal: Meal): MealForm {
  return {
    title: meal.title,
    source_type: meal.source_type as SourceType,
    source_url: meal.source_url ?? '',
    raw_input: meal.raw_input ?? '',
    prep_minutes: meal.prep_minutes?.toString() ?? '',
    cook_minutes: meal.cook_minutes?.toString() ?? '',
    pre_prep_notes: meal.pre_prep_notes ?? '',
    kid_variation_notes: meal.kid_variation_notes ?? '',
    status: meal.status as MealStatus,
    proteins: csv(meal.tags.proteins),
    cuisines: csv(meal.tags.cuisines),
    cooking_methods: csv(meal.tags.cooking_methods),
    effort_level: (typeof meal.tags.effort_level === 'string' ? meal.tags.effort_level : '') as MealForm['effort_level'],
    components: meal.components.map((component) => ({
      role: component.role as ComponentRole,
      name: component.name,
      prep_style: component.prep_style as PrepStyle,
      instructions: component.instructions ?? '',
      recipe_url: component.recipe_url ?? '',
    })),
    ingredients: meal.ingredients.map((ingredient) => ({
      display_name: ingredient.display_name,
      quantity: ingredient.quantity?.toString() ?? '',
      unit: ingredient.unit ?? '',
      category: ingredient.category as Category,
      default_store_id: ingredient.default_store_id ?? '',
      is_optional: ingredient.is_optional,
      for_kid_variation: ingredient.for_kid_variation,
    })),
  }
}

export function MealDetailPage() {
  const { mealId = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<MealForm | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [ratingOverride, setRatingOverride] = useState<number | null>(null)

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
  const storesQuery = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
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

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- server data seeds the editable draft.
    if (mealQuery.data) setForm(formFromMeal(mealQuery.data))
  }, [mealQuery.data])

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meal', mealId] })
    await queryClient.invalidateQueries({ queryKey: ['meals'] })
  }

  const save = useMutation({
    mutationFn: async () => {
      if (!form) return
      const body: Schemas['MealUpdateRequest'] = {
        title: form.title,
        source_type: form.source_type,
        source_url: form.source_url || null,
        raw_input: form.raw_input || null,
        prep_minutes: form.prep_minutes ? Number(form.prep_minutes) : null,
        cook_minutes: form.cook_minutes ? Number(form.cook_minutes) : null,
        pre_prep_notes: form.pre_prep_notes || null,
        kid_variation_notes: form.kid_variation_notes || null,
        status: form.status,
        tags: {
          proteins: tagsFromCsv(form.proteins),
          cuisines: tagsFromCsv(form.cuisines),
          cooking_methods: tagsFromCsv(form.cooking_methods),
          effort_level: form.effort_level || null,
        },
        components: form.components.filter((component) => component.name.trim()).map((component) => ({
          role: component.role,
          name: component.name.trim(),
          prep_style: component.prep_style,
          instructions: component.instructions || null,
          recipe_url: component.recipe_url || null,
        })),
        ingredients: form.ingredients.filter((ingredient) => ingredient.display_name.trim()).map((ingredient) => ({
          display_name: ingredient.display_name.trim(),
          quantity: parseQuantity(ingredient.quantity),
          unit: ingredient.unit || null,
          category: ingredient.category,
          default_store_id: ingredient.default_store_id || null,
          is_optional: ingredient.is_optional,
          for_kid_variation: ingredient.for_kid_variation,
        })),
      }
      const { error } = await api.PATCH('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
        body,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setFeedback('Saved changes.')
      await invalidate()
    },
    onError: (error) => setFeedback(error.message),
  })

  const enrich = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/meals/{meal_id}/enrich', {
        params: { path: { meal_id: mealId } },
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

  const meal = mealQuery.data
  if (mealQuery.isLoading || (meal && !form)) {
    return <p className="muted">Loading meal…</p>
  }
  if (!meal || !form) {
    return (
      <div>
        <Link to="/meals" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to Meals
        </Link>
        <p role="alert" className="error-banner">Meal not found or could not be loaded.</p>
      </div>
    )
  }

  const updateComponent = (index: number, patch: Partial<EditableComponent>) => {
    setForm({ ...form, components: form.components.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  }
  const updateIngredient = (index: number, patch: Partial<EditableIngredient>) => {
    setForm({ ...form, ingredients: form.ingredients.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  }

  return (
    <div>
      <Link to="/meals" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to Meals
      </Link>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold">{meal.title}</h1>
        <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium dark:bg-zinc-800">{label(meal.status)}</span>
        {meal.enrichment_status === 'pending' && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">Enriching with AI…</span>}
        {meal.enrichment_status === 'failed' && <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">AI enrich failed</span>}
        {(meal.raw_input || meal.source_url) && (
          <button type="button" className="btn btn-secondary" disabled={enrich.isPending} onClick={() => enrich.mutate()}>
            Re-run AI Enrich
          </button>
        )}
        {confirmDelete ? (
          <>
            <button type="button" className="btn bg-red-600 text-white hover:bg-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Confirm Delete
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-4" aria-hidden="true" /> Delete
          </button>
        )}
      </div>

      {meal.enrichment_status === 'failed' && (
        <section className="card mb-4" aria-label="Enrichment failure">
          {meal.enrichment_error && (
            <p role="alert" className="error-banner mb-3">
              {meal.enrichment_error.slice(0, 240)}
            </p>
          )}
          <MealEnrichmentFallbacks mealId={mealId} />
        </section>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault()
          setFeedback(null)
          save.mutate()
        }}
      >
        <section className="card" aria-label="Overview and family notes">
          <h2 className="mb-4 font-semibold">Overview & Family Notes</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="label sm:col-span-2">Title
              <input className="input mt-1" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <label className="label">Source Type
              <select className="input mt-1" value={form.source_type} onChange={(e) => setForm({ ...form, source_type: e.target.value as SourceType })}>
                {['text_casual', 'recipe_url', 'ai_discovered', 'meal_helper'].map((value) => <option key={value} value={value}>{label(value)}</option>)}
              </select>
            </label>
            <label className="label">Status
              <select className="input mt-1" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as MealStatus })}>
                {['active', 'candidate', 'archived', 'blocked'].map((value) => <option key={value} value={value}>{label(value)}</option>)}
              </select>
            </label>
            <label className="label sm:col-span-2">Source URL
              <input className="input mt-1" value={form.source_url} onChange={(e) => setForm({ ...form, source_url: e.target.value })} />
            </label>
            {meal.source_url && <a href={meal.source_url} target="_blank" rel="noreferrer" className="text-sm font-medium text-emerald-700 dark:text-emerald-400 sm:col-span-2">Open source recipe</a>}
            <label className="label sm:col-span-2">Raw Input Notes
              <textarea className="input mt-1" rows={3} value={form.raw_input} onChange={(e) => setForm({ ...form, raw_input: e.target.value })} />
            </label>
            <label className="label">Prep Minutes
              <input className="input mt-1" inputMode="numeric" value={form.prep_minutes} onChange={(e) => setForm({ ...form, prep_minutes: e.target.value })} />
            </label>
            <label className="label">Cook Minutes
              <input className="input mt-1" inputMode="numeric" value={form.cook_minutes} onChange={(e) => setForm({ ...form, cook_minutes: e.target.value })} />
            </label>
            <label className="label sm:col-span-2">Pre-Prep Notes
              <textarea className="input mt-1" rows={2} value={form.pre_prep_notes} onChange={(e) => setForm({ ...form, pre_prep_notes: e.target.value })} />
            </label>
            <label className="label sm:col-span-2">Kid Variation Notes
              <textarea className="input mt-1" rows={2} aria-label="Kid Variation Notes" value={form.kid_variation_notes} onChange={(e) => setForm({ ...form, kid_variation_notes: e.target.value })} />
            </label>
            <label className="label">Proteins (comma-separated)
              <input className="input mt-1" value={form.proteins} onChange={(e) => setForm({ ...form, proteins: e.target.value })} />
            </label>
            <label className="label">Cuisines
              <input className="input mt-1" value={form.cuisines} onChange={(e) => setForm({ ...form, cuisines: e.target.value })} />
            </label>
            <label className="label">Cooking Methods
              <input className="input mt-1" value={form.cooking_methods} onChange={(e) => setForm({ ...form, cooking_methods: e.target.value })} />
            </label>
            <label className="label">Effort Level
              <select className="input mt-1" value={form.effort_level} onChange={(e) => setForm({ ...form, effort_level: e.target.value as MealForm['effort_level'] })}>
                <option value="">None</option><option value="quick">Quick</option><option value="medium">Medium</option><option value="project">Project</option>
              </select>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[...tagsFromCsv(form.proteins), ...tagsFromCsv(form.cuisines), ...tagsFromCsv(form.cooking_methods), ...(form.effort_level ? [form.effort_level] : [])].map((tag) => (
              <span key={tag} className="rounded-full border border-zinc-200 px-2 py-0.5 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">{tag}</span>
            ))}
          </div>
        </section>

        <section className="card mt-4" aria-label="Meal components">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Meal Components</h2>
            <button type="button" className="btn btn-secondary" onClick={() => setForm({ ...form, components: [...form.components, blankComponent()] })}>
              <Plus className="size-4" aria-hidden="true" /> Add component
            </button>
          </div>
          <div className="space-y-3">
            {form.components.map((component, index) => (
              <div key={index} className="grid gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800 md:grid-cols-[1fr_10rem_11rem_auto]">
                <input className="input" aria-label={`Component ${index + 1} name`} placeholder="Component name" value={component.name} onChange={(e) => updateComponent(index, { name: e.target.value })} />
                <select className="input" aria-label={`Component ${index + 1} role`} value={component.role} onChange={(e) => updateComponent(index, { role: e.target.value as ComponentRole })}>
                  {ROLES.map((role) => <option key={role} value={role}>{label(role)}</option>)}
                </select>
                <select className="input" aria-label={`Component ${index + 1} prep style`} value={component.prep_style} onChange={(e) => updateComponent(index, { prep_style: e.target.value as PrepStyle })}>
                  {PREP_STYLES.map((style) => <option key={style} value={style}>{label(style)}</option>)}
                </select>
                <button type="button" className="btn btn-secondary" aria-label={`Remove component ${index + 1}`} onClick={() => setForm({ ...form, components: form.components.filter((_, i) => i !== index) })}>Remove</button>
                <textarea className="input md:col-span-4" rows={2} aria-label={`Component ${index + 1} instructions`} placeholder="Instructions" value={component.instructions} onChange={(e) => updateComponent(index, { instructions: e.target.value })} />
              </div>
            ))}
          </div>
        </section>

        <section className="card mt-4" aria-label="Ingredients">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Ingredients</h2>
            <button type="button" className="btn btn-secondary" onClick={() => setForm({ ...form, ingredients: [...form.ingredients, blankIngredient()] })}>
              <Plus className="size-4" aria-hidden="true" /> Add ingredient
            </button>
          </div>
          <div className="space-y-3">
            {form.ingredients.map((ingredient, index) => (
              <div key={index} className="grid gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800 md:grid-cols-6">
                <input className="input md:col-span-2" aria-label={`Ingredient ${index + 1} name`} placeholder="Ingredient" value={ingredient.display_name} onChange={(e) => updateIngredient(index, { display_name: e.target.value })} />
                <input className="input" aria-label={`Ingredient ${index + 1} quantity`} placeholder="Qty" inputMode="decimal" value={ingredient.quantity} onChange={(e) => updateIngredient(index, { quantity: e.target.value })} />
                <input className="input" aria-label={`Ingredient ${index + 1} unit`} placeholder="Unit" value={ingredient.unit} onChange={(e) => updateIngredient(index, { unit: e.target.value })} />
                <select className="input" aria-label={`Ingredient ${index + 1} category`} value={ingredient.category} onChange={(e) => updateIngredient(index, { category: e.target.value as Category })}>
                  {CATEGORIES.map((category) => <option key={category} value={category}>{label(category)}</option>)}
                </select>
                <select className="input" aria-label={`Ingredient ${index + 1} store`} value={ingredient.default_store_id} onChange={(e) => updateIngredient(index, { default_store_id: e.target.value })}>
                  <option value="">No store</option>
                  {(storesQuery.data ?? []).map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                </select>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ingredient.is_optional} onChange={(e) => updateIngredient(index, { is_optional: e.target.checked })} />Optional</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ingredient.for_kid_variation} onChange={(e) => updateIngredient(index, { for_kid_variation: e.target.checked })} />Kid fork</label>
                <button type="button" className="btn btn-secondary md:col-span-4" aria-label={`Remove ingredient ${index + 1}`} onClick={() => setForm({ ...form, ingredients: form.ingredients.filter((_, i) => i !== index) })}>Remove ingredient</button>
              </div>
            ))}
          </div>
        </section>

        {feedback && <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">{feedback}</p>}
        {save.error && <p role="alert" className="error-banner mt-4">{save.error.message}</p>}
        <div className="mt-4 flex justify-end">
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>Save Changes</button>
        </div>
      </form>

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
            <li key={entry.id} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
              <span className="font-medium capitalize">{entry.rating.replace(/_/g, ' ')}</span>
              {entry.user_display_name && <span className="muted"> by {entry.user_display_name}</span>}
              <span className="muted"> — {new Date(entry.created_at).toLocaleDateString()}</span>
              {entry.notes && <p className="muted mt-0.5">{entry.notes}</p>}
            </li>
          ))}
          {feedbackQuery.data?.length === 0 && <li className="muted text-sm">No feedback yet.</li>}
        </ul>
      </section>
    </div>
  )
}
