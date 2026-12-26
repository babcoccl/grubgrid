import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Pencil, Plus, SearchX, Sparkles, Sprout, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { CategoryBadge, CategoryIcon } from '../components/CategoryBadge'
import { EmptyStateCard } from '../components/EmptyStateCard'
import { GlidingTabs, glidingTabClass } from '../components/GlidingTabs'
import { RoutinesManager } from '../components/RoutinesManager'
import { StoreEmblem } from '../components/StoreEmblem'
import { CATEGORY_ORDER, categoryLabel } from '../lib/categories'
import { parseOptionalQuantity } from '../utils/numberValidation'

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

const PANTRY_GROUPS = [
  { value: 'oils_vinegars', label: 'Oils & Vinegars' },
  { value: 'spices', label: 'Spices & Seasonings' },
  { value: 'condiments', label: 'Sauces & Condiments' },
  { value: 'baking_dry', label: 'Baking & Dry Goods' },
] as const

type StockMode = 'buy_regularly' | 'always_on_hand'

type GroupMode = 'store' | 'category'

function useStapleMutations() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staples'] })

  const addToList = useMutation({
    mutationFn: (staple: Staple) =>
      api.POST('/api/v1/staples/{staple_id}/add-to-list', {
        params: { path: { staple_id: staple.id } },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      await queryClient.invalidateQueries({ queryKey: ['shopping-list'] })
    },
  })
  const deactivate = useMutation({
    mutationFn: (staple: Staple) =>
      api.PATCH('/api/v1/staples/{staple_id}', {
        params: { path: { staple_id: staple.id } },
        body: { is_active: false, clear_default_store: false, clear_preferred_product_url: false },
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
  return { addToList, deactivate, assignStore, remove }
}

function StarterPackDrawer({
  existing,
  stockMode,
  onClose,
}: {
  existing: Set<string>
  stockMode: StockMode
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const starterPack = useQuery({
    queryKey: ['starter-pack', stockMode],
    queryFn: async () =>
      (
        await api.GET('/api/v1/staples/starter-pack', {
          params: { query: { stock_mode: stockMode } },
        })
      ).data ?? [],
  })
  const groups = stockMode === 'always_on_hand' ? PANTRY_GROUPS : GROUPS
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
          stock_mode: item.stock_mode,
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

  const selectAll = () =>
    setSelected(
      new Set(
        (starterPack.data ?? [])
          .filter((item) => item.stock_mode === stockMode && !existing.has(item.display_name.toLowerCase()))
          .map((item) => item.display_name),
      ),
    )

  return (
    <div className="mt-4 rounded-2xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-800 dark:bg-stone-950/50" role="dialog" aria-label="Starter pack">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">
          {stockMode === 'always_on_hand' ? 'Quick-Pick Pantry Basics' : 'Quick-Pick Starter Staples'}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close starter pack" className="btn px-2">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {groups.map((group) => (
        <div key={group.value} className="mb-4">
          <h3 className="mb-2 text-sm font-medium">{group.label}</h3>
          <div className="flex flex-wrap gap-2">
            {(starterPack.data ?? [])
              .filter((item: StaplePreset) => item.staple_group === group.value && item.stock_mode === stockMode)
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
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={addSelected.isPending || !selected.size}
          onClick={() => addSelected.mutate()}
        >
          Add {selected.size ? `${selected.size} ` : ''}selected staples
        </button>
        <button type="button" className="btn btn-secondary" onClick={selectAll}>
          {stockMode === 'always_on_hand' ? 'Select all basics' : 'Select all'}
        </button>
      </div>
    </div>
  )
}

type StapleFormDraft = {
  display_name: string
  default_quantity: string
  default_unit: string
  category: NonNullable<StapleUpdate['category']>
  stock_mode: StockMode
  default_store_id: string
  store_dirty: boolean
  preferred_product_url: string
  product_url_dirty: boolean
}

type EditDrafts = { current: Map<string, StapleFormDraft> }

function blankStapleDraft(staple: Staple): StapleFormDraft {
  return {
    display_name: staple.display_name,
    default_quantity: staple.default_quantity?.toString() ?? '',
    default_unit: staple.default_unit ?? '',
    category: staple.category as NonNullable<StapleUpdate['category']>,
    stock_mode: staple.stock_mode as StockMode,
    default_store_id: staple.default_store_id ?? '',
    store_dirty: false,
    preferred_product_url: staple.preferred_product_url ?? '',
    product_url_dirty: false,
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
  const quantityValidation = parseOptionalQuantity(form.default_quantity, {
    allowFractions: true,
    allowZero: true,
  })
  const save = useMutation({
    mutationFn: async () => {
      if (!quantityValidation.ok) throw new Error(quantityValidation.error)
      const savedQuantity = staple.default_quantity?.toString() ?? ''
      const quantityChanged = form.default_quantity.trim() !== savedQuantity
      const { error } = await api.PATCH('/api/v1/staples/{staple_id}', {
        params: { path: { staple_id: staple.id } },
        body: {
          display_name: form.display_name,
          default_unit: form.default_unit || null,
          category: form.category,
          stock_mode: form.stock_mode,
          clear_preferred_product_url: form.product_url_dirty && !form.preferred_product_url.trim(),
          ...(form.product_url_dirty && form.preferred_product_url.trim()
            ? { preferred_product_url: form.preferred_product_url.trim() }
            : {}),
          ...(quantityChanged ? { default_quantity: quantityValidation.ok ? quantityValidation.value : null } : {}),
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
        if (quantityValidation.ok) save.mutate()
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
          aria-invalid={!quantityValidation.ok}
          aria-describedby={!quantityValidation.ok ? `staple-${staple.id}-quantity-error` : undefined}
          value={form.default_quantity}
          onChange={(e) => setForm({ ...form, default_quantity: e.target.value })}
        />
        {!quantityValidation.ok && (
          <span id={`staple-${staple.id}-quantity-error`} role="alert" className="mt-1 block text-sm text-red-700 dark:text-red-300">
            {quantityValidation.error}
          </span>
        )}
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
        Stock mode
        <select
          className="input mt-1"
          value={form.stock_mode}
          onChange={(e) => setForm({ ...form, stock_mode: e.target.value as StockMode })}
        >
          <option value="buy_regularly">Buy regularly</option>
          <option value="always_on_hand">Always in pantry</option>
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
        Saved Product URL <span className="muted font-normal">(optional)</span>
        <input
          className="input mt-1"
          placeholder="https://…"
          value={form.preferred_product_url}
          onChange={(e) => setForm({ ...form, preferred_product_url: e.target.value, product_url_dirty: true })}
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
        <button type="submit" className="btn btn-primary" disabled={save.isPending || !quantityValidation.ok}>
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
  editDrafts,
}: {
  staple: Staple
  stores: Store[]
  editing: boolean
  onToggleEdit: () => void
  onCloseEdit: () => void
  editDrafts: EditDrafts
}) {
  const { addToList, deactivate, assignStore, remove } = useStapleMutations()
  const assignedStore = stores.find((store) => store.id === staple.default_store_id)

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        {staple.is_active ? (
          <button
            type="button"
            aria-label={`${staple.display_name} is on the next list; click to remove`}
            aria-pressed="true"
            title="On the next shopping list — click to remove"
            onClick={() => deactivate.mutate(staple)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            ✓ On Next List
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Add ${staple.display_name} to shopping list`}
            disabled={addToList.isPending}
            onClick={() => addToList.mutate(staple)}
            className="btn btn-primary shrink-0 px-2.5 py-1.5 text-xs"
          >
            + Add to List
          </button>
        )}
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
          </div>
        </div>
        <div className="flex min-w-36 items-center gap-1.5">
          {assignedStore && <StoreEmblem slug={assignedStore.chain_slug} name={assignedStore.name} logoUrl={assignedStore.logo_url} size="xs" />}
          <select
            className="input min-h-10 w-auto max-w-full rounded-full bg-stone-50 px-3 py-1 text-base sm:text-xs dark:border-stone-600 dark:bg-stone-800"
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
  const [storeFilter, setStoreFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [activeOnly, setActiveOnly] = useState(false)
  const [showStarterPack, setShowStarterPack] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editDrafts = useRef(new Map<string, StapleFormDraft>())
  const [groupMode, setGroupMode] = useState<GroupMode>('category')
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [stockMode, setStockMode] = useState<StockMode>('buy_regularly')

  const [quickName, setQuickName] = useState('')
  const [quickQuantity, setQuickQuantity] = useState('')
  const [quickStore, setQuickStore] = useState('')
  const [quickError, setQuickError] = useState<string | null>(null)

  const staples = useQuery({
    queryKey: ['staples'],
    queryFn: async () => (await api.GET('/api/v1/staples')).data ?? [],
  })
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })

  const quickQuantityValidation = parseOptionalQuantity(quickQuantity, {
    allowFractions: true,
    allowZero: true,
  })

  const quickAdd = useMutation({
    mutationFn: async () => {
      if (!quickQuantityValidation.ok) throw new Error(quickQuantityValidation.error)
      const { error } = await api.POST('/api/v1/staples', {
        body: {
          display_name: quickName.trim(),
          staple_group: 'pantry_core',
          cadence: stockMode === 'always_on_hand' ? 'as_needed' : 'weekly',
          stock_mode: stockMode,
          default_store_id: quickStore || null,
          is_active: true,
          category: 'other',
          ...(quickQuantity.trim() && quickQuantityValidation.ok ? { default_quantity: quickQuantityValidation.value } : {}),
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setQuickName('')
      setQuickQuantity('')
      setQuickError(null)
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
    },
    onError: (err) => setQuickError(err.message),
  })

  const submitQuickAdd = (event: FormEvent) => {
    event.preventDefault()
    if (!quickName.trim() || !quickQuantityValidation.ok) return
    quickAdd.mutate()
  }

  const filtered = useMemo(() => {
    return (staples.data ?? []).filter((staple) => {
      if (staple.stock_mode !== stockMode) return false
      if (storeFilter === 'unassigned' && staple.default_store_id !== null) return false
      if (storeFilter !== 'all' && storeFilter !== 'unassigned' && staple.default_store_id !== storeFilter) return false
      if (activeOnly && !staple.is_active) return false
      if (search && !staple.display_name.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [staples.data, storeFilter, activeOnly, search, stockMode])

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
    if (groupMode === 'store') {
      const assigned = sortedStores.map((store) => ({
        key: store.id,
        title: store.name,
        icon: <StoreEmblem slug={store.chain_slug} name={store.name} logoUrl={store.logo_url} size="sm" />,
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

  const hasFilters = storeFilter !== 'all' || search !== '' || activeOnly
  const clearFilters = () => {
    setStoreFilter('all')
    setSearch('')
    setActiveOnly(false)
  }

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
          <h1 className="font-editorial">Staples</h1>
          <p className="muted mt-1 text-sm">
            Active weekly and biweekly staples are automatically merged into your Shopping List each week.
          </p>
        </div>
        <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-medium tabular-meta text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
          {activeCount} active of {totalCount}
        </span>
      </div>

      <div className="mb-3 inline-flex rounded-full border border-stone-200 bg-white p-1 dark:border-stone-800 dark:bg-stone-900" role="tablist" aria-label="Staples sections">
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
      <GlidingTabs
        activeKey={stockMode}
        role="tablist"
        aria-label="Stock mode"
        className="mb-4 flex w-fit gap-1 rounded-full bg-stone-100 p-1 dark:bg-stone-900"
      >
        {([
          ['buy_regularly', 'Buy Regularly'],
          ['always_on_hand', 'Always in Pantry'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={stockMode === value}
            data-active={stockMode === value}
            className={`min-h-10 rounded-full px-3.5 py-1 text-sm font-medium ${glidingTabClass(stockMode === value)}`}
            onClick={() => setStockMode(value)}
          >
            {label}
          </button>
        ))}
      </GlidingTabs>

      {stockMode === 'always_on_hand' && (
        <p className="muted mb-4 text-sm">
          Auto-marked &lsquo;Already Have It&rsquo; on your weekly shopping list so oils and spices don&rsquo;t clutter your cart.
        </p>
      )}

      <section className="card" aria-label="Quick add">
        <form onSubmit={submitQuickAdd} className="flex flex-wrap items-center gap-2">
          <input
            className="input min-w-48 flex-1"
            placeholder="Add a staple, e.g. Cheese sticks"
            aria-label="Staple name"
            value={quickName}
            onChange={(e) => setQuickName(e.target.value)}
          />
          <input
            className="input w-20"
            placeholder="Qty"
            aria-label="Quantity"
            inputMode="decimal"
            aria-invalid={!quickQuantityValidation.ok}
            value={quickQuantity}
            onChange={(e) => setQuickQuantity(e.target.value)}
          />
          <select
            className="input w-auto flex-1 sm:flex-none"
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
          <button type="submit" className="btn btn-primary min-h-11 sm:min-h-0" disabled={quickAdd.isPending || !quickQuantityValidation.ok}>
            <Plus className="size-4" aria-hidden="true" />
            Add
          </button>
        </form>
        {!quickQuantityValidation.ok && (
          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
            {quickQuantityValidation.error}
          </p>
        )}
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
          {stockMode === 'always_on_hand' ? 'Quick-pick pantry basics' : 'Quick-Pick Starter Staples'}
        </button>
        {showStarterPack && (
          <StarterPackDrawer existing={existingCanonicals} stockMode={stockMode} onClose={() => setShowStarterPack(false)} />
        )}
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-2">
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
          className="input w-40 flex-1 sm:flex-none"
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
              ['category', 'Category'],
              ['store', 'Store'],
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
                  {section.items.length} {section.items.length === 1 ? 'item' : 'items'} · {active} active
                </span>
                <ChevronDown
                  className={`muted ml-auto size-4 transition-transform ${collapsed ? '-rotate-90' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {!collapsed && (
                <ul className="card divide-y divide-stone-100 px-4 py-0 dark:divide-stone-800">
                  {section.items.map((staple) => (
                    <StapleRow
                      key={staple.id}
                      staple={staple}
                      stores={stores.data ?? []}
                      editing={editingId === staple.id}
                      onToggleEdit={() => setEditingId(editingId === staple.id ? null : staple.id)}
                      onCloseEdit={() => setEditingId(null)}
                      editDrafts={editDrafts}
                    />
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>

      {staples.isSuccess && !filtered.length && (
        hasFilters ? (
          <EmptyStateCard
            icon={SearchX}
            title="No staples match your filters"
            description="Clear the filters to see everything in this list again."
            primaryAction={<button type="button" className="btn btn-primary min-h-11" onClick={clearFilters}>Clear filters</button>}
          />
        ) : (
          <EmptyStateCard
            icon={Sprout}
            title={stockMode === 'always_on_hand' ? 'Stock your pantry list' : 'Never forget the regulars'}
            description={
              stockMode === 'always_on_hand'
                ? 'Add the oils, spices, and condiments you always keep so they stay off your shopping list.'
                : 'Add the staples your family buys most and they join your shopping list each week.'
            }
            primaryAction={
              <button type="button" className="btn btn-primary min-h-11" onClick={() => setShowStarterPack(true)}>
                <Sparkles className="size-4" aria-hidden="true" />
                Open Starter Pack
              </button>
            }
          />
        )
      )}
        </>
      )}
    </div>
  )
}
