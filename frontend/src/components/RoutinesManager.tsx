import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { api, errorMessage, type Schemas } from '../api/client'
import { CATEGORY_ORDER, categoryLabel } from '../lib/categories'
import { parseOptionalQuantity } from '../utils/numberValidation'

type Routine = Schemas['RoutineTemplateOut']
type RoutinePreset = Schemas['RoutinePresetOut']
type Person = Schemas['HouseholdPersonOut']
type Store = Schemas['StoreOut']
type Period = Schemas['RoutineTemplateCreateRequest']['period']
type ItemDraft = {
  display_name: string
  quantity: string
  unit: string
  category: string
  default_store_id: string
  per_occurrence: boolean
  item_role: 'main' | 'snack'
}
type FormState = {
  title: string
  period: Period
  person_id: string
  active_days: number[]
  notes: string
  items: ItemDraft[]
}

const DAY_CHIPS = [
  [0, 'S'],
  [1, 'M'],
  [2, 'T'],
  [3, 'W'],
  [4, 'T'],
  [5, 'F'],
  [6, 'S'],
] as const

const blankItem = (): ItemDraft => ({
  display_name: '',
  quantity: '',
  unit: '',
  category: 'other',
  default_store_id: '',
  per_occurrence: false,
  item_role: 'main',
})

const blankForm = (): FormState => ({
  title: '',
  period: 'breakfast',
  person_id: '',
  active_days: [1, 2, 3, 4, 5],
  notes: '',
  items: [blankItem()],
})

const quantityValidation = (item: ItemDraft) =>
  parseOptionalQuantity(item.quantity, { allowFractions: true, allowZero: false })

const quantityValue = (item: ItemDraft) => {
  const parsed = quantityValidation(item)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.value
}
const quantityError = (item: ItemDraft) => {
  const parsed = quantityValidation(item)
  return parsed.ok ? null : parsed.error
}

function formFromRoutine(routine: Routine): FormState {
  return {
    title: routine.title,
    period: routine.period,
    person_id: routine.person_id ?? '',
    active_days: routine.active_days,
    notes: routine.notes ?? '',
    items: routine.items.length
      ? routine.items.map((item) => ({
          display_name: item.display_name,
          quantity: item.quantity?.toString() ?? '',
          unit: item.unit ?? '',
          category: item.category,
          default_store_id: item.default_store_id ?? '',
          per_occurrence: item.per_occurrence,
          item_role: item.item_role,
        }))
      : [blankItem()],
  }
}

