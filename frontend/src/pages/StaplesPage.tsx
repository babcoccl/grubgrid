import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { CategoryBadge, CategoryIcon } from '../components/CategoryBadge'
import { RoutinesManager } from '../components/RoutinesManager'
import { StoreEmblem } from '../components/StoreEmblem'
import { CATEGORY_ORDER, categoryLabel } from '../lib/categories'

type Staple = Schemas['StapleOut']
type Store = Schemas['StoreOut']
type StaplePreset = Schemas['StaplePresetOut']
type StapleUpdate = Schemas['StapleUpdateRequest']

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

type GroupMode = 'purpose' | 'store' | 'category'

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
  const assignStore = useMutation({
    mutationFn: ({ staple, storeId }: { staple: Staple; storeId: string }) =>
      api.PATCH('/api/v1/staples/{staple_id}', {
        params: { path: { staple_id: staple.id } },
        body: {
          clear_default_store: !storeId,
          ...(storeId ? { default_store_id: storeId } : {}),
          clear_preferred_product_url: false,
        },
      }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.DELETE('/api/v1/staples/{staple_id}', { params: { path: { staple_id: id } } }),
    onSuccess: refresh,
  })
  return { toggleActive, assignStore, remove }
}

function StarterPackDrawer({ existing, onClose }: { existing: Set<string>; onClose: () => void }) {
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
    <div className="mt-4 rounded-2xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-800 dark:bg-stone-950/50" role="dialog" aria-label="Starter pack">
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
                        ? 'cursor-default border-stone-200 text-stone-400 dark:border-stone-800'
                        : isSelected
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'border-stone-300 text-stone-700 hover:border-stone-400 dark:border-stone-700 dark:text-stone-300'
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

type StapleFormDraft = {
  display_name: string
  default_quantity: string
  default_unit: string
  staple_group: NonNullable<StapleUpdate['staple_group']>
  category: NonNullable<StapleUpdate['category']>
  cadence: NonNullable<StapleUpdate['cadence']>
  default_store_id: string
  store_dirty: boolean
  notes: string
}

type EditDrafts = { current: Map<string, StapleFormDraft> }

function blankStapleDraft(staple: Staple): StapleFormDraft {
  return {
    display_name: staple.display_name,
    default_quantity: staple.default_quantity?.toString() ?? '',
    default_unit: staple.default_unit ?? '',
    staple_group: staple.staple_group as NonNullable<StapleUpdate['staple_group']>,
    category: staple.category as NonNullable<StapleUpdate['category']>,
    cadence: staple.cadence as NonNullable<StapleUpdate['cadence']>,
    default_store_id: staple.default_store_id ?? '',
    store_dirty: false,
    notes: staple.notes ?? '',
  }
}

function InlineEditStapleForm({
  staple,
  stores,
  editDrafts,
  onClose,
}: {
  staple: Staple
  stores: Store[]
  editDrafts: EditDrafts
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [initialDraft] = useState(() => editDrafts.current.get(staple.id) ?? blankStapleDraft(staple))
  const [form, setForm] = useState<StapleFormDraft>(initialDraft)
  useEffect(() => {
    editDrafts.current.set(staple.id, form)
  }, [editDrafts, form, staple.id])
  const closeAndDiscardDraft = () => {
    editDrafts.current.delete(staple.id)
    onClose()
  }
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await api.PATCH('/api/v1/staples/{staple_id}', {
        params: { path: { staple_id: staple.id } },
        body: {
          display_name: form.display_name,
          default_unit: form.default_unit || null,
          staple_group: form.staple_group,
          category: form.category,
          cadence: form.cadence,
          notes: form.notes || null,
          clear_preferred_product_url: false,
          ...(form.default_quantity ? { default_quantity: Number(form.default_quantity) } : {}),
          clear_default_store: form.store_dirty && !form.default_store_id,
          ...(form.store_dirty && form.default_store_id ? { default_store_id: form.default_store_id } : {}),
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      editDrafts.current.delete(staple.id)
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      onClose()
    },
  })
  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') closeAndDiscardDraft()
  }

  return (
    <form
      className="mt-3 grid gap-3 border-t border-stone-200 pt-3 sm:grid-cols-2 dark:border-stone-800"
      onKeyDown={handleKeyDown}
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
          {CATEGORY_ORDER.map((category) => (
            <option key={category} value={category}>
              {categoryLabel(category)}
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
          onChange={(e) => setForm({ ...form, default_store_id: e.target.value, store_dirty: true })}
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
        <button type="button" className="btn btn-secondary" onClick={closeAndDiscardDraft}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={save.isPending}>
          Save changes
        </button>
      </div>
    </form>
  )
}

function StapleRow({
  staple,
  stores,
  editing,
  onToggleEdit,
  onCloseEdit,
  groupMode,
  editDrafts,
}: {
  staple: Staple
  stores: Store[]
  editing: boolean
  onToggleEdit: () => void
  onCloseEdit: () => void
  groupMode: GroupMode
  editDrafts: EditDrafts
}) {
  const { toggleActive, assignStore, remove } = useStapleMutations()
  const assignedStore = stores.find((store) => store.id === staple.default_store_id)

  return (
    <li className="card py-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={staple.is_active}
          aria-label={`${staple.display_name} active`}
          onClick={() => toggleActive.mutate(staple)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            staple.is_active ? 'bg-emerald-600' : 'bg-stone-300 dark:bg-stone-700'
          }`}
        >
          <span
            className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${
              staple.is_active ? 'left-0 translate-x-5.5' : 'left-0.5'
            }`}
          />
        </button>
        <div className="min-w-36 flex-1">
          <span className={`font-medium ${staple.is_active ? '' : 'muted line-through'}`}>{staple.display_name}</span>
          {staple.default_quantity != null && (
            <span className="muted ml-2 text-sm">
              {staple.default_quantity}
              {staple.default_unit ? ` ${staple.default_unit}` : ''}
            </span>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <CategoryBadge category={staple.category} size="sm" />
            {groupMode !== 'purpose' && (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 dark:bg-stone-800">
                {groupLabel(staple.staple_group)}
              </span>
            )}
            <span className="muted px-1 py-0.5">{cadenceLabel(staple.cadence)}</span>
          </div>
        </div>
        <div className="flex min-w-36 items-center gap-1.5">
          {assignedStore && <StoreEmblem slug={assignedStore.chain_slug} name={assignedStore.name} size="xs" />}
          <select
            className="input w-auto px-2 py-1 text-xs"
            aria-label={`Store for ${staple.display_name}`}
            value={staple.default_store_id ?? ''}
            onChange={(event) => assignStore.mutate({ staple, storeId: event.target.value })}
          >
            <option value="">Unassigned</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn btn-secondary px-2.5 py-1.5"
          aria-label={`Edit ${staple.display_name}`}
          aria-expanded={editing}
          onClick={onToggleEdit}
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
      </div>
      {editing && (
        <InlineEditStapleForm staple={staple} stores={stores} editDrafts={editDrafts} onClose={onCloseEdit} />
      )}
    </li>
  )
}

export function StaplesPage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const pageTab = searchParams.get('tab') === 'routines' ? 'routines' : 'staples'
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [storeFilter, setStoreFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [activeOnly, setActiveOnly] = useState(false)
  const [showStarterPack, setShowStarterPack] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editDrafts = useRef(new Map<string, StapleFormDraft>())
  const [groupMode, setGroupMode] = useState<GroupMode>('purpose')
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())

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
      if (storeFilter !== 'all' && storeFilter !== 'unassigned' && staple.default_store_id !== storeFilter) return false
      if (activeOnly && !staple.is_active) return false
      if (search && !staple.display_name.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [staples.data, groupFilter, storeFilter, activeOnly, search])

  const existingCanonicals = useMemo(
    () => new Set((staples.data ?? []).map((s) => s.canonical_name)),
    [staples.data],
  )

  const sortedStores = useMemo(
    () =>
      [...(stores.data ?? [])].sort(
        (a, b) => Number(b.is_primary_curbside) - Number(a.is_primary_curbside) || a.sort_order - b.sort_order || a.name.localeCompare(b.name),
      ),
    [stores.data],
  )

  const sections = useMemo(() => {
    if (groupMode === 'purpose') {
      return GROUPS.map((group) => ({
        key: group.value,
        title: group.label,
        icon: null,
        items: filtered.filter((staple) => staple.staple_group === group.value),
      })).filter((section) => section.items.length > 0)
    }
    if (groupMode === 'store') {
      const assigned = sortedStores.map((store) => ({
        key: store.id,
        title: store.name,
        icon: <StoreEmblem slug={store.chain_slug} name={store.name} size="sm" />,
        items: filtered.filter((staple) => staple.default_store_id === store.id),
      }))
      const unassigned = filtered.filter((staple) => !staple.default_store_id)
      return [
        ...assigned.filter((section) => section.items.length > 0),
        ...(unassigned.length
          ? [{ key: 'unassigned', title: 'Unassigned', icon: null, items: unassigned }]
          : []),
      ]
    }
    return CATEGORY_ORDER.map((category) => ({
      key: category,
      title: categoryLabel(category),
      icon: <CategoryIcon category={category} className="size-5" />,
      items: filtered.filter((staple) => staple.category === category),
    })).filter((section) => section.items.length > 0)
  }, [filtered, groupMode, sortedStores])

  const activeCount = (staples.data ?? []).filter((staple) => staple.is_active).length
  const totalCount = (staples.data ?? []).length

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Staples</h1>
          <p className="muted mt-1 text-sm">
            Active weekly and biweekly staples are automatically merged into your Shopping List each week.
          </p>
        </div>
        <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
          {activeCount} active of {totalCount}
        </span>
      </div>

      <div className="mb-5 inline-flex rounded-full border border-stone-200 bg-white p-1 dark:border-stone-800 dark:bg-stone-900" role="tablist" aria-label="Staples sections">
        {([
          ['staples', 'Pantry Staples'],
          ['routines', 'Breakfasts & Lunches'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={pageTab === value}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
              pageTab === value
                ? 'bg-emerald-600 text-white'
                : 'text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800'
            }`}
            onClick={() => setSearchParams(value === 'routines' ? { tab: 'routines' } : {})}
          >
            {label}
          </button>
        ))}
      </div>

      {pageTab === 'routines' ? (
        <RoutinesManager />
      ) : (
        <>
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
                  : 'text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800'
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
          <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />
          Active only
        </label>
        <div className="ml-auto flex items-center gap-1 rounded-full border border-stone-200 p-1 dark:border-stone-800" aria-label="Group by">
          <span className="muted px-2 text-xs font-medium">Group by:</span>
          {(
            [
              ['purpose', 'Purpose'],
              ['store', 'Store'],
              ['category', 'Category'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={groupMode === mode}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                groupMode === mode
                  ? 'bg-emerald-600 text-white'
                  : 'text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800'
              }`}
              onClick={() => setGroupMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {sections.map((section) => {
          const collapsed = collapsedGroups.has(`${groupMode}:${section.key}`)
          const active = section.items.filter((staple) => staple.is_active).length
          return (
            <section key={`${groupMode}:${section.key}`} aria-label={section.title}>
              <button
                type="button"
                aria-expanded={!collapsed}
                className="mb-2 flex w-full items-center gap-2 text-left"
                onClick={() => toggleGroup(`${groupMode}:${section.key}`)}
              >
                {section.icon}
                <h2 className="text-lg font-semibold">{section.title}</h2>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                  {section.items.length} items · {active} active
                </span>
                <ChevronDown
                  className={`muted ml-auto size-4 transition-transform ${collapsed ? '-rotate-90' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {!collapsed && (
                <ul className="space-y-2">
                  {section.items.map((staple) => (
                    <StapleRow
                      key={staple.id}
                      staple={staple}
                      stores={stores.data ?? []}
                      editing={editingId === staple.id}
                      onToggleEdit={() => setEditingId(editingId === staple.id ? null : staple.id)}
                      onCloseEdit={() => setEditingId(null)}
                      groupMode={groupMode}
                      editDrafts={editDrafts}
                    />
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>

      {!filtered.length && (
        <div className="card mt-4 flex flex-col items-center gap-2 py-12 text-center">
          <p className="font-medium">
            {(staples.data ?? []).length ? 'No staples match your filters.' : 'No staples yet.'}
          </p>
          {!(staples.data ?? []).length && (
            <>
              <p className="muted text-sm">Start with the starter pack — common family staples in one tap.</p>
              <button type="button" className="btn btn-primary mt-1" onClick={() => setShowStarterPack(true)}>
                <Sparkles className="size-4" aria-hidden="true" />
                Open Starter Pack
              </button>
            </>
          )}
        </div>
      )}
        </>
      )}
    </div>
  )
}
