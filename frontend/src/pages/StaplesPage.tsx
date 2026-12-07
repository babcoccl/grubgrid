import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'

import { api, errorMessage, type Schemas } from '../api/client'

type Staple = Schemas['StapleOut']
type Store = Schemas['StoreOut']
type StaplePreset = Schemas['StaplePresetOut']

const GROUPS = [
  { value: 'school_lunch', label: 'School Lunch' },
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'pantry_core', label: 'Pantry Core' },
  { value: 'household', label: 'Household' },
] as const

const CADENCES = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Biweekly' },
  { value: 'as_needed', label: 'As needed' },
] as const

const CATEGORIES = [
  'produce',
  'meat',
  'dairy',
  'pantry',
  'frozen',
  'bakery',
  'household',
  'other',
] as const

const groupLabel = (value: string) => GROUPS.find((g) => g.value === value)?.label ?? value
const cadenceLabel = (value: string) => CADENCES.find((c) => c.value === value)?.label ?? value

function useStapleMutations() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staples'] })

  const toggleActive = useMutation({
    mutationFn: (staple: Staple) =>
      api.PATCH('/api/v1/staples/{staple_id}', {
        params: { path: { staple_id: staple.id } },
        body: { is_active: !staple.is_active, clear_default_store: false, clear_preferred_product_url: false },
      }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.DELETE('/api/v1/staples/{staple_id}', { params: { path: { staple_id: id } } }),
    onSuccess: refresh,
  })
  return { toggleActive, remove }
}

