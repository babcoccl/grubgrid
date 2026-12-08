import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileInput, Plus, RefreshCw, Star, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { CategoryBadge, CategoryIcon } from '../components/CategoryBadge'
import { StoreBadge, StoreEmblem } from '../components/StoreEmblem'
import { CATEGORY_ORDER, categoryLabel, getCategoryMeta } from '../lib/categories'

type Deal = Schemas['StoreDealOut']
type Store = Schemas['StoreOut']
type Category = (typeof CATEGORY_ORDER)[number]

const SOURCE_LABELS: Record<string, string> = {
  flipp: 'Flipp',
  manual_llm: 'AI Import',
  manual: 'Manual',
}

function weekLabel(weekStart: string) {
  const date = new Date(`${weekStart}T00:00:00`)
  return `Week of ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

function useStores() {
  return useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
}

function ImportTextModal({ stores, onClose }: { stores: Store[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [rawText, setRawText] = useState('')

  const importText = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/deals/import-text', {
        body: { store_id: storeId, raw_text: rawText },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['deals'] })
      onClose()
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    importText.mutate()
  }

  return (
    <div className="card" role="dialog" aria-label="Import flyer text">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Import Flyer Text</h2>
        <button type="button" onClick={onClose} aria-label="Close import" className="btn px-2">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <p className="muted mb-3 text-sm">
        Paste the weekly ad email or circular highlights and AI will extract the sale items.
      </p>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="import-store" className="label">
            Store
          </label>
          <select
            id="import-store"
            className="input"
            value={storeId}
            onChange={(event) => setStoreId(event.target.value)}
          >
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="import-text" className="label">
            Flyer text
          </label>
          <textarea
            id="import-text"
            className="input min-h-32"
            placeholder={'Chicken thighs $1.99/lb\nBroccoli crowns 2/$4.00\n...'}
            value={rawText}
            onChange={(event) => setRawText(event.target.value)}
            required
            minLength={5}
          />
        </div>
        {importText.error && (
          <p role="alert" className="error-banner">
            {importText.error.message}
          </p>
        )}
        <button
          type="submit"
          className="btn btn-primary self-start"
          disabled={importText.isPending || rawText.trim().length < 5}
        >
          {importText.isPending ? 'Extracting…' : 'Extract Deals'}
        </button>
      </form>
    </div>
  )
}

function QuickAddBar({ stores }: { stores: Store[] }) {
  const queryClient = useQueryClient()
  const [storeId, setStoreId] = useState('')
  const [itemName, setItemName] = useState('')
  const [price, setPrice] = useState('')
  const [category, setCategory] = useState<Category>('other')

  const add = useMutation({
    mutationFn: async () => {
      const targetStore = storeId || stores[0]?.id
      if (!targetStore) throw new Error('Add a store in Settings first.')
      const { error } = await api.POST('/api/v1/deals', {
        body: {
          store_id: targetStore,
          item_name: itemName,
          sale_price_text: price || 'On Sale',
          category,
          is_featured: false,
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setItemName('')
      setPrice('')
      await queryClient.invalidateQueries({ queryKey: ['deals'] })
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    add.mutate()
  }

  return (
    <form onSubmit={submit} className="card flex flex-wrap items-end gap-2" aria-label="Quick add deal">
      <div className="w-full sm:w-auto">
        <label htmlFor="qa-store" className="label">
          Store
        </label>
        <select
          id="qa-store"
          className="input"
          value={storeId || stores[0]?.id || ''}
          onChange={(event) => setStoreId(event.target.value)}
        >
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-40 flex-1">
        <label htmlFor="qa-item" className="label">
          Item
        </label>
        <input
          id="qa-item"
          className="input"
          placeholder="e.g. Chicken thighs"
          value={itemName}
          onChange={(event) => setItemName(event.target.value)}
          required
        />
      </div>
      <div className="w-28">
        <label htmlFor="qa-price" className="label">
          Price
        </label>
        <input
          id="qa-price"
          className="input"
          placeholder="$1.99/lb"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
      </div>
      <div>
        <label htmlFor="qa-category" className="label">
          Category
        </label>
        <select
          id="qa-category"
          className="input"
          value={category}
          onChange={(event) => setCategory(event.target.value as Category)}
        >
          {CATEGORY_ORDER.map((cat) => (
            <option key={cat} value={cat}>
              {categoryLabel(cat)}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn btn-primary" disabled={add.isPending || !itemName.trim()}>
        Add Deal
      </button>
      {add.error && (
        <p role="alert" className="error-banner w-full">
          {add.error.message}
        </p>
      )}
    </form>
  )
}

function DealMedia({ deal }: { deal: Deal }) {
  const [imgError, setImgError] = useState(false)
  const meta = getCategoryMeta(deal.category)
  return (
    <div className="relative h-36 overflow-hidden rounded-t-2xl border-b border-stone-200/80 dark:border-stone-800">
      {deal.image_url && !imgError ? (
        <img
          src={deal.image_url}
          alt={deal.item_name}
          loading="lazy"
          onError={() => setImgError(true)}
          className="h-full w-full bg-white object-contain p-3"
        />
      ) : (
        <div className={`flex h-full w-full flex-col items-center justify-center gap-2 ${meta.tileClass}`}>
          <span className="flex size-14 items-center justify-center rounded-full bg-white/75 text-stone-700 shadow-xs dark:bg-stone-950/45 dark:text-stone-100">
            <CategoryIcon category={deal.category} className="size-8" />
          </span>
          <span className="text-xs font-medium text-stone-600 dark:text-stone-300">{categoryLabel(deal.category)}</span>
        </div>
      )}
      <div className="absolute top-2 left-2 shadow-xs">
        <StoreBadge slug={deal.store_slug} name={deal.store_name} size="sm" />
      </div>
    </div>
  )
}

function DealCard({ deal }: { deal: Deal }) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['deals'] })

  const toggleStar = useMutation({
    mutationFn: () =>
      api.PATCH('/api/v1/deals/{deal_id}', {
        params: { path: { deal_id: deal.id } },
        body: { is_featured: !deal.is_featured, clear_valid_through: false },
      }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: () => api.DELETE('/api/v1/deals/{deal_id}', { params: { path: { deal_id: deal.id } } }),
    onSuccess: refresh,
  })

  const normalizedHint =
    deal.normalized_ingredient && deal.normalized_ingredient !== deal.item_name.toLowerCase()
      ? deal.normalized_ingredient
      : null

  return (
    <li className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs dark:border-stone-800 dark:bg-stone-900">
      <div className="relative">
        <DealMedia deal={deal} />
        <button
          type="button"
          aria-pressed={deal.is_featured}
          aria-label={deal.is_featured ? `Unstar ${deal.item_name}` : `Star ${deal.item_name}`}
          onClick={() => toggleStar.mutate()}
          className={`absolute top-2 right-2 flex size-9 items-center justify-center rounded-full bg-white/90 shadow-xs transition-colors dark:bg-stone-900/90 ${
            deal.is_featured
              ? 'text-amber-500 dark:text-amber-400'
              : 'text-stone-300 hover:text-amber-400 dark:text-stone-600'
          }`}
        >
          <Star className="size-5" aria-hidden="true" fill={deal.is_featured ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <span className="badge-deal self-start px-3 py-1 text-sm">{deal.sale_price_text}</span>
        <h3 className="mt-2 line-clamp-2 font-semibold text-stone-900 dark:text-stone-100">{deal.item_name}</h3>
        {normalizedHint && <span className="muted mt-0.5 text-xs">{normalizedHint}</span>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <CategoryBadge category={deal.category} size="sm" />
            {deal.valid_through && (
              <span className="muted text-xs">
                thru {new Date(`${deal.valid_through}T00:00:00`).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}
              </span>
            )}
            <span className="rounded-full border border-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-500 dark:border-stone-700 dark:text-stone-400">{SOURCE_LABELS[deal.source_adapter] ?? deal.source_adapter}</span>
          </div>
          <button
            type="button"
            aria-label={`Delete ${deal.item_name}`}
            onClick={() => remove.mutate()}
            className="btn shrink-0 px-1.5 text-stone-400 hover:text-red-600 dark:hover:text-red-400"
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  )
}

function GallerySkeleton() {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Loading deals">
      {Array.from({ length: 8 }, (_, index) => (
        <li key={index} className="overflow-hidden rounded-2xl border border-stone-200/90 dark:border-stone-800">
          <div className="skeleton-shimmer h-36 rounded-none" />
          <div className="space-y-3 p-4">
            <div className="skeleton-shimmer h-6 w-24 rounded-full" />
            <div className="skeleton-shimmer h-5 w-4/5" />
            <div className="skeleton-shimmer h-4 w-2/3" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function DealsPage() {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [storeFilter, setStoreFilter] = useState<string>('')
  const [categoryFilter, setCategoryFilter] = useState<string>('')
  const [search, setSearch] = useState('')
  const [starredOnly, setStarredOnly] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  const stores = useStores()

  const deals = useQuery({
    queryKey: ['deals', { store: storeFilter, category: categoryFilter, q: search, starred: starredOnly }],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/deals', {
        params: {
          query: {
            ...(storeFilter ? { store_id: storeFilter } : {}),
            ...(categoryFilter ? { category: categoryFilter as Category } : {}),
            ...(search.trim() ? { q: search.trim() } : {}),
            featured_only: starredOnly,
          },
        },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
  })

  const refresh = useMutation({
    mutationFn: async () => {
      setRefreshError(null)
      const { data, error, response } = await api.POST('/api/v1/deals/refresh', {
        body: { force: true, store_ids: null, week_start: null },
      })
      if (!data) {
        if (response.status === 400) throw new Error(errorMessage(error), { cause: 'setup' })
        throw new Error(errorMessage(error))
      }
      return data
    },
    onSuccess: async (data) => {
      setWarnings(data.warnings ?? [])
      await queryClient.invalidateQueries({ queryKey: ['deals'] })
    },
    onError: (error) => {
      setRefreshError(error.message)
    },
  })

  if (!session) return null
  const noZip = !session.household.zip_code
  const noFlyerStores = stores.data !== undefined && !stores.data.some((store) => store.supports_flyers)

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Weekly Store Deals</h1>
          {deals.data && (
            <p className="muted mt-1 text-sm">
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium dark:bg-stone-800">
                {weekLabel(deals.data.week_start_date)}
              </span>
              {deals.data.last_refreshed_at && (
                <span className="ml-2 text-xs">
                  Last refreshed {new Date(deals.data.last_refreshed_at).toLocaleString()}
                </span>
              )}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
          >
            <RefreshCw className={`size-4 ${refresh.isPending ? 'animate-spin' : ''}`} aria-hidden="true" />
            {refresh.isPending ? 'Refreshing…' : 'Refresh Flyers'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setImportOpen((open) => !open)}>
            <FileInput className="size-4" aria-hidden="true" />
            Import Flyer Text
          </button>
          {stores.data && (
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={quickAddOpen}
              disabled={stores.data.length === 0}
              title={stores.data.length === 0 ? 'Add a store in Settings first' : undefined}
              onClick={() => setQuickAddOpen((open) => !open)}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add Deal
            </button>
          )}
        </div>
      </header>

      {(noZip || noFlyerStores) && (
        <p role="status" className="error-banner border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
          {noZip
            ? 'Set your household ZIP code in Settings before refreshing flyers.'
            : 'Add at least one flyer-enabled store in Settings.'}{' '}
          <Link to="/settings" className="font-medium underline">
            Open Settings
          </Link>
        </p>
      )}
      {refreshError && !noZip && (
        <p role="alert" className="error-banner">
          {refreshError}
        </p>
      )}
      {warnings.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
          {warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      )}

      {importOpen && stores.data && <ImportTextModal stores={stores.data} onClose={() => setImportOpen(false)} />}
      {quickAddOpen && stores.data && <QuickAddBar stores={stores.data} />}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`rounded-full border px-3 py-1 text-sm font-medium ${
            !storeFilter
              ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'border-stone-300 text-stone-700 dark:border-stone-700 dark:text-stone-300'
          }`}
          onClick={() => setStoreFilter('')}
        >
          All Stores
        </button>
        {(stores.data ?? []).map((store) => (
          <button
            key={store.id}
            type="button"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm font-medium ${
              storeFilter === store.id
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'border-stone-300 text-stone-700 dark:border-stone-700 dark:text-stone-300'
            }`}
            onClick={() => setStoreFilter(storeFilter === store.id ? '' : store.id)}
          >
            <StoreEmblem slug={store.chain_slug} name={store.name} size="xs" />
            {store.name}
          </button>
        ))}
        <select
          aria-label="Filter by category"
          className="input w-auto"
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.target.value)}
        >
          <option value="">All categories</option>
          {CATEGORY_ORDER.map((cat) => (
            <option key={cat} value={cat}>
              {categoryLabel(cat)}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search deals"
          className="input w-40"
          placeholder="Search deals…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button
          type="button"
          aria-pressed={starredOnly}
          className={`btn ${starredOnly ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setStarredOnly((value) => !value)}
        >
          <Star className="size-4" aria-hidden="true" fill={starredOnly ? 'currentColor' : 'none'} />
          Starred Only
        </button>
      </div>

      <section aria-label="Deals list">
        {deals.isPending ? (
          <GallerySkeleton />
        ) : deals.error ? (
          <p role="alert" className="error-banner">
            {deals.error.message}
          </p>
        ) : deals.data && deals.data.deals.length > 0 ? (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {deals.data.deals.map((deal) => (
              <DealCard key={deal.id} deal={deal} />
            ))}
          </ul>
        ) : (
          <div className="card flex flex-col items-center py-10 text-center">
            <p className="font-medium">No deals yet this week</p>
            <p className="muted mt-1 max-w-md text-sm">
              Click <span className="font-medium">Refresh Flyers</span> to fetch this week&apos;s circulars, or{' '}
              <span className="font-medium">Import Flyer Text</span> to paste deals manually.
            </p>
          </div>
        )}
      </section>
    </div>
  )
}
