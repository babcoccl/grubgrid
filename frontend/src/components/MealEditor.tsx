import { useMutation } from '@tanstack/react-query'
import { Plus, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { api, errorMessage, type Schemas } from '../api/client'
import { titleCase } from '../lib/mealVisuals'
import { parseOptionalWholeMinutes } from '../utils/numberValidation'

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

export type MealForm = {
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
  summary: string
  components: EditableComponent[]
  ingredients: EditableIngredient[]
}

const ROLES: ComponentRole[] = ['main', 'side', 'kid_fork', 'sauce_topping']
const PREP_STYLES: PrepStyle[] = ['from_scratch', 'semi_prepared', 'store_bought']

const label = (value: string) => titleCase(value)
const csv = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').join(', ')
    : ''
const tagsFromCsv = (value: string) =>
  value.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)

function optionalWholeMinutes(value: string): number | null {
  const parsed = parseOptionalWholeMinutes(value)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.value
}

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

export function formFromMeal(meal: Meal): MealForm {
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
    summary: meal.tags.summary ?? '',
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
    prep_minutes: optionalWholeMinutes(form.prep_minutes),
    cook_minutes: optionalWholeMinutes(form.cook_minutes),
    pre_prep_notes: form.pre_prep_notes || null,
    kid_variation_notes: form.kid_variation_notes || null,
    status: form.status,
    tags: {
      proteins: tagsFromCsv(form.proteins),
      cuisines: tagsFromCsv(form.cuisines),
      cooking_methods: tagsFromCsv(form.cooking_methods),
      effort_level: form.effort_level || null,
      summary: form.summary || null,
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

export function diffMealUpdate(form: MealForm, baseline: MealForm): Schemas['MealUpdateRequest'] {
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

export function roleLabel(role: string) {
  if (role === 'kid_fork') return 'Kid Fork'
  if (role === 'sauce_topping') return 'Sauce & Topping'
  return titleCase(role)
}

export function prepStyleLabel(style: string) {
  if (style === 'store_bought') return 'Store-Bought Shortcut'
  if (style === 'semi_prepared') return 'Semi-Prepared'
  return 'From Scratch'
}

export function MealEditor({
  meal,
  kidForksEnabled,
  onSaved,
  onCancel,
  onDeleted,
  showDelete = true,
}: {
  meal: Meal
  kidForksEnabled: boolean
  onSaved: () => void | Promise<void>
  onCancel: () => void
  onDeleted?: () => void | Promise<void>
  showDelete?: boolean
}) {
  const [form, setForm] = useState<MealForm>(() => formFromMeal(meal))
  const [baseline] = useState<MealForm>(() => formFromMeal(meal))
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: async () => {
      const body = diffMealUpdate(form, baseline)
      if (Object.keys(body).length === 0) return
      const { error } = await api.PATCH('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: meal.id } },
        body,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setValidationError(null)
      await onSaved()
    },
  })

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: meal.id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await onDeleted?.()
    },
  })

  const updateComponent = (index: number, patch: Partial<EditableComponent>) => {
    setForm({ ...form, components: form.components.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  }
  const updateIngredient = (index: number, patch: Partial<EditableIngredient>) => {
    setForm({ ...form, ingredients: form.ingredients.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  }

  const prepMinutesValidation = parseOptionalWholeMinutes(form.prep_minutes)
  const cookMinutesValidation = parseOptionalWholeMinutes(form.cook_minutes)

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!prepMinutesValidation.ok || !cookMinutesValidation.ok) return
    try {
      updatePayloadFromForm(form)
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'Invalid form')
      return
    }
    setValidationError(null)
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="mt-4">
      <section className="card" aria-label="Overview and family notes">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-semibold">Overview & Family Notes</h2>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="label col-span-2">Title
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
          <label className="label col-span-2">Source URL
            <input className="input mt-1" value={form.source_url} onChange={(e) => setForm({ ...form, source_url: e.target.value })} />
          </label>
          <label className="label col-span-2">Raw Input Notes
            <textarea className="input mt-1" rows={3} value={form.raw_input} onChange={(e) => setForm({ ...form, raw_input: e.target.value })} />
          </label>
          <label className="label">Prep Minutes
            <input
              className="input mt-1"
              inputMode="numeric"
              aria-invalid={!prepMinutesValidation.ok}
              aria-describedby={!prepMinutesValidation.ok ? 'prep-minutes-error' : undefined}
              value={form.prep_minutes}
              onChange={(e) => setForm({ ...form, prep_minutes: e.target.value })}
            />
            {!prepMinutesValidation.ok && (
              <span id="prep-minutes-error" role="alert" className="mt-1 block text-sm text-red-700 dark:text-red-300">
                {prepMinutesValidation.error}
              </span>
            )}
          </label>
          <label className="label">Cook Minutes
            <input
              className="input mt-1"
              inputMode="numeric"
              aria-invalid={!cookMinutesValidation.ok}
              aria-describedby={!cookMinutesValidation.ok ? 'cook-minutes-error' : undefined}
              value={form.cook_minutes}
              onChange={(e) => setForm({ ...form, cook_minutes: e.target.value })}
            />
            {!cookMinutesValidation.ok && (
              <span id="cook-minutes-error" role="alert" className="mt-1 block text-sm text-red-700 dark:text-red-300">
                {cookMinutesValidation.error}
              </span>
            )}
          </label>
          <label className="label col-span-2">Pre-Prep Notes
            <textarea className="input mt-1" rows={2} value={form.pre_prep_notes} onChange={(e) => setForm({ ...form, pre_prep_notes: e.target.value })} />
          </label>
          {kidForksEnabled && (
            <label className="label col-span-2">Kid Variation Notes
              <textarea className="input mt-1" rows={2} aria-label="Kid Variation Notes" value={form.kid_variation_notes} onChange={(e) => setForm({ ...form, kid_variation_notes: e.target.value })} />
            </label>
          )}
          <label className="label max-sm:col-span-2">Proteins (comma-separated)
            <input className="input mt-1" value={form.proteins} onChange={(e) => setForm({ ...form, proteins: e.target.value })} />
          </label>
          <label className="label max-sm:col-span-2">Cuisines
            <input className="input mt-1" value={form.cuisines} onChange={(e) => setForm({ ...form, cuisines: e.target.value })} />
          </label>
          <label className="label max-sm:col-span-2">Cooking Methods
            <input className="input mt-1" value={form.cooking_methods} onChange={(e) => setForm({ ...form, cooking_methods: e.target.value })} />
          </label>
          <label className="label max-sm:col-span-2">Effort Level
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
        <div className="divide-y divide-stone-200/70 dark:divide-stone-800/80">
          {form.components.map((component, index) => (
            <div key={index} className="grid gap-2 py-4 first:pt-0 last:pb-0 md:grid-cols-[1fr_10rem_11rem_auto]">
              <input className="input" aria-label={`Component ${index + 1} name`} placeholder="Component name" value={component.name} onChange={(e) => updateComponent(index, { name: e.target.value })} />
              <select className="input" aria-label={`Component ${index + 1} role`} value={component.role} onChange={(e) => updateComponent(index, { role: e.target.value as ComponentRole })}>
                {ROLES.filter((role) => kidForksEnabled || role !== 'kid_fork' || component.role === 'kid_fork').map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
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
        <div className="divide-y divide-stone-200/70 dark:divide-stone-800/80">
          {form.ingredients.map((ingredient, index) => (
            <div key={index} className="grid grid-cols-2 items-center gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_5rem_5rem_repeat(2,auto)_auto]">
              <input className="input col-span-2 sm:col-span-1" aria-label={`Ingredient ${index + 1} name`} placeholder="Ingredient name" value={ingredient.display_name} onChange={(e) => updateIngredient(index, { display_name: e.target.value })} />
              <input className="input" aria-label={`Ingredient ${index + 1} quantity`} placeholder="Qty" inputMode="decimal" value={ingredient.quantity} onChange={(e) => updateIngredient(index, { quantity: e.target.value })} />
              <input className="input" aria-label={`Ingredient ${index + 1} unit`} placeholder="Unit" value={ingredient.unit} onChange={(e) => updateIngredient(index, { unit: e.target.value })} />
              <div className="col-span-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:contents">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:contents">
                  <label className="flex items-center gap-1.5 whitespace-nowrap text-sm">
                    <input type="checkbox" aria-label={`Ingredient ${index + 1} optional`} checked={ingredient.is_optional} onChange={(e) => updateIngredient(index, { is_optional: e.target.checked })} />
                    Optional
                  </label>
                  {kidForksEnabled ? (
                    <label className="flex items-center gap-1.5 whitespace-nowrap text-sm">
                      <input type="checkbox" aria-label={`Ingredient ${index + 1} kid fork`} checked={ingredient.for_kid_variation} onChange={(e) => updateIngredient(index, { for_kid_variation: e.target.checked })} />
                      Kid fork
                    </label>
                  ) : (
                    <span className="hidden sm:block" aria-hidden="true" />
                  )}
                </div>
                <button type="button" className="btn min-h-10 min-w-10 justify-self-end px-2" aria-label={`Remove ingredient ${index + 1}`} onClick={() => setForm({ ...form, ingredients: form.ingredients.filter((_, i) => i !== index) })}>
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {(validationError || save.error) && (
        <p role="alert" className="error-banner mt-4">{validationError ?? save.error?.message}</p>
      )}
      {meal.enrichment_status === 'pending' && (
        <p className="muted mt-4 text-sm">This recipe is still finishing up — saving will unlock in a moment.</p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={save.isPending || meal.enrichment_status === 'pending'}>
          Save Changes
        </button>
      </div>

      {showDelete && onDeleted && (
        <section className="mt-4 rounded-xl border border-red-200 bg-red-50/60 p-4 dark:border-red-900/70 dark:bg-red-950/20" aria-label="Delete meal">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-red-800 dark:text-red-300">Delete Meal</h2>
              <p className="text-sm text-red-700/90 dark:text-red-300/80">Remove this meal from your family rotation.</p>
            </div>
            {confirmDelete ? (
              <div className="flex gap-2">
                <button type="button" className="btn bg-red-600 text-white hover:bg-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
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
      )}
    </form>
  )
}
