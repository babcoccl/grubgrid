import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ExternalLink,
  ShoppingCart,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'

type Item = Schemas['ShoppingListItemOut']

const CATEGORY_ORDER = ['produce', 'meat', 'dairy', 'bakery', 'frozen', 'pantry', 'household', 'other']
const CATEGORY_LABELS: Record<string, string> = {
  produce: 'Produce',
  meat: 'Meat & Seafood',
  dairy: 'Dairy & Eggs',
  bakery: 'Bakery',
  frozen: 'Frozen',
  pantry: 'Pantry',
  household: 'Household',
  other: 'Other',
}

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function toDateInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function currentSunday() {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  date.setDate(date.getDate() - date.getDay())
  return date
}

function addWeeks(weekStart: string, weeks: number) {
  const date = new Date(`${weekStart}T00:00:00`)
  date.setDate(date.getDate() + weeks * 7)
  return toDateInput(date)
}

function provenance(item: Item) {
  if (item.source_type === 'manual') return 'Added'
  if (item.source_type === 'staple') return 'Staple'
  return item.source_meal_titles.length ? `For: ${item.source_meal_titles.join(', ')}` : 'Meals'
}

function ItemRow({
  item,
  listId,
  stores,
  invalidate,
}: {
  item: Item
  listId: string
  stores: Schemas['StoreOut'][]
  invalidate: () => void
}) {
  const patch = useMutation({
    mutationFn: async (body: Schemas['ShoppingItemUpdateRequest']) => {
      const { data, error } = await api.PATCH('/api/v1/shopping-lists/{list_id}/items/{item_id}', {
        params: { path: { list_id: listId, item_id: item.id } },
        body,
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidate,
  })
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE('/api/v1/shopping-lists/{list_id}/items/{item_id}', {
        params: { path: { list_id: listId, item_id: item.id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: invalidate,
  })
  const checked = item.status === 'in_cart' || item.status === 'purchased'
  const haveAtHome = item.status === 'have_at_home'

  return (
    <li className="flex flex-wrap items-center gap-2 py-2" data-testid={`item-${item.canonical_name}`}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={`Check off ${item.display_name}`}
        className={`flex size-6 shrink-0 items-center justify-center rounded-md border ${
          checked
            ? 'border-emerald-600 bg-emerald-600 text-white'
            : 'border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900'
        }`}
        onClick={() => patch.mutate({ status: checked ? 'needed' : 'purchased' })}
      >
        {checked && <Check className="size-4" aria-hidden="true" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`font-medium ${checked || haveAtHome ? 'text-zinc-400 line-through dark:text-zinc-500' : ''}`}
          >
            {item.display_name}
          </span>
          {item.quantity_display && (
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              {item.quantity_display}
            </span>
          )}
          {item.deal_badge && (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              {item.deal_badge}
            </span>
          )}
        </div>
        <p className="muted text-xs">{provenance(item)}</p>
      </div>
      <button
        type="button"
        aria-pressed={haveAtHome}
        className={`btn px-2 py-1 text-xs ${haveAtHome ? 'btn-primary opacity-70' : 'btn-secondary'}`}
        onClick={() => patch.mutate({ status: haveAtHome ? 'needed' : 'have_at_home' })}
      >
        {haveAtHome ? 'Have it ✓' : 'Have it'}
      </button>
      {item.store_search_url && (
        <a
          href={item.store_search_url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Search ${item.display_name} on ${item.store_name ?? 'store'}`}
          className="btn btn-secondary px-2 py-1 text-xs"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      )}
      <select
        className="input w-auto px-1.5 py-1 text-xs"
        aria-label={`Store for ${item.display_name}`}
        value={item.store_id ?? ''}
        onChange={(event) => patch.mutate({ store_id: event.target.value || null })}
      >
        <option value="">Unassigned</option>
        {stores.map((store) => (
          <option key={store.id} value={store.id}>
            {store.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        aria-label={`Delete ${item.display_name}`}
        className="btn btn-secondary px-2 py-1 text-xs text-red-600 dark:text-red-400"
        onClick={() => remove.mutate()}
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
      </button>
    </li>
  )
}

export function ShoppingPage() {
  const queryClient = useQueryClient()
  const [weekStart, setWeekStart] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('week_start'),
  )
  const [includeStaples, setIncludeStaples] = useState(true)
  const [includeAsNeeded, setIncludeAsNeeded] = useState(false)
  const [hideHaveAtHome, setHideHaveAtHome] = useState(false)
  const [hideDone, setHideDone] = useState(false)
  const [copied, setCopied] = useState(false)
  const [newName, setNewName] = useState('')
  const [newQuantity, setNewQuantity] = useState('')
  const [newUnit, setNewUnit] = useState('')
  const [newCategory, setNewCategory] = useState('other')
  const [newStoreId, setNewStoreId] = useState('')

  const listQuery = useQuery({
    queryKey: ['shopping-list', 'current', weekStart ?? 'household-current'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/shopping-lists/current', {
        params: { query: { week_start: weekStart ?? undefined } },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
  })
  const storesQuery = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
  const displayedWeek = listQuery.data?.week_start_date ?? weekStart ?? toDateInput(currentSunday())
  const mealPlanQuery = useQuery({
    queryKey: ['meal-plan', 'current', displayedWeek],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meal-plans/current', {
        params: { query: { week_start: displayedWeek } },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
    enabled: Boolean(displayedWeek),
  })
  const stores = storesQuery.data ?? []
  const shoppingList = listQuery.data?.shopping_list ?? null
  const hasMealPlan = Boolean(mealPlanQuery.data?.plan)

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['shopping-list'] })
  }

  const generate = useMutation({
    mutationFn: async (staplesOnly: boolean) => {
      const cadences: Schemas['ShoppingListGenerateRequest']['staple_cadences'] = includeAsNeeded
        ? ['weekly', 'biweekly', 'as_needed']
        : ['weekly', 'biweekly']
      const body: Schemas['ShoppingListGenerateRequest'] = {
        week_start_date: displayedWeek,
        include_staples: includeStaples || includeAsNeeded,
        include_optional_ingredients: true,
        staple_cadences: cadences,
        allow_staples_only: staplesOnly,
      }
      const { data, error } = await api.POST('/api/v1/shopping-lists/generate', { body })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidate,
  })

  const addItem = useMutation({
    mutationFn: async () => {
      if (!shoppingList) throw new Error('Build the list first.')
      const quantity = newQuantity.trim() ? Number(newQuantity) : null
      const body: Schemas['ShoppingItemCreateRequest'] = {
        display_name: newName.trim(),
        quantity: quantity !== null && Number.isFinite(quantity) ? quantity : null,
        unit: newUnit.trim() || null,
        category: newCategory,
        store_id: newStoreId || null,
      }
      const { data, error } = await api.POST('/api/v1/shopping-lists/{list_id}/items', {
        params: { path: { list_id: shoppingList.id } },
        body,
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      setNewName('')
      setNewQuantity('')
      setNewUnit('')
      await invalidate()
    },
  })

  const copyList = async (storeId?: string) => {
    if (!shoppingList) return
    const { data, error } = await api.GET('/api/v1/shopping-lists/{list_id}/export', {
      params: {
        path: { list_id: shoppingList.id },
        query: storeId ? { store_id: storeId } : {},
      },
    })
    if (error || !data) return
    const text = storeId
      ? ((data.results as { content?: string }[])[0]?.content ?? data.full_text)
      : data.full_text
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const visibleItems = useMemo(() => {
    const items = shoppingList?.items ?? []
    return items.filter((item) => {
      if (hideHaveAtHome && item.status === 'have_at_home') return false
      if (hideDone && (item.status === 'in_cart' || item.status === 'purchased')) return false
      return true
    })
  }, [shoppingList, hideHaveAtHome, hideDone])

  const storeGroups = useMemo(() => {
    const groups = new Map<string, { name: string; isPrimary: boolean; items: Item[] }>()
    for (const item of visibleItems) {
      const key = item.store_id ?? 'unassigned'
      if (!groups.has(key)) {
        groups.set(key, {
          name: item.store_name ?? 'Unassigned',
          isPrimary: item.is_primary_curbside,
          items: [],
        })
      }
      groups.get(key)!.items.push(item)
    }
    return [...groups.entries()]
      .map(([key, group]) => ({ key, ...group }))
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name))
  }, [visibleItems])

  const counts = shoppingList?.counts
  const error = listQuery.error ?? generate.error ?? addItem.error

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Weekly Shopping List</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary px-2.5 py-1.5"
            onClick={() => setWeekStart(addWeeks(displayedWeek, -1))}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            Prev
          </button>
          <span className="min-w-28 text-center text-sm font-medium">
            Week of{' '}
            {new Date(`${displayedWeek}T00:00:00`).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            })}
          </span>
          <button
            type="button"
            className="btn btn-secondary px-2.5 py-1.5"
            onClick={() => setWeekStart(addWeeks(displayedWeek, 1))}
          >
            Next
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          {shoppingList && (
            <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              {shoppingList.status}
            </span>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="error-banner mb-4">
          {error instanceof Error ? error.message : 'Something went wrong.'}
        </p>
      )}

      <section className="card mb-4" aria-label="List controls">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => generate.mutate(!hasMealPlan)}
            disabled={generate.isPending || mealPlanQuery.isPending}
          >
            <ShoppingCart className="size-4" aria-hidden="true" />
            {generate.isPending ? 'Building…' : shoppingList ? 'Sync List' : 'Build List'}
          </button>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={includeStaples}
              onChange={(event) => setIncludeStaples(event.target.checked)}
            />
            Include weekly & biweekly staples
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={includeAsNeeded}
              onChange={(event) => setIncludeAsNeeded(event.target.checked)}
            />
            Include as-needed staples
          </label>
          {shoppingList && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => copyList()}
            >
              <ClipboardCopy className="size-4" aria-hidden="true" />
              {copied ? 'Copied!' : 'Copy List'}
            </button>
          )}
        </div>
      </section>

      {!shoppingList && !listQuery.isPending && !mealPlanQuery.isPending && (
        <section className="card flex flex-col items-center gap-3 py-12 text-center">
          <ShoppingCart className="size-8 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          {hasMealPlan ? (
            <>
              <p className="font-medium">Build this week&apos;s shopping list from your meal plan</p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={generate.isPending}
                onClick={() => generate.mutate(false)}
              >
                Build List
              </button>
            </>
          ) : (
            <>
              <p className="font-medium">No meal plan for this week yet</p>
              <p className="muted text-sm">
                Build a staples-only list now, or plan dinners first for a full weekly list.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Link to="/" className="btn btn-primary">
                  Plan My Week
                </Link>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate(true)}
                >
                  Build Staples-Only List
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {shoppingList && counts && (
        <>
          <section className="card mb-4" aria-label="Progress and filters">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span>
                <strong>{counts.needed}</strong> to buy
              </span>
              <span>
                <strong>{counts.have_at_home}</strong> have at home
              </span>
              <span>
                <strong>{counts.in_cart + counts.purchased}</strong> in cart / done
              </span>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={hideHaveAtHome}
                  onChange={(event) => setHideHaveAtHome(event.target.checked)}
                />
                Hide &apos;Have at Home&apos;
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={hideDone}
                  onChange={(event) => setHideDone(event.target.checked)}
                />
                Hide Done
              </label>
            </div>
          </section>

          <section className="card mb-4" aria-label="Quick add item">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (newName.trim()) addItem.mutate()
              }}
            >
              <input
                className="input min-w-40 flex-1"
                placeholder="Item name"
                aria-label="Item name"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
              <input
                className="input w-20"
                placeholder="Qty"
                aria-label="Quantity"
                value={newQuantity}
                onChange={(event) => setNewQuantity(event.target.value)}
              />
              <input
                className="input w-20"
                placeholder="Unit"
                aria-label="Unit"
                value={newUnit}
                onChange={(event) => setNewUnit(event.target.value)}
              />
              <select
                className="input w-auto"
                aria-label="Category"
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
              >
                {CATEGORY_ORDER.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
              <select
                className="input w-auto"
                aria-label="Store"
                value={newStoreId}
                onChange={(event) => setNewStoreId(event.target.value)}
              >
                <option value="">Any store</option>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn btn-primary" disabled={addItem.isPending || !newName.trim()}>
                Add Item
              </button>
            </form>
          </section>

          {storeGroups.map((group) => {
            const neededCount = group.items.filter((item) => item.status === 'needed').length
            const byCategory = CATEGORY_ORDER.map((category) => ({
              category,
              items: group.items.filter((item) => item.category === category),
            })).filter((entry) => entry.items.length > 0)
            const extras = group.items.filter((item) => !CATEGORY_ORDER.includes(item.category))
            if (extras.length) byCategory.push({ category: 'other', items: extras })
            return (
              <section key={group.key} className="card mb-4" aria-label={`${group.name} items`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">
                    {group.name}{' '}
                    <span className="muted text-sm font-normal">({neededCount} needed)</span>
                  </h2>
                  {group.key !== 'unassigned' && (
                    <button
                      type="button"
                      className="btn btn-secondary px-2.5 py-1.5 text-sm"
                      onClick={() => copyList(group.key)}
                    >
                      <ClipboardCopy className="size-4" aria-hidden="true" />
                      {copied ? 'Copied!' : 'Copy Store List'}
                    </button>
                  )}
                </div>
                {byCategory.map((entry) => (
                  <div key={entry.category}>
                    <h3 className="muted mt-3 text-xs font-semibold uppercase tracking-wide">
                      {CATEGORY_LABELS[entry.category] ?? entry.category}
                    </h3>
                    <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                      {entry.items.map((item) => (
                        <ItemRow
                          key={item.id}
                          item={item}
                          listId={shoppingList.id}
                          stores={stores}
                          invalidate={() => void invalidate()}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )
          })}
        </>
      )}
    </>
  )
}
