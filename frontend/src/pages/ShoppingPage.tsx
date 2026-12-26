import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ExternalLink,
  Link as LinkIcon,
  RefreshCw,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { CategoryIcon } from '../components/CategoryBadge'
import { SmoothDisclosure } from '../components/SmoothDisclosure'
import { StoreCapabilityBadge } from '../components/StoreCapabilityBadge'
import { StoreEmblem } from '../components/StoreEmblem'
import { ProgressTrack, TactileCheckmark } from '../components/TactileCheckmark'
import { CATEGORY_ORDER, categoryLabel } from '../lib/categories'
import { parseOptionalQuantity } from '../utils/numberValidation'

type Item = Schemas['ShoppingListItemOut']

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
  const parts: string[] = []
  if (item.source_meal_titles.length) parts.push(`For: ${item.source_meal_titles.join(', ')}`)
  if ((item.source_routine_titles ?? []).length) parts.push(`Routine: ${(item.source_routine_titles ?? []).join(', ')}`)
  if (parts.length) return parts.join(' · ')
  if (item.source_type === 'staple') return 'Staple'
  if (item.source_type === 'routine') return 'Routine'
  return 'Meals'
}

function titleCaseStatus(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1)
}

function groupByStore(items: Item[]) {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const key = item.store_id ?? 'unassigned'
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return groups
}

function isHandled(item: Item) {
  return item.status === 'in_cart' || item.status === 'purchased'
}

