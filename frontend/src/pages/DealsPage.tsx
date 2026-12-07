import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileInput, RefreshCw, Star, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'

type Deal = Schemas['StoreDealOut']
type Store = Schemas['StoreOut']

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
    <div className="card mt-4" role="dialog" aria-label="Import flyer text">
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
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('other')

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
          onChange={(event) => setCategory(event.target.value as (typeof CATEGORIES)[number])}
        >
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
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

function DealRow({ deal }: { deal: Deal }) {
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
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
      {deal.image_url && (
        <img
          src={deal.image_url}
          alt=""
          loading="lazy"
          className="size-12 rounded-lg object-cover"
          onError={(event) => {
            event.currentTarget.style.display = 'none'
          }}
        />
      )}
      <button
        type="button"
        aria-pressed={deal.is_featured}
        aria-label={deal.is_featured ? `Unstar ${deal.item_name}` : `Star ${deal.item_name}`}
        onClick={() => toggleStar.mutate()}
        className={`btn px-1.5 ${
          deal.is_featured
            ? 'text-amber-500 dark:text-amber-400'
            : 'text-zinc-300 hover:text-amber-400 dark:text-zinc-600'
        }`}
      >
        <Star className="size-5" aria-hidden="true" fill={deal.is_featured ? 'currentColor' : 'none'} />
      </button>
      <div className="min-w-32 flex-1">
        <span className="font-medium">{deal.item_name}</span>
        {normalizedHint && <span className="muted block text-xs">{normalizedHint}</span>}
      </div>
      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
        {deal.sale_price_text}
      </span>
      <span className="rounded-full border border-zinc-200 px-2 py-0.5 text-xs dark:border-zinc-700">
        {deal.store_name}
      </span>
      <span className="muted text-xs capitalize">{deal.category}</span>
      {deal.valid_through && (
        <span className="muted text-xs">
          thru {new Date(`${deal.valid_through}T00:00:00`).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}
        </span>
      )}
      <span className="muted text-xs">{SOURCE_LABELS[deal.source_adapter] ?? deal.source_adapter}</span>
      <button
        type="button"
        aria-label={`Delete ${deal.item_name}`}
        onClick={() => remove.mutate()}
        className="btn px-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </button>
    </li>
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
            ...(categoryFilter ? { category: categoryFilter as (typeof CATEGORIES)[number] } : {}),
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
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium dark:bg-zinc-800">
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
        <div className="flex gap-2">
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

      {stores.data && stores.data.length > 0 && <QuickAddBar stores={stores.data} />}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`rounded-full border px-3 py-1 text-sm font-medium ${
            !storeFilter
              ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300'
          }`}
          onClick={() => setStoreFilter('')}
        >
          All Stores
        </button>
        {(stores.data ?? []).map((store) => (
          <button
            key={store.id}
            type="button"
            className={`rounded-full border px-3 py-1 text-sm font-medium ${
              storeFilter === store.id
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300'
            }`}
            onClick={() => setStoreFilter(storeFilter === store.id ? '' : store.id)}
          >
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
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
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

      <section className="card" aria-label="Deals list">
        {deals.isPending ? (
          <p className="muted text-sm">Loading deals…</p>
        ) : deals.error ? (
          <p role="alert" className="error-banner">
            {deals.error.message}
          </p>
        ) : deals.data && deals.data.deals.length > 0 ? (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {deals.data.deals.map((deal) => (
              <DealRow key={deal.id} deal={deal} />
            ))}
          </ul>
        ) : (
          <div className="py-6 text-center">
            <p className="font-medium">No deals yet this week</p>
            <p className="muted mt-1 text-sm">
              Click <span className="font-medium">Refresh Flyers</span> to fetch this week&apos;s circulars, or{' '}
              <span className="font-medium">Import Flyer Text</span> to paste deals manually.
            </p>
          </div>
        )}
      </section>
    </div>
  )
}
