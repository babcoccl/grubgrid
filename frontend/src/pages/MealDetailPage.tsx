import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Clock, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { CategoryBadge } from '../components/CategoryBadge'
import { FeedbackBar } from '../components/FeedbackBar'
import { MealEnrichmentFallbacks } from '../components/MealEnrichmentFallbacks'
import { SafetyBadge } from '../components/SafetyBadge'
import { StoreBadge } from '../components/StoreEmblem'
import { CATEGORY_ORDER, categoryLabel } from '../lib/categories'
import { mealTagValues, mealVisual, titleCase } from '../lib/mealVisuals'

type Meal = Schemas['MealDetailOut']
type Store = Schemas['StoreOut']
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

const ROLES: ComponentRole[] = ['main', 'side', 'kid_fork', 'sauce_topping']
const PREP_STYLES: PrepStyle[] = ['from_scratch', 'semi_prepared', 'store_bought']

const label = (value: string) => titleCase(value)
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

function updatePayloadFromForm(form: MealForm) {
  return {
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
}

function diffMealUpdate(form: MealForm, baseline: MealForm): Schemas['MealUpdateRequest'] {
  const current = updatePayloadFromForm(form)
  const original = updatePayloadFromForm(baseline)
  const body: Schemas['MealUpdateRequest'] = {}
  if (current.title !== original.title) body.title = current.title
  if (current.source_type !== original.source_type) body.source_type = current.source_type
  if (current.source_url !== original.source_url) body.source_url = current.source_url
  if (current.raw_input !== original.raw_input) body.raw_input = current.raw_input
  if (current.prep_minutes !== original.prep_minutes) body.prep_minutes = current.prep_minutes
  if (current.cook_minutes !== original.cook_minutes) body.cook_minutes = current.cook_minutes
  if (current.pre_prep_notes !== original.pre_prep_notes) body.pre_prep_notes = current.pre_prep_notes
  if (current.kid_variation_notes !== original.kid_variation_notes) body.kid_variation_notes = current.kid_variation_notes
  if (current.status !== original.status) body.status = current.status
  if (JSON.stringify(current.tags) !== JSON.stringify(original.tags)) body.tags = current.tags
  if (JSON.stringify(current.components) !== JSON.stringify(original.components)) body.components = current.components
  if (JSON.stringify(current.ingredients) !== JSON.stringify(original.ingredients)) body.ingredients = current.ingredients
  return body
}

function timeLabel(meal: Meal) {
  if (meal.prep_minutes && meal.cook_minutes) return `Prep ${meal.prep_minutes}m · Cook ${meal.cook_minutes}m`
  const total = (meal.prep_minutes ?? 0) + (meal.cook_minutes ?? 0)
  return total > 0 ? `${total} min` : null
}

function sourceLabel(sourceType: string) {
  const labels: Record<string, string> = {
    text_casual: 'Casual Meal',
    recipe_url: 'Recipe URL',
    ai_discovered: 'AI Discovered',
    meal_helper: 'Meal Helper',
  }
  return labels[sourceType] ?? titleCase(sourceType)
}

function statusPillClass(status: string) {
  if (status === 'candidate') return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
  if (status === 'archived') return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
  if (status === 'blocked') return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
  return 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
}

function roleLabel(role: string) {
  if (role === 'kid_fork') return 'Kid Fork'
  if (role === 'sauce_topping') return 'Sauce & Topping'
  return titleCase(role)
}

function prepStyleLabel(style: string) {
  if (style === 'store_bought') return 'Store-Bought Shortcut'
  if (style === 'semi_prepared') return 'Semi-Prepared'
  return 'From Scratch'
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

function ingredientQuantity(ingredient: Meal['ingredients'][number]) {
  return [ingredient.quantity, ingredient.unit].filter((value) => value !== null && value !== '').join(' ')
}

function IngredientsChecklist({ meal, stores }: { meal: Meal; stores: Store[] }) {
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set())

  const toggle = (id: string) => {
    setCheckedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <section className="card p-4" aria-label="Ingredients">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="font-semibold">Ingredients</h2>
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
          {meal.ingredients.length} items
        </span>
      </div>
      {meal.ingredients.length === 0 ? (
        <p className="muted text-sm">No ingredients listed yet — click Edit Meal or Re-run AI Enrich.</p>
      ) : (
        <ul className="space-y-2">
          {meal.ingredients.map((ingredient) => {
            const checked = checkedIds.has(ingredient.id)
            const store = stores.find((item) => item.id === ingredient.default_store_id)
            const quantity = ingredientQuantity(ingredient)
            return (
              <li key={ingredient.id}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-200 px-3 py-2 dark:border-stone-800">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-emerald-600"
                    checked={checked}
                    onChange={() => toggle(ingredient.id)}
                    aria-label={`Check off ${ingredient.display_name}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm ${checked ? 'text-stone-400 line-through dark:text-stone-500' : ''}`}>
                      {quantity && <span className="font-medium">{quantity} </span>}
                      {ingredient.display_name}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <CategoryBadge category={ingredient.category} size="sm" />
                      {ingredient.is_optional && (
                        <span className="rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                          Optional
                        </span>
                      )}
                      {ingredient.for_kid_variation && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Kid fork
                        </span>
                      )}
                      {store && <StoreBadge slug={store.chain_slug} name={store.name} size="sm" />}
                    </span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function AssemblySteps({ meal }: { meal: Meal }) {
  const components = [...meal.components].sort((a, b) => a.sort_order - b.sort_order)
  return (
    <section className="card p-4" aria-label="Assembly and steps">
      <h2 className="mb-3 font-semibold">Assembly & Steps</h2>
      {components.length > 0 ? (
        <ol className="space-y-3">
          {components.map((component, index) => (
            <li key={component.id} className="rounded-xl border border-stone-200 p-3 dark:border-stone-800">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex size-6 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white dark:bg-emerald-500 dark:text-stone-950">
                  {index + 1}
                </span>
                <h3 className="font-semibold">{component.name}</h3>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                  {roleLabel(component.role)}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${prepStyleClass(component.prep_style)}`}>
                  {prepStyleLabel(component.prep_style)}
                </span>
              </div>
              {component.instructions && <p className="mt-2 whitespace-pre-line text-sm text-stone-700 dark:text-stone-300">{component.instructions}</p>}
              {component.recipe_url && (
                <a
                  href={component.recipe_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  View component recipe ↗
                </a>
              )}
            </li>
          ))}
        </ol>
      ) : meal.raw_input ? (
        <div>
          <h3 className="text-sm font-semibold">Kitchen Notes</h3>
          <p className="mt-2 whitespace-pre-line rounded-xl bg-stone-100 px-3 py-2 text-sm text-stone-700 dark:bg-stone-800 dark:text-stone-300">
            {meal.raw_input}
          </p>
        </div>
      ) : (
        <p className="muted text-sm">No assembly steps listed yet.</p>
      )}
    </section>
  )
}

function MealEditForm({
  form,
  setForm,
  stores,
  savePending,
  saveError,
  deletePending,
  confirmDelete,
  setConfirmDelete,
  onCancel,
  onDelete,
  onSubmit,
}: {
  form: MealForm
  setForm: (form: MealForm) => void
  stores: Store[]
  savePending: boolean
  saveError: string | null
  deletePending: boolean
  confirmDelete: boolean
  setConfirmDelete: (value: boolean) => void
  onCancel: () => void
  onDelete: () => void
  onSubmit: (event: FormEvent) => void
}) {
  const updateComponent = (index: number, patch: Partial<EditableComponent>) => {
    setForm({ ...form, components: form.components.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  }
  const updateIngredient = (index: number, patch: Partial<EditableIngredient>) => {
    setForm({ ...form, ingredients: form.ingredients.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  }

  return (
    <form onSubmit={onSubmit} className="mt-4">
      <section className="card" aria-label="Overview and family notes">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-semibold">Overview & Family Notes</h2>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        </div>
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
            <div key={index} className="grid gap-2 rounded-lg border border-stone-200 p-3 dark:border-stone-800 md:grid-cols-[1fr_10rem_11rem_auto]">
              <input className="input" aria-label={`Component ${index + 1} name`} placeholder="Component name" value={component.name} onChange={(e) => updateComponent(index, { name: e.target.value })} />
              <select className="input" aria-label={`Component ${index + 1} role`} value={component.role} onChange={(e) => updateComponent(index, { role: e.target.value as ComponentRole })}>
                {ROLES.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
              </select>
              <select className="input" aria-label={`Component ${index + 1} prep style`} value={component.prep_style} onChange={(e) => updateComponent(index, { prep_style: e.target.value as PrepStyle })}>
                {PREP_STYLES.map((style) => <option key={style} value={style}>{prepStyleLabel(style)}</option>)}
              </select>
              <button type="button" className="btn btn-secondary" aria-label={`Remove component ${index + 1}`} onClick={() => setForm({ ...form, components: form.components.filter((_, i) => i !== index) })}>Remove</button>
              <textarea className="input md:col-span-3" rows={2} aria-label={`Component ${index + 1} instructions`} placeholder="Instructions" value={component.instructions} onChange={(e) => updateComponent(index, { instructions: e.target.value })} />
              <input className="input" aria-label={`Component ${index + 1} recipe URL`} placeholder="Recipe URL" value={component.recipe_url} onChange={(e) => updateComponent(index, { recipe_url: e.target.value })} />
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
            <div key={index} className="grid gap-2 rounded-lg border border-stone-200 p-3 dark:border-stone-800 md:grid-cols-6">
              <input className="input md:col-span-2" aria-label={`Ingredient ${index + 1} name`} placeholder="Ingredient" value={ingredient.display_name} onChange={(e) => updateIngredient(index, { display_name: e.target.value })} />
              <input className="input" aria-label={`Ingredient ${index + 1} quantity`} placeholder="Qty" inputMode="decimal" value={ingredient.quantity} onChange={(e) => updateIngredient(index, { quantity: e.target.value })} />
              <input className="input" aria-label={`Ingredient ${index + 1} unit`} placeholder="Unit" value={ingredient.unit} onChange={(e) => updateIngredient(index, { unit: e.target.value })} />
              <select className="input" aria-label={`Ingredient ${index + 1} category`} value={ingredient.category} onChange={(e) => updateIngredient(index, { category: e.target.value as Category })}>
                {CATEGORY_ORDER.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
              </select>
              <select className="input" aria-label={`Ingredient ${index + 1} store`} value={ingredient.default_store_id} onChange={(e) => updateIngredient(index, { default_store_id: e.target.value })}>
                <option value="">No store</option>
                {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
              </select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ingredient.is_optional} onChange={(e) => updateIngredient(index, { is_optional: e.target.checked })} />Optional</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ingredient.for_kid_variation} onChange={(e) => updateIngredient(index, { for_kid_variation: e.target.checked })} />Kid fork</label>
              <button type="button" className="btn btn-secondary md:col-span-4" aria-label={`Remove ingredient ${index + 1}`} onClick={() => setForm({ ...form, ingredients: form.ingredients.filter((_, i) => i !== index) })}>Remove ingredient</button>
            </div>
          ))}
        </div>
      </section>

      {saveError && <p role="alert" className="error-banner mt-4">{saveError}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={savePending}>Save Changes</button>
      </div>

      <section className="mt-4 rounded-xl border border-red-200 bg-red-50/60 p-4 dark:border-red-900/70 dark:bg-red-950/20" aria-label="Delete meal">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-red-800 dark:text-red-300">Delete Meal</h2>
            <p className="text-sm text-red-700/90 dark:text-red-300/80">Remove this meal from your family rotation.</p>
          </div>
          {confirmDelete ? (
            <div className="flex gap-2">
              <button type="button" className="btn bg-red-600 text-white hover:bg-red-700" disabled={deletePending} onClick={onDelete}>
                Confirm Delete
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
            </div>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" aria-hidden="true" /> Delete
            </button>
          )}
        </div>
      </section>
    </form>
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
  const [isEditing, setIsEditing] = useState(false)
  const [form, setForm] = useState<MealForm | null>(null)
  const editBaselineRef = useRef<MealForm | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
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

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meal', mealId] })
    await queryClient.invalidateQueries({ queryKey: ['meals'] })
  }

  const save = useMutation({
    mutationFn: async () => {
      if (!form || !editBaselineRef.current) return
      const body = diffMealUpdate(form, editBaselineRef.current)
      if (Object.keys(body).length === 0) return
      const { error } = await api.PATCH('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
        body,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setNotice('Saved changes.')
      setIsEditing(false)
      setForm(null)
      editBaselineRef.current = null
      setConfirmDelete(false)
      await invalidate()
    },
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
  if (mealQuery.isLoading) {
    return <p className="muted">Loading meal…</p>
  }
  if (!meal) {
    return (
      <div>
        <Link to={backTo} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          <ArrowLeft className="size-4" aria-hidden="true" /> {backLabel}
        </Link>
        <p role="alert" className="error-banner">Meal not found or could not be loaded.</p>
      </div>
    )
  }

  const visual = mealVisual(meal.tags)
  const totalTime = timeLabel(meal)
  const tags = mealTagValues(meal.tags)
  const stores = storesQuery.data ?? []
  const startEdit = () => {
    const nextForm = formFromMeal(meal)
    editBaselineRef.current = nextForm
    setForm(nextForm)
    setNotice(null)
    setConfirmDelete(false)
    setIsEditing(true)
  }
  const cancelEdit = () => {
    setIsEditing(false)
    setForm(null)
    editBaselineRef.current = null
    setConfirmDelete(false)
  }

  return (
    <div>
      <Link to={backTo} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <ArrowLeft className="size-4" aria-hidden="true" /> {backLabel}
      </Link>

      <section className="card" aria-label="Recipe overview">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full ${visual.badgeClass}`}>
              <visual.Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold">{isEditing ? `Editing: ${meal.title}` : meal.title}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {totalTime && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    <Clock className="size-3" aria-hidden="true" />
                    {totalTime}
                  </span>
                )}
                {typeof meal.tags.effort_level === 'string' && (
                  <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    {titleCase(meal.tags.effort_level)}
                  </span>
                )}
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusPillClass(meal.status)}`}>{label(meal.status)}</span>
                <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                  {sourceLabel(meal.source_type)}
                </span>
                <SafetyBadge safety={meal.safety} />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {isEditing ? (
              <button type="button" className="btn btn-secondary" onClick={cancelEdit}>Cancel</button>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={startEdit}>
                <Pencil className="size-4" aria-hidden="true" />
                Edit Meal
              </button>
            )}
            {(meal.raw_input || meal.source_url) && (
              <button type="button" className="btn btn-secondary" disabled={enrich.isPending} onClick={() => enrich.mutate()}>
                Re-run AI Enrich
              </button>
            )}
          </div>
        </div>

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
          Enriching recipe details with AI…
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
          <h2 className="font-semibold text-red-800 dark:text-red-300">Recipe enrichment needs a hand</h2>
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
          {(meal.kid_variation_notes || meal.pre_prep_notes) && (
            <div className={`mt-4 grid gap-3 ${meal.kid_variation_notes && meal.pre_prep_notes ? 'sm:grid-cols-2' : ''}`}>
              {meal.kid_variation_notes && (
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
            <IngredientsChecklist meal={meal} stores={stores} />
            <AssemblySteps meal={meal} />
          </div>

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

      {isEditing && form && (
        <MealEditForm
          form={form}
          setForm={setForm}
          stores={stores}
          savePending={save.isPending}
          saveError={save.error?.message ?? null}
          deletePending={remove.isPending}
          confirmDelete={confirmDelete}
          setConfirmDelete={setConfirmDelete}
          onCancel={cancelEdit}
          onDelete={() => remove.mutate()}
          onSubmit={(event) => {
            event.preventDefault()
            setNotice(null)
            save.mutate()
          }}
        />
      )}
    </div>
  )
}