function RoutineForm({
  initial,
  people,
  stores,
  onClose,
}: {
  initial: FormState
  people: Person[]
  stores: Store[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const editingId = (initial as FormState & { id?: string }).id
  const [form, setForm] = useState(initial)
  const save = useMutation({
    mutationFn: async () => {
      const items = form.items
        .filter((item) => item.display_name.trim())
        .map((item) => ({
          display_name: item.display_name.trim(),
          quantity: quantityValue(item),
          unit: item.unit.trim() || null,
          category: item.category,
          default_store_id: item.default_store_id || null,
          per_occurrence: item.per_occurrence,
          item_role: item.item_role,
        }))
      const baseBody = {
        period: form.period,
        title: form.title.trim(),
        person_id: form.person_id || null,
        active_days: form.active_days,
        notes: form.notes.trim() || null,
        items,
      }
      const response = editingId
        ? await api.PATCH('/api/v1/routines/{template_id}', {
            params: { path: { template_id: editingId } },
            body: baseBody,
          })
        : await api.POST('/api/v1/routines', { body: { ...baseBody, is_active: true } })
      if (response.error) throw new Error(errorMessage(response.error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['routines'] })
      onClose()
    },
  })

  const setItem = (index: number, patch: Partial<ItemDraft>) =>
    setForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    }))
  const toggleDay = (day: number) =>
    setForm((current) => ({
      ...current,
      active_days: current.active_days.includes(day)
        ? current.active_days.filter((value) => value !== day)
        : [...current.active_days, day].sort(),
    }))
  const hasInvalidQuantity = form.items.some(
    (item) => item.display_name.trim() && !quantityValidation(item).ok,
  )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (form.title.trim() && form.active_days.length && !hasInvalidQuantity) save.mutate()
  }

  return (
    <form className="card mt-4 space-y-4" onSubmit={submit} aria-label={editingId ? 'Edit routine' : 'New routine'}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{editingId ? 'Edit Routine' : 'New Routine'}</h2>
        <button type="button" className="btn px-2" aria-label="Close routine form" onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">
          Title
          <input className="input mt-1" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </label>
        <label className="text-sm font-medium">
          Type
          <select className="input mt-1" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value as Period })}>
            <option value="breakfast">Breakfast</option>
            <option value="school_lunch">School Lunch</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          For Person
          <select className="input mt-1" value={form.person_id} onChange={(e) => setForm({ ...form, person_id: e.target.value })}>
            <option value="">Whole Household</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>{person.name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Notes
          <input className="input mt-1" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </label>
      </div>
      <div>
        <span className="text-sm font-medium">Active days</span>
        <div className="mt-1 flex gap-1.5">
          {DAY_CHIPS.map(([day, label], index) => (
            <button
              key={`${day}-${index}`}
              type="button"
              aria-pressed={form.active_days.includes(day)}
              className={`size-8 rounded-full text-sm font-semibold ${form.active_days.includes(day) ? 'bg-emerald-600 text-white' : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300'}`}
              onClick={() => toggleDay(day)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Items</span>
          <button type="button" className="btn btn-secondary px-2 py-1 text-xs" onClick={() => setForm({ ...form, items: [...form.items, blankItem()] })}>
            <Plus className="size-3.5" aria-hidden="true" /> Add item
          </button>
        </div>
        {form.items.map((item, index) => (
          <div key={index} className="grid gap-2 rounded-xl border border-stone-200 p-2 sm:grid-cols-6 dark:border-stone-800">
            <input className="input sm:col-span-2" placeholder="Item name" aria-label={`Item ${index + 1} name`} value={item.display_name} onChange={(e) => setItem(index, { display_name: e.target.value })} />
            <input className="input" placeholder="Qty" aria-label={`Item ${index + 1} quantity`} inputMode="decimal" value={item.quantity} onChange={(e) => setItem(index, { quantity: e.target.value })} />
            <input className="input" placeholder="Unit" aria-label={`Item ${index + 1} unit`} value={item.unit} onChange={(e) => setItem(index, { unit: e.target.value })} />
            <select className="input" aria-label={`Item ${index + 1} category`} value={item.category} onChange={(e) => setItem(index, { category: e.target.value })}>
              {CATEGORY_ORDER.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
            </select>
            <select className="input" aria-label={`Item ${index + 1} store`} value={item.default_store_id} onChange={(e) => setItem(index, { default_store_id: e.target.value })}>
              <option value="">Any store</option>
              {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
            </select>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-6">
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={item.per_occurrence} onChange={(e) => setItem(index, { per_occurrence: e.target.checked })} />
                Per active day
              </label>
              {form.period === 'school_lunch' && (
                <select
                  className="input w-auto py-1 text-base sm:text-xs"
                  aria-label={`Item ${index + 1} lunch role`}
                  value={item.item_role}
                  onChange={(e) => setItem(index, { item_role: e.target.value as 'main' | 'snack' })}
                >
                  <option value="main">Main (Pack only)</option>
                  <option value="snack">Snack (Pack & School)</option>
                </select>
              )}
              <span className="muted text-xs">{item.per_occurrence ? 'multiplied by active days' : 'once per week'}</span>
              {item.display_name.trim() && !quantityValidation(item).ok && (
                <span role="alert" className="text-xs text-red-700 dark:text-red-300">
                  {quantityError(item)}
                </span>
              )}
              {form.items.length > 1 && (
                <button type="button" className="btn btn-secondary ml-auto px-2 py-1 text-xs" aria-label={`Remove item ${index + 1}`} onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== index) })}>
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={save.isPending || !form.title.trim() || !form.active_days.length || hasInvalidQuantity}>Save routine</button>
      </div>
    </form>
  )
}

export function RoutinesManager() {
  const queryClient = useQueryClient()
  const [formState, setFormState] = useState<(FormState & { id?: string }) | null>(null)
  const routines = useQuery({
    queryKey: ['routines'],
    queryFn: async () => (await api.GET('/api/v1/routines')).data ?? [],
  })
  const presets = useQuery({
    queryKey: ['routine-presets'],
    queryFn: async () => (await api.GET('/api/v1/routines/presets')).data ?? [],
  })
  const people = useQuery({
    queryKey: ['household-people'],
    queryFn: async () => (await api.GET('/api/v1/households/people')).data ?? [],
  })
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
  const invalidate = async () => queryClient.invalidateQueries({ queryKey: ['routines'] })
  const toggle = useMutation({
    mutationFn: async (routine: Routine) => {
      const { error } = await api.PATCH('/api/v1/routines/{template_id}', {
        params: { path: { template_id: routine.id } },
        body: { is_active: !routine.is_active },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })
  const remove = useMutation({
    mutationFn: async (routine: Routine) => {
      const { error } = await api.DELETE('/api/v1/routines/{template_id}', {
        params: { path: { template_id: routine.id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })
  const addPreset = useMutation({
    mutationFn: async (preset: RoutinePreset) => {
      const { error } = await api.POST('/api/v1/routines', {
        body: {
          period: preset.period,
          title: preset.title,
          active_days: preset.active_days,
          is_active: true,
          person_id: null,
          items: preset.items.map((item) => ({ ...item, default_store_id: null })),
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })

  const sections = ([
    ['breakfast', 'Breakfast'],
    ['school_lunch', 'School Lunch'],
  ] as const).map(([period, title]) => ({
    period,
    title,
    items: (routines.data ?? []).filter((routine) => routine.period === period),
  }))

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Breakfasts & School Lunches</h2>
          <p className="muted mt-1 text-sm">Lightweight recurring routines automatically merge into your shopping list.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setFormState(blankForm())}>
          <Plus className="size-4" aria-hidden="true" /> New Routine
        </button>
      </div>

      {!(routines.data ?? []).length && (
        <div className="card mb-4">
          <h3 className="font-semibold">Quick-Start Presets</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {(presets.data ?? []).map((preset) => (
              <button key={preset.slug} type="button" className="btn btn-secondary" onClick={() => addPreset.mutate(preset)}>
                + {preset.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {formState && (
        <RoutineForm key={formState.id ?? 'new'} initial={formState} people={people.data ?? []} stores={stores.data ?? []} onClose={() => setFormState(null)} />
      )}

      <div className="mt-5 space-y-5">
        {sections.map((section) => (
          <section key={section.period} aria-label={section.title}>
            <h3 className="mb-2 text-lg font-semibold">{section.title}</h3>
            {section.items.length ? (
              <ul className="space-y-3">
                {section.items.map((routine) => (
                  <li key={routine.id} className="card py-3">
                    <div className="flex items-start gap-2 sm:items-center">
                      <button type="button" role="switch" aria-checked={routine.is_active} aria-label={`${routine.title} active`} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${routine.is_active ? 'bg-emerald-600' : 'bg-stone-300 dark:bg-stone-700'}`} onClick={() => toggle.mutate(routine)}>
                        <span className={`absolute top-0.5 left-0 size-5 rounded-full bg-white shadow transition-transform ${routine.is_active ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{routine.title}</span>
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                            {routine.person_name ?? 'Whole Household'}
                          </span>
                          <span className="flex gap-0.5" aria-label={`Active days: ${routine.active_days.map((day) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day]).join(', ')}`}>
                            {DAY_CHIPS.map(([day, label], index) => (
                              <span
                                key={`${day}-${index}`}
                                className={`flex size-5 items-center justify-center rounded-full text-[10px] font-bold ${
                                  routine.active_days.includes(day)
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400'
                                }`}
                              >
                                {label}
                              </span>
                            ))}
                          </span>
                        </div>
                        {routine.notes && <p className="muted mt-1 text-sm">{routine.notes}</p>}
                      </div>
                      <button type="button" className="btn btn-secondary px-2.5 py-1.5" aria-label={`Edit ${routine.title}`} onClick={() => setFormState({ ...formFromRoutine(routine), id: routine.id })}>
                        <Pencil className="size-4" aria-hidden="true" />
                      </button>
                      <button type="button" className="btn btn-secondary px-2.5 py-1.5" aria-label={`Delete ${routine.title}`} onClick={() => remove.mutate(routine)}>
                        <Trash2 className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                    <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
                      {routine.items.map((item) => (
                        <li key={item.id} className="rounded-lg bg-stone-50 px-2.5 py-1.5 dark:bg-stone-950/60">
                          <span className="font-medium">{item.display_name}</span>
                          <span className="muted ml-2 text-xs">
                            {[[item.quantity, item.unit].filter((part) => part != null && part !== '').join(' '), item.per_occurrence ? 'per day' : 'per week', item.item_role === 'snack' && 'snack'].filter(Boolean).join(' · ')}
                            {item.store_name ? ` · ${item.store_name}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted text-sm">No {section.title.toLowerCase()} routines yet.</p>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