function ItemRow({
  item,
  listId,
  stores,
  primaryStore,
  invalidate,
  onDismissed,
  onCheckOff,
}: {
  item: Item
  listId: string
  stores: Schemas['StoreOut'][]
  primaryStore: Schemas['StoreOut'] | null
  invalidate: () => Promise<void>
  onDismissed: (item: Item) => void
  onCheckOff: (itemId: string, checkedOff: boolean) => void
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
  const [linkFormOpen, setLinkFormOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState(item.preferred_product_url ?? '')
  const [linkLabel, setLinkLabel] = useState(item.preferred_product_label ?? '')
  const saveLink = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST(
        '/api/v1/shopping-lists/{list_id}/items/{item_id}/product-link',
        {
          params: { path: { list_id: listId, item_id: item.id } },
          body: {
            preferred_product_url: linkUrl.trim(),
            product_label: linkLabel.trim() || null,
            mark_in_cart: false,
            save_to_household: true,
            save_to_staple: true,
          },
        },
      )
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      setLinkFormOpen(false)
      await invalidate()
    },
  })
  const removeLink = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.DELETE(
        '/api/v1/shopping-lists/{list_id}/items/{item_id}/product-link',
        {
          params: {
            path: { list_id: listId, item_id: item.id },
            query: { remove_from_household: true },
          },
        },
      )
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      setLinkFormOpen(false)
      setLinkUrl('')
      setLinkLabel('')
      await invalidate()
    },
  })
  const checked = isHandled(item)
  const detailsId = `shopping-item-details-${item.id}`
  const audibleDetails = [
    item.quantity_display,
    item.deal_badge,
    item.in_pantry ? 'In pantry' : null,
    provenance(item),
  ]
    .filter(Boolean)
    .join(', ')
  const dismissLabel =
    item.source_type === 'manual'
      ? `Remove ${item.display_name} from list`
      : `Dismiss ${item.display_name} (already at home)`
  const toggle = () => {
    onCheckOff(item.id, !checked)
    patch.mutate(
      { status: checked ? 'needed' : 'purchased' },
      { onError: () => onCheckOff(item.id, false) },
    )
  }
  const dismiss = () => {
    if (item.source_type === 'manual') {
      remove.mutate()
    } else {
      patch.mutate({ status: 'have_at_home' }, { onSuccess: () => onDismissed(item) })
    }
  }

  return (
    <li className="py-2" data-testid={`item-${item.canonical_name}`}>
      <div className="md:flex md:items-center md:justify-between md:gap-4">
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={`Check off ${item.display_name}`}
          aria-describedby={detailsId}
          className="group flex min-h-12 w-full min-w-0 items-start gap-2.5 rounded-xl px-1 py-2 text-left focus-visible:ring-2 focus-visible:ring-emerald-600/40 focus-visible:outline-none"
          onClick={toggle}
        >
          <TactileCheckmark checked={checked} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span
                className={`min-w-0 font-medium transition-colors duration-[var(--sg-duration-base)] [overflow-wrap:anywhere] ${
                  checked ? 'muted line-through' : ''
                }`}
              >
                {item.display_name}
              </span>
              {item.quantity_display && (
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                  {item.quantity_display}
                </span>
              )}
              {item.deal_badge && <span className="badge-deal">{item.deal_badge}</span>}
              {item.in_pantry && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                  In pantry
                </span>
              )}
            </span>
            <span className="muted mt-0.5 block min-w-0 text-xs [overflow-wrap:anywhere]">
              {provenance(item)}
            </span>
          </span>
          <span id={detailsId} className="sr-only">
            {audibleDetails}
          </span>
        </button>
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-8 sm:pl-9 md:mt-0 md:max-w-3/5 md:shrink-0 md:justify-end md:pl-0">
          {item.preferred_product_url && (
            <a
              href={item.preferred_product_url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open saved product for ${item.display_name}`}
              className="inline-flex min-h-10 max-w-full items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/45 dark:text-amber-300 dark:hover:bg-amber-950/75"
            >
              <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                ★ {item.preferred_product_label ?? 'Saved'}
              </span>
            </a>
          )}
          <button
            type="button"
            aria-expanded={linkFormOpen}
            aria-label={`Link saved product for ${item.display_name}`}
            className="btn min-h-10 px-2.5 py-1.5 text-xs text-stone-600 hover:text-emerald-700 dark:text-stone-300 dark:hover:text-emerald-300"
            onClick={() => {
              setLinkUrl(item.preferred_product_url ?? '')
              setLinkLabel(item.preferred_product_label ?? '')
              setLinkFormOpen((open) => !open)
            }}
          >
            <LinkIcon className="size-4" aria-hidden="true" />
            {item.preferred_product_url ? 'Edit link' : 'Save link'}
          </button>
          {primaryStore && item.store_id && item.store_id !== primaryStore.id && (
            <button
              type="button"
              aria-label={`Move ${item.display_name} to ${primaryStore.name}`}
              className="btn min-h-10 max-w-full px-2.5 py-1.5 text-left text-xs whitespace-normal text-stone-600 [overflow-wrap:anywhere] hover:text-emerald-700 dark:text-stone-300 dark:hover:text-emerald-300"
              onClick={() => patch.mutate({ store_id: primaryStore.id })}
            >
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
              Move to {primaryStore.name}
            </button>
          )}
          <select
            className="input min-h-10 w-full max-w-full px-2 py-1 text-base sm:w-auto sm:text-xs"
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
            aria-label={dismissLabel}
            disabled={remove.isPending || patch.isPending}
            className="btn min-h-10 px-2.5 py-1.5 text-xs text-stone-600 hover:text-red-600 dark:text-stone-300 dark:hover:text-red-400"
            onClick={dismiss}
          >
            {item.source_type === 'manual' ? (
              <>
                <Trash2 className="size-4" aria-hidden="true" />
                Remove
              </>
            ) : (
              <>
                <X className="size-4" aria-hidden="true" />
                Already have it
              </>
            )}
          </button>
        </div>
      </div>
      {linkFormOpen && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2 pl-8"
          onSubmit={(event) => {
            event.preventDefault()
            if (linkUrl.trim()) saveLink.mutate()
          }}
        >
          <input
            className="input min-w-52 flex-1 px-2 py-1 text-base sm:text-xs"
            placeholder="Product URL (https://...)"
            aria-label={`Product URL for ${item.display_name}`}
            value={linkUrl}
            onChange={(event) => setLinkUrl(event.target.value)}
          />
          <input
            className="input min-w-40 flex-1 px-2 py-1 text-base sm:text-xs"
            placeholder="Product name / size (optional)"
            aria-label={`Product label for ${item.display_name}`}
            value={linkLabel}
            onChange={(event) => setLinkLabel(event.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary px-2 py-1 text-xs"
            disabled={saveLink.isPending || !linkUrl.trim()}
          >
            Save for future weeks
          </button>
          {item.preferred_product_url && (
            <button
              type="button"
              className="btn btn-secondary px-2 py-1 text-xs text-red-600 dark:text-red-400"
              disabled={removeLink.isPending}
              onClick={() => removeLink.mutate()}
            >
              Remove link
            </button>
          )}
          {(saveLink.error ?? removeLink.error) && (
            <p role="alert" className="w-full text-xs text-red-600 dark:text-red-400">
              {((saveLink.error ?? removeLink.error) as Error).message}
            </p>
          )}
        </form>
      )}
    </li>
  )
}

function DismissedDrawer({
  items,
  listId,
  invalidate,
}: {
  items: Item[]
  listId: string
  invalidate: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const restore = useMutation({
    mutationFn: async (item: Item) => {
      const { data, error } = await api.PATCH('/api/v1/shopping-lists/{list_id}/items/{item_id}', {
        params: { path: { list_id: listId, item_id: item.id } },
        body: { status: 'needed' },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidate,
  })
  if (!items.length) return null
  return (
    <section className="card mb-4" aria-label="Already at home">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 py-2 text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <h2 className="text-sm font-semibold">Already at home ({items.length})</h2>
        <ChevronRight
          className={`muted ml-auto size-4 transition-transform ${open ? 'rotate-90 duration-[var(--sg-duration-base)]' : ''}`}
          aria-hidden="true"
        />
      </button>
      <SmoothDisclosure open={open}>
        <ul className="mt-2 divide-y divide-stone-100 dark:divide-stone-800">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 py-2" data-testid={`dismissed-${item.canonical_name}`}>
              <span className="muted min-w-0 flex-1 text-sm line-through [overflow-wrap:anywhere]">{item.display_name}</span>
              {item.in_pantry && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                  In pantry
                </span>
              )}
              <button
                type="button"
                className="btn btn-secondary min-h-10 px-3 py-1.5 text-xs"
                aria-label={`Restore ${item.display_name}`}
                disabled={restore.isPending}
                onClick={() => restore.mutate(item)}
              >
                Restore
              </button>
            </li>
          ))}
        </ul>
      </SmoothDisclosure>
    </section>
  )
}

function UndoSnackbar({
  item,
  listId,
  invalidate,
  onClose,
}: {
  item: Item
  listId: string
  invalidate: () => Promise<void>
  onClose: () => void
}) {
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    const timeout = window.setTimeout(() => setClosing(true), 8000)
    return () => window.clearTimeout(timeout)
  }, [])
  useEffect(() => {
    if (!closing) return
    const timeout = window.setTimeout(onClose, 120)
    return () => window.clearTimeout(timeout)
  }, [closing, onClose])
  const restore = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.PATCH('/api/v1/shopping-lists/{list_id}/items/{item_id}', {
        params: { path: { list_id: listId, item_id: item.id } },
        body: { status: 'needed' },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      await invalidate()
      setClosing(true)
    },
  })

  return (
    <div
      role="status"
      aria-live="polite"
      inert={closing}
      className={`${closing ? 'sg-toast-exit' : 'sg-reveal-up [--sg-reveal-y:8px]'} surface-floating fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200 p-3 text-sm shadow-xl md:left-auto md:right-6 md:bottom-6 md:w-96 dark:border-stone-700`}
    >
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        Moved &quot;{item.display_name}&quot; to Already at home.
      </p>
      <button
        type="button"
        className="btn btn-primary min-h-10 px-3 py-1.5 font-semibold"
        disabled={restore.isPending}
        onClick={() => restore.mutate()}
      >
        Undo
      </button>
      <button
        type="button"
        aria-label="Dismiss undo message"
        className="btn min-h-10 px-2.5 py-1.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-white"
        onClick={() => setClosing(true)}
      >
        ×
      </button>
      {restore.error && (
        <p role="alert" className="w-full text-xs text-red-700 dark:text-red-300">
          {restore.error.message}
        </p>
      )}
    </div>
  )
}

function StoreCartAction({
  listId,
  store,
  neededCount,
}: {
  listId: string
  store: Schemas['StoreOut']
  neededCount: number
}) {
  const createLink = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST(
        '/api/v1/shopping-lists/{list_id}/digital-cart-link',
        {
          params: { path: { list_id: listId } },
          body: { store_id: store.id, include_in_cart: false, force_refresh: false },
        },
      )
      if (!data) throw new Error(errorMessage(error))
      return data
    },
  })

  if (store.cart_integration_type !== 'instacart_idp' || !store.cart_integration_enabled) {
    return null
  }
  if (!store.digital_cart_server_configured) {
    return (
      <span
        className="rounded-full border border-stone-300 px-2.5 py-1.5 text-xs font-medium text-stone-600 dark:border-stone-700 dark:text-stone-400"
        title="Requires INSTACART_API_KEY on server to send lists."
      >
        Digital Cart Ready (Configure INSTACART_API_KEY)
      </span>
    )
  }
  const hasLink = Boolean(createLink.data)
  let buttonLabel = hasLink ? 'Update Instacart Cart' : 'Add to Instacart Cart'
  if (createLink.isPending) buttonLabel = hasLink ? 'Updating…' : 'Creating…'
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="flex flex-wrap items-center justify-end gap-2">
        {createLink.data && (
          <a
            href={createLink.data.cart_url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary px-2.5 py-1.5 text-sm"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            Cart link ready — Open Instacart
          </a>
        )}
        <button
          type="button"
          className={`btn ${hasLink ? 'btn-secondary' : 'btn-primary'} px-2.5 py-1.5 text-sm`}
          disabled={neededCount === 0 || createLink.isPending}
          onClick={() => createLink.mutate()}
        >
          <ShoppingCart className="size-4" aria-hidden="true" />
          {buttonLabel}
        </button>
      </span>
      {createLink.error && (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {createLink.error.message}
        </span>
      )}
    </span>
  )
}

export function ShoppingPage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const weekStart = searchParams.get('week_start')
  const [filterText, setFilterText] = useState('')
  const [hideDone, setHideDone] = useState(false)
  const [copied, setCopied] = useState(false)
  const [undoItem, setUndoItem] = useState<Item | null>(null)
  const [addOpen, setAddOpen] = useState<boolean | null>(null)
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
    refetchInterval: (query) =>
      (query.state.data?.pending_enrichment_count ?? 0) > 0 ? 2000 : false,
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
  const stores = useMemo(() => storesQuery.data ?? [], [storesQuery.data])
  const shoppingList = listQuery.data?.shopping_list ?? null
  const pendingEnrichmentCount = listQuery.data?.pending_enrichment_count ?? 0
  const failedEnrichmentCount = listQuery.data?.failed_enrichment_count ?? 0
  const recipePreparationIncomplete = pendingEnrichmentCount + failedEnrichmentCount > 0
  const hasMealPlan = Boolean(mealPlanQuery.data?.plan)

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['shopping-list'] })
  }

  const closeUndo = useCallback(() => setUndoItem(null), [])

  const generate = useMutation({
    mutationFn: async (staplesOnly: boolean) => {
      const body: Schemas['ShoppingListGenerateRequest'] = {
        week_start_date: displayedWeek,
        include_staples: true,
        include_routines: true,
        include_optional_ingredients: true,
        staple_cadences: ['weekly', 'biweekly', 'as_needed'],
        allow_staples_only: staplesOnly,
      }
      const { data, error } = await api.POST('/api/v1/shopping-lists/generate', { body })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidate,
  })

  const newQuantityValidation = parseOptionalQuantity(newQuantity, {
    allowFractions: true,
    allowZero: false,
  })

  const addItem = useMutation({
    mutationFn: async () => {
      if (!shoppingList) throw new Error('Build the list first.')
      if (!newQuantityValidation.ok) throw new Error(newQuantityValidation.error)
      const body: Schemas['ShoppingItemCreateRequest'] = {
        display_name: newName.trim(),
        quantity: newQuantityValidation.value,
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
      setAddOpen(true)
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

  const primaryStore = useMemo(
    () => stores.find((store) => store.is_primary_curbside) ?? null,
    [stores],
  )

  const moveAllToPrimary = useMutation({
    mutationFn: async (fromStoreId: string) => {
      if (!shoppingList || !primaryStore) throw new Error('No primary store configured.')
      const { data, error } = await api.POST(
        '/api/v1/shopping-lists/{list_id}/move-store-items',
        {
          params: { path: { list_id: shoppingList.id } },
          body: {
            from_store_id: fromStoreId,
            to_store_id: primaryStore.id,
            statuses: ['needed', 'in_cart'],
          },
        },
      )
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidate,
  })

  const dismissedItems = useMemo(
    () => (shoppingList?.items ?? []).filter((item) => item.status === 'have_at_home'),
    [shoppingList],
  )

  const eligibleItems = useMemo(
    () => (shoppingList?.items ?? []).filter((item) => item.status !== 'have_at_home'),
    [shoppingList],
  )

  const storeGroups = useMemo(() => {
    const needle = filterText.trim().toLowerCase()
    const isVisible = (item: Item) => {
      if (hideDone && isHandled(item)) return false
      if (!needle) return true
      const haystack = [
        item.display_name,
        categoryLabel(item.category),
        item.store_name ?? '',
        ...item.source_meal_titles,
        ...(item.source_routine_titles ?? []),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    }
    return [...groupByStore(eligibleItems)]
      .map(([key, all]) => ({
        key,
        name: all[0]!.store_name ?? 'Unassigned',
        slug: all[0]!.store_slug,
        isPrimary: all[0]!.is_primary_curbside,
        total: all.length,
        handled: all.filter(isHandled).length,
        // The export omits purchased items, so an empty one would wipe the clipboard.
        exportable: all.some((item) => item.status !== 'purchased'),
        items: all.filter(isVisible),
      }))
      // Without a search, a store finished under Hide Done keeps its header and completion cue.
      .filter((group) => group.items.length > 0 || !needle)
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name))
  }, [eligibleItems, hideDone, filterText])

  const previousNeeded = useRef(new Map<string, number>())
  const checkedOffIds = useRef(new Set<string>())
  const trackCheckOff = (itemId: string, checkedOff: boolean) => {
    if (checkedOff) checkedOffIds.current.add(itemId)
    else checkedOffIds.current.delete(itemId)
  }
  const listId = shoppingList?.id
  // Pulse once when this shopper's own check-off empties a store, never for loads, refetches or filters.
  useEffect(() => {
    for (const [key, items] of groupByStore(eligibleItems)) {
      const needed = items.filter((item) => !isHandled(item)).length
      const mapKey = `${listId}:${key}`
      const checkedHere = items.filter((item) => isHandled(item) && checkedOffIds.current.delete(item.id))
      if (needed === 0 && (previousNeeded.current.get(mapKey) ?? 0) > 0 && checkedHere.length > 0) {
        document.getElementById(`store-emblem-${key}`)?.classList.add('sg-emblem-pulse')
      }
      previousNeeded.current.set(mapKey, needed)
    }
  }, [eligibleItems, listId])

  const handledCount = eligibleItems.filter(isHandled).length
  const addFormOpen = addOpen ?? shoppingList?.items.length === 0
  const error = listQuery.error ?? generate.error ?? addItem.error
  const setWeek = (week: string) => setSearchParams({ week_start: week })

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-editorial">Shopping List</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/deals"
            className="btn min-h-10 px-2 py-1.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
          >
            Browse weekly Deals →
          </Link>
          <button
            type="button"
            className="btn btn-secondary px-2.5 py-1.5"
            onClick={() => setWeek(addWeeks(displayedWeek, -1))}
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
            onClick={() => setWeek(addWeeks(displayedWeek, 1))}
          >
            Next
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          {shoppingList && (
            <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
              {titleCaseStatus(shoppingList.status)}
            </span>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="error-banner mb-4">
          {error instanceof Error ? error.message : 'Something went wrong.'}
        </p>
      )}

      {pendingEnrichmentCount > 0 && (
        <div
          role="status"
          className="mb-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          {pendingEnrichmentCount} planned {pendingEnrichmentCount === 1 ? 'meal is' : 'meals are'} still
          preparing recipe ingredients. Wait for preparation to finish before refreshing the list.
        </div>
      )}

      {failedEnrichmentCount > 0 && (
        <div
          role="alert"
          className="mb-4 rounded-2xl border border-red-200 bg-red-50/80 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
        >
          {failedEnrichmentCount} planned {failedEnrichmentCount === 1 ? 'meal' : 'meals'} could not finish
          recipe preparation. Resolve or replace {failedEnrichmentCount === 1 ? 'it' : 'them'} before refreshing the list.
        </div>
      )}

      {!shoppingList && (
        <section className="card mb-4" aria-label="List controls">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex flex-col gap-0.5">
              <button
                type="button"
                className="btn btn-primary self-start"
                onClick={() => generate.mutate(!hasMealPlan)}
                disabled={generate.isPending || listQuery.isPending || mealPlanQuery.isPending || recipePreparationIncomplete}
              >
                <ShoppingCart className="size-4" aria-hidden="true" />
                {generate.isPending ? 'Building…' : 'Build List'}
              </button>
              <span className="muted text-xs">Pulls ingredients from this week&apos;s dinners, routines &amp; needed staples</span>
            </span>
          </div>
        </section>
      )}

      {!shoppingList && !listQuery.isPending && !mealPlanQuery.isPending && (
        <section className="card surface-cream flex flex-col items-center gap-3 py-12 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <ShoppingCart className="size-8" aria-hidden="true" />
          </span>
          {hasMealPlan ? (
            <>
              <p className="font-medium">Build this week&apos;s shopping list from your meal plan</p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={generate.isPending || recipePreparationIncomplete}
                onClick={() => generate.mutate(false)}
              >
                Build List
              </button>
            </>
          ) : (
            <>
              <p className="font-medium">No meal plan for this week yet</p>
              <p className="muted max-w-md text-sm">
                Build a staples-only list now, or plan dinners first for a full weekly list.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Link to="/" className="btn btn-primary">
                  Plan This Week&apos;s Dinners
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

      {shoppingList && (
        <>
          <section className="card mb-4 space-y-3 p-4" aria-label="Progress and filters">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p aria-live="polite" className="tabular-meta text-xl font-bold md:text-2xl">
                {handledCount} of {eligibleItems.length} handled · {dismissedItems.length} at home
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-secondary min-h-11"
                  aria-label="Refresh from This Week"
                  title="Pulls ingredients from this week's dinners, routines & needed staples"
                  onClick={() => generate.mutate(!hasMealPlan)}
                  disabled={generate.isPending || mealPlanQuery.isPending || recipePreparationIncomplete}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  {generate.isPending ? 'Building…' : 'Refresh'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary min-h-11"
                  aria-expanded={addFormOpen}
                  onClick={() => setAddOpen(!addFormOpen)}
                >
                  + Add item
                </button>
              </div>
            </div>
            <ProgressTrack value={handledCount} total={eligibleItems.length} label="Trip progress" />
            <div className="flex items-center gap-3 text-sm">
              <input
                type="search"
                className="input min-w-0 flex-1 md:max-w-xs"
                placeholder="Filter items, aisle, or recipe…"
                aria-label="Filter items, aisle, or recipe"
                value={filterText}
                onChange={(event) => setFilterText(event.target.value)}
              />
              <label className="flex min-h-11 shrink-0 items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={hideDone}
                  onChange={(event) => setHideDone(event.target.checked)}
                />
                Hide Done
              </label>
            </div>
          </section>

          {addFormOpen && (
            <section className="card mb-4" aria-label="Quick add item">
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (newName.trim() && newQuantityValidation.ok) addItem.mutate()
                }}
              >
                <input
                  className="input min-w-40 flex-1"
                  placeholder="Item name"
                  aria-label="Item name"
                  autoFocus={addOpen === true}
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                />
                <input
                  className="input w-20"
                  placeholder="Qty"
                  aria-label="Quantity"
                  inputMode="decimal"
                  aria-invalid={!newQuantityValidation.ok}
                  aria-describedby={!newQuantityValidation.ok ? 'shopping-quantity-error' : undefined}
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
                      {categoryLabel(category)}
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
                <button type="submit" className="btn btn-primary" disabled={addItem.isPending || !newName.trim() || !newQuantityValidation.ok}>
                  Add Item
                </button>
              </form>
              {!newQuantityValidation.ok && (
                <p id="shopping-quantity-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                  {newQuantityValidation.error}
                </p>
              )}
            </section>
          )}

          {storeGroups.map((group) => {
            const neededCount = group.total - group.handled
            const byCategory = CATEGORY_ORDER.map((category) => ({
              category,
              items: group.items.filter((item) => item.category === category),
            })).filter((entry) => entry.items.length > 0)
            const extras = group.items.filter(
              (item) => !(CATEGORY_ORDER as readonly string[]).includes(item.category),
            )
            if (extras.length) byCategory.push({ category: 'other', items: extras })
            const storeDetails = stores.find((store) => store.id === group.key)
            return (
              <section key={group.key} className="card mb-4" aria-label={`${group.name} items`}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {group.key !== 'unassigned' && (
                      <span
                        id={`store-emblem-${group.key}`}
                        className="inline-flex shrink-0"
                        onAnimationEnd={(event) => event.currentTarget.classList.remove('sg-emblem-pulse')}
                      >
                        <StoreEmblem slug={group.slug} name={group.name} logoUrl={storeDetails?.logo_url} size="md" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{group.name}</span>
                        {group.isPrimary && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                            Primary curbside
                          </span>
                        )}
                        {storeDetails && (
                          <StoreCapabilityBadge
                            integrationType={storeDetails.cart_integration_type}
                            short
                          />
                        )}
                      </h2>
                      <p className="flex h-6 items-center text-sm">
                        {neededCount === 0 ? (
                          <span className="badge-deal">Store complete</span>
                        ) : (
                          <span className="muted tabular-meta">{group.handled} / {group.total}</span>
                        )}
                      </p>
                    </div>
                  </div>
                  <span className="flex flex-wrap items-center gap-2">
                    {storeDetails && (
                      <StoreCartAction
                        listId={shoppingList.id}
                        store={storeDetails}
                        neededCount={neededCount}
                      />
                    )}
                    {primaryStore &&
                      group.key !== 'unassigned' &&
                      group.key !== primaryStore.id && (
                        <button
                          type="button"
                          className="btn btn-secondary px-2.5 py-1.5 text-sm"
                          aria-label={`Move all to ${primaryStore.name}`}
                          disabled={moveAllToPrimary.isPending}
                          onClick={() => moveAllToPrimary.mutate(group.key)}
                        >
                          <ArrowRight className="size-4" aria-hidden="true" />
                          Move all to {primaryStore.name}
                        </button>
                      )}
                    {group.key !== 'unassigned' && (
                      <button
                        type="button"
                        className="btn btn-secondary px-2.5 py-1.5 text-sm"
                        disabled={!group.exportable}
                        onClick={() => copyList(group.key)}
                      >
                        <ClipboardCopy className="size-4" aria-hidden="true" />
                        {copied ? 'Copied!' : 'Copy Store List'}
                      </button>
                    )}
                  </span>
                </div>
                <ProgressTrack value={group.handled} total={group.total} label={`${group.name} progress`} />
                {byCategory.map((entry) => (
                  <div key={entry.category}>
                    <h3 className="muted mt-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide">
                      <CategoryIcon category={entry.category} className="size-3.5" />
                      {categoryLabel(entry.category)}
                    </h3>
                    <ul className="divide-y divide-stone-100 dark:divide-stone-800">
                      {entry.items.map((item) => (
                        <ItemRow
                          key={item.id}
                          item={item}
                          listId={shoppingList.id}
                          stores={stores}
                          primaryStore={primaryStore}
                          invalidate={invalidate}
                          onDismissed={setUndoItem}
                          onCheckOff={trackCheckOff}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )
          })}
          <DismissedDrawer items={dismissedItems} listId={shoppingList.id} invalidate={invalidate} />
          {undoItem && (
            <UndoSnackbar
              key={undoItem.id}
              item={undoItem}
              listId={shoppingList.id}
              invalidate={invalidate}
              onClose={closeUndo}
            />
          )}
        </>
      )}
    </>
  )
}