function StarterPackDrawer({
  existing,
  onClose,
}: {
  existing: Set<string>
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const starterPack = useQuery({
    queryKey: ['starter-pack'],
    queryFn: async () => (await api.GET('/api/v1/staples/starter-pack')).data ?? [],
  })
  const addSelected = useMutation({
    mutationFn: async () => {
      const items = (starterPack.data ?? [])
        .filter((item) => selected.has(item.display_name) && !existing.has(item.display_name.toLowerCase()))
        .map((item) => ({
          display_name: item.display_name,
          default_quantity: item.default_quantity,
          default_unit: item.default_unit,
          category: item.category,
          staple_group: item.staple_group,
          cadence: item.cadence,
          is_active: true,
        }))
      if (!items.length) return
      const { error } = await api.POST('/api/v1/staples/bulk', { body: { items } })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      onClose()
    },
  })

  return (
    <div className="card mt-4" role="dialog" aria-label="Starter pack">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Quick-Pick Starter Staples</h2>
        <button type="button" onClick={onClose} aria-label="Close starter pack" className="btn px-2">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {GROUPS.map((group) => (
        <div key={group.value} className="mb-4">
          <h3 className="mb-2 text-sm font-medium">{group.label}</h3>
          <div className="flex flex-wrap gap-2">
            {(starterPack.data ?? [])
              .filter((item: StaplePreset) => item.staple_group === group.value)
              .map((item) => {
                const added = existing.has(item.display_name.toLowerCase())
                const isSelected = selected.has(item.display_name)
                return (
                  <button
                    key={item.display_name}
                    type="button"
                    disabled={added}
                    className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
                      added
                        ? 'cursor-default border-zinc-200 text-zinc-400 dark:border-zinc-800'
                        : isSelected
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'border-zinc-300 text-zinc-700 hover:border-zinc-400 dark:border-zinc-700 dark:text-zinc-300'
                    }`}
                    onClick={() =>
                      setSelected((prev) => {
                        const next = new Set(prev)
                        if (next.has(item.display_name)) next.delete(item.display_name)
                        else next.add(item.display_name)
                        return next
                      })
                    }
                  >
                    {item.display_name}
                    {added && <span className="muted ml-1 text-xs">· Added</span>}
                  </button>
                )
              })}
          </div>
        </div>
      ))}
      {addSelected.error && (
        <p role="alert" className="error-banner mb-3">
          {addSelected.error.message}
        </p>
      )}
      <button
        type="button"
        className="btn btn-primary"
        disabled={addSelected.isPending || !selected.size}
        onClick={() => addSelected.mutate()}
      >
        Add {selected.size ? `${selected.size} ` : ''}selected staples
      </button>
    </div>
  )
}

function EditStapleModal({ staple, stores, onClose }: { staple: Staple; stores: Store[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<{
    display_name: string
    default_quantity: string
    default_unit: string
    staple_group: NonNullable<Schemas['StapleUpdateRequest']['staple_group']>
    category: NonNullable<Schemas['StapleUpdateRequest']['category']>
    cadence: NonNullable<Schemas['StapleUpdateRequest']['cadence']>
    default_store_id: string
    notes: string
  }>({
    display_name: staple.display_name,
    default_quantity: staple.default_quantity?.toString() ?? '',
    default_unit: staple.default_unit ?? '',
    staple_group: staple.staple_group as NonNullable<Schemas['StapleUpdateRequest']['staple_group']>,
    category: staple.category as NonNullable<Schemas['StapleUpdateRequest']['category']>,
    cadence: staple.cadence as NonNullable<Schemas['StapleUpdateRequest']['cadence']>,
    default_store_id: staple.default_store_id ?? '',
    notes: staple.notes ?? '',
  })
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await api.PATCH('/api/v1/staples/{staple_id}', {
        params: { path: { staple_id: staple.id } },
        body: {
          display_name: form.display_name,
          default_unit: form.default_unit || null,
          staple_group: form.staple_group as NonNullable<Schemas['StapleUpdateRequest']['staple_group']>,
          category: form.category as NonNullable<Schemas['StapleUpdateRequest']['category']>,
          cadence: form.cadence as NonNullable<Schemas['StapleUpdateRequest']['cadence']>,
          notes: form.notes || null,
          clear_preferred_product_url: false,
          ...(form.default_quantity
            ? { default_quantity: Number(form.default_quantity) }
            : {}),
          clear_default_store: !form.default_store_id,
          ...(form.default_store_id ? { default_store_id: form.default_store_id } : {}),
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      onClose()
    },
  })
  return (
    <div className="card mt-4" role="dialog" aria-label={`Edit ${staple.display_name}`}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Edit staple</h2>
        <button type="button" onClick={onClose} aria-label="Close editor" className="btn px-2">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate()
        }}
      >
        <label className="text-sm font-medium sm:col-span-2">
          Name
          <input
            className="input mt-1"
            value={form.display_name}
            onChange={(e) => setForm({ ...form, display_name: e.target.value })}
          />
        </label>
        <label className="text-sm font-medium">
          Quantity
          <input
            className="input mt-1"
            inputMode="decimal"
            value={form.default_quantity}
            onChange={(e) => setForm({ ...form, default_quantity: e.target.value })}
          />
        </label>
        <label className="text-sm font-medium">
          Unit
          <input
            className="input mt-1"
            value={form.default_unit}
            onChange={(e) => setForm({ ...form, default_unit: e.target.value })}
          />
        </label>
        <label className="text-sm font-medium">
          Group
          <select
            className="input mt-1"
            value={form.staple_group}
            onChange={(e) => setForm({ ...form, staple_group: e.target.value as typeof form.staple_group })}
          >
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Category
          <select
            className="input mt-1"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value as typeof form.category })}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Cadence
          <select
            className="input mt-1"
            value={form.cadence}
            onChange={(e) => setForm({ ...form, cadence: e.target.value as typeof form.cadence })}
          >
            {CADENCES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Store
          <select
            className="input mt-1"
            value={form.default_store_id}
            onChange={(e) => setForm({ ...form, default_store_id: e.target.value })}
          >
            <option value="">Unassigned</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium sm:col-span-2">
          Notes
          <textarea
            className="input mt-1"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
        {save.error && (
          <p role="alert" className="error-banner sm:col-span-2">
            {save.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>
            Save changes
          </button>
        </div>
      </form>
    </div>
  )
}

export function StaplesPage() {
  const queryClient = useQueryClient()
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [storeFilter, setStoreFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [activeOnly, setActiveOnly] = useState(false)
  const [showStarterPack, setShowStarterPack] = useState(false)
  const [editing, setEditing] = useState<Staple | null>(null)

  const [quickName, setQuickName] = useState('')
  const [quickGroup, setQuickGroup] = useState<Schemas['StapleCreateRequest']['staple_group']>('pantry_core')
  const [quickStore, setQuickStore] = useState('')
  const [quickCadence, setQuickCadence] = useState<Schemas['StapleCreateRequest']['cadence']>('weekly')
  const [quickError, setQuickError] = useState<string | null>(null)

  const staples = useQuery({
    queryKey: ['staples'],
    queryFn: async () => (await api.GET('/api/v1/staples')).data ?? [],
  })
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
  const { toggleActive, remove } = useStapleMutations()

  const quickAdd = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/staples', {
        body: {
          display_name: quickName.trim(),
          staple_group: quickGroup,
          cadence: quickCadence,
          default_store_id: quickStore || null,
          is_active: true,
          category: 'other',
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setQuickName('')
      setQuickError(null)
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
    },
    onError: (err) => setQuickError(err.message),
  })

  const submitQuickAdd = (event: FormEvent) => {
    event.preventDefault()
    if (!quickName.trim()) return
    quickAdd.mutate()
  }

  const filtered = useMemo(() => {
    return (staples.data ?? []).filter((staple) => {
      if (groupFilter !== 'all' && staple.staple_group !== groupFilter) return false
      if (storeFilter === 'unassigned' && staple.default_store_id !== null) return false
      if (storeFilter !== 'all' && storeFilter !== 'unassigned' && staple.default_store_id !== storeFilter)
        return false
      if (activeOnly && !staple.is_active) return false
      if (search && !staple.display_name.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [staples.data, groupFilter, storeFilter, activeOnly, search])

  const storeName = (id: string | null) =>
    id ? (stores.data ?? []).find((store) => store.id === id)?.name : null

  const existingCanonicals = useMemo(
    () => new Set((staples.data ?? []).map((s) => s.canonical_name)),
    [staples.data],
  )

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">Staples</h1>

      <section className="card" aria-label="Quick add">
        <form onSubmit={submitQuickAdd} className="flex flex-wrap items-center gap-2">
          <input
            className="input min-w-48 flex-1"
            placeholder="Add a staple, e.g. Cheese sticks"
            aria-label="Staple name"
            value={quickName}
            onChange={(e) => setQuickName(e.target.value)}
          />
          <select
            className="input w-auto"
            aria-label="Group"
            value={quickGroup}
            onChange={(e) => setQuickGroup(e.target.value as typeof quickGroup)}
          >
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
          <select
            className="input w-auto"
            aria-label="Store"
            value={quickStore}
            onChange={(e) => setQuickStore(e.target.value)}
          >
            <option value="">No store</option>
            {(stores.data ?? []).map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
          <select
            className="input w-auto"
            aria-label="Cadence"
            value={quickCadence}
            onChange={(e) => setQuickCadence(e.target.value as typeof quickCadence)}
          >
            {CADENCES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-primary" disabled={quickAdd.isPending}>
            <Plus className="size-4" aria-hidden="true" />
            Add
          </button>
        </form>
        {quickError && (
          <p role="alert" className="error-banner mt-3">
            {quickError}
          </p>
        )}
        <button
          type="button"
          className="btn btn-secondary mt-3"
          onClick={() => setShowStarterPack((prev) => !prev)}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          Quick-Pick Starter Staples
        </button>
        {showStarterPack && (
          <StarterPackDrawer existing={existingCanonicals} onClose={() => setShowStarterPack(false)} />
        )}
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter by group">
          {[{ value: 'all', label: 'All' }, ...GROUPS].map((g) => (
            <button
              key={g.value}
              type="button"
              role="tab"
              aria-selected={groupFilter === g.value}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                groupFilter === g.value
                  ? 'bg-emerald-600 text-white'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
              onClick={() => setGroupFilter(g.value)}
            >
              {g.label}
            </button>
          ))}
        </div>
        <select
          className="input w-auto"
          aria-label="Filter by store"
          value={storeFilter}
          onChange={(e) => setStoreFilter(e.target.value)}
        >
          <option value="all">All stores</option>
          {(stores.data ?? []).map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
            </option>
          ))}
          <option value="unassigned">Unassigned</option>
        </select>
        <input
          className="input w-40"
          placeholder="Search…"
          aria-label="Search staples"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={activeOnly}
            onChange={(e) => setActiveOnly(e.target.checked)}
          />
          Active only
        </label>
      </div>

      <ul className="mt-4 space-y-2">
        {filtered.map((staple) => (
          <li key={staple.id} className="card flex flex-wrap items-center gap-3 py-3">
            <button
              type="button"
              role="switch"
              aria-checked={staple.is_active}
              aria-label={`${staple.display_name} active`}
              onClick={() => toggleActive.mutate(staple)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                staple.is_active ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${
                  staple.is_active ? 'translate-x-5.5 left-0' : 'left-0.5'
                }`}
              />
            </button>
            <div className="min-w-0 flex-1">
              <span className={`font-medium ${staple.is_active ? '' : 'muted line-through'}`}>
                {staple.display_name}
              </span>
              {staple.default_quantity != null && (
                <span className="muted ml-2 text-sm">
                  {staple.default_quantity}
                  {staple.default_unit ? ` ${staple.default_unit}` : ''}
                </span>
              )}
              <div className="mt-0.5 flex flex-wrap gap-1.5 text-xs">
                <span className="rounded-full bg-zinc-100 px-2 py-0.5 dark:bg-zinc-800">
                  {groupLabel(staple.staple_group)}
                </span>
                <span className="rounded-full bg-zinc-100 px-2 py-0.5 capitalize dark:bg-zinc-800">
                  {staple.category}
                </span>
                {storeName(staple.default_store_id) && (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    {storeName(staple.default_store_id)}
                  </span>
                )}
                <span className="muted px-1 py-0.5">{cadenceLabel(staple.cadence)}</span>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary px-2.5 py-1.5"
              aria-label={`Edit ${staple.display_name}`}
              onClick={() => setEditing(editing?.id === staple.id ? null : staple)}
            >
              <Pencil className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-secondary px-2.5 py-1.5"
              aria-label={`Delete ${staple.display_name}`}
              disabled={remove.isPending}
              onClick={() => remove.mutate(staple.id)}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>

      {!filtered.length && (
        <div className="card mt-4 flex flex-col items-center gap-2 py-12 text-center">
          <p className="font-medium">
            {(staples.data ?? []).length ? 'No staples match your filters.' : 'No staples yet.'}
          </p>
          {!(staples.data ?? []).length && (
            <>
              <p className="muted text-sm">
                Start with the starter pack — common family staples in one tap.
              </p>
              <button
                type="button"
                className="btn btn-primary mt-1"
                onClick={() => setShowStarterPack(true)}
              >
                <Sparkles className="size-4" aria-hidden="true" />
                Open Starter Pack
              </button>
            </>
          )}
        </div>
      )}

      {editing && (
        <EditStapleModal key={editing.id} staple={editing} stores={stores.data ?? []} onClose={() => setEditing(null)} />
      )}
    </div>
  )
}
