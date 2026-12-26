import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, RefreshCw, SearchX, SlidersHorizontal, Star, Tag, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { CategoryIcon } from '../components/CategoryBadge'
import { EmptyStateCard } from '../components/EmptyStateCard'
import { StoreEmblem } from '../components/StoreEmblem'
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
  return (
    <div className="h-36 overflow-hidden rounded-t-2xl border-b border-stone-200/80 dark:border-stone-800">
      {deal.image_url && !imgError ? (
        <img
          src={deal.image_url}
          alt={deal.item_name}
          loading="lazy"
          onError={() => setImgError(true)}
          className="h-full w-full bg-white object-contain p-3"
        />
      ) : (
        <div
          data-testid="deal-wash"
          className={`meal-plate deal-wash relative h-full w-full ${getCategoryMeta(deal.category).tileClass}`}
        >
          <CategoryIcon category={deal.category} className="absolute right-4 -bottom-5 size-32 -rotate-12 opacity-20" />
        </div>
      )}
    </div>
  )
}

function dealCanonicalKey(deal: Deal) {
  const canonical = deal.normalized_ingredient || deal.item_name.trim().toLowerCase().replace(/\s+/g, ' ')
  return `${deal.store_id}:${canonical}`
}

function DealCard({ deal, onList }: { deal: Deal; onList: boolean }) {
  const queryClient = useQueryClient()
  const stores = useStores()
  const logoUrl = (stores.data ?? []).find((store) => store.id === deal.store_id)?.logo_url
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['deals'] })

  const addToList = useMutation({
    mutationFn: async () => {
      const { data, error, response } = await api.POST('/api/v1/deals/{deal_id}/add-to-list', {
        params: { path: { deal_id: deal.id } },
      })
      if (!data && response.status !== 200) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['shopping-list'] })
    },
  })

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
    <li className="card-raised overflow-hidden p-0">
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
              : 'text-stone-500 hover:text-amber-600 dark:text-stone-300 dark:hover:text-amber-400'
          }`}
        >
          <Star className="size-5" aria-hidden="true" fill={deal.is_featured ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <strong className="tabular-meta min-w-0 text-xl font-bold [overflow-wrap:anywhere] sm:text-2xl">{deal.sale_price_text}</strong>
            {deal.valid_through && (
              <span className="muted tabular-meta text-xs">
                thru {new Date(`${deal.valid_through}T00:00:00`).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}
              </span>
            )}
          </p>
          <span className="muted inline-flex min-w-0 items-center gap-1.5 text-xs font-medium">
            <StoreEmblem slug={deal.store_slug} name={deal.store_name} logoUrl={logoUrl} size="xs" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{deal.store_name}</span>
          </span>
        </div>
        <h3 className="mt-2 line-clamp-2 min-w-0 font-semibold text-stone-900 [overflow-wrap:anywhere] dark:text-stone-100">{deal.item_name}</h3>
        {normalizedHint && <span className="muted mt-0.5 block min-w-0 text-xs [overflow-wrap:anywhere]">{normalizedHint}</span>}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
          <span className="muted text-xs">
            {categoryLabel(deal.category)}
            {deal.source_adapter !== 'flipp' && (
              <>
                {' · '}
                <span>{SOURCE_LABELS[deal.source_adapter] ?? deal.source_adapter}</span>
              </>
            )}
          </span>
          <span className="ml-auto flex items-center gap-1">
            <button
              type="button"
              aria-label={onList ? `${deal.item_name} is on the shopping list` : `Add ${deal.item_name} to shopping list`}
              aria-disabled={onList || addToList.isPending}
              onClick={() => {
                if (!onList && !addToList.isPending) addToList.mutate()
              }}
              className={`btn min-h-10 max-sm:min-h-11 min-w-[116px] px-3.5 py-1.5 text-xs duration-[var(--sg-duration-base)] ${
                onList
                  ? 'cursor-default bg-emerald-50 text-emerald-800 active:scale-100 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'btn-primary'
              }`}
            >
              <span className="grid size-3.5 *:col-start-1 *:row-start-1" aria-hidden="true">
                <Plus className={`size-3.5 transition-opacity duration-[var(--sg-duration-base)] ${onList ? 'opacity-0' : ''}`} />
                <Check
                  className={`size-3.5 transition-opacity duration-[var(--sg-duration-base)] ${onList ? '' : 'opacity-0'} ${
                    onList && addToList.isSuccess ? 'sg-icon-pop' : ''
                  }`}
                />
              </span>
              {onList ? 'On List' : 'Add to List'}
            </button>
            {deal.source_adapter === 'manual' && (
              <button
                type="button"
                aria-label={`Delete ${deal.item_name}`}
                onClick={() => remove.mutate()}
                className="btn min-h-10 px-2 text-stone-400 hover:text-red-600 dark:hover:text-red-400"
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
      </div>
    </li>
  )
}

function GallerySkeleton() {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Loading deals">
      {Array.from({ length: 8 }, (_, index) => (
        <li key={index} className="card-raised overflow-hidden p-0">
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
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  const stores = useStores()

  const currentList = useQuery({
    queryKey: ['shopping-list', 'current'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/shopping-lists/current', { params: { query: {} } })
      if (error) throw new Error(errorMessage(error))
      return data
    },
  })
  const onListKeys = new Set(
    (currentList.data?.shopping_list?.items ?? [])
      .filter((item) => item.status !== 'purchased' && item.status !== 'have_at_home')
      .map((item) => `${item.store_id ?? ''}:${item.canonical_name}`),
  )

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
  const activeStoreName = (stores.data ?? []).find((store) => store.id === storeFilter)?.name
  const activeFilters = [
    activeStoreName ? `Store: ${activeStoreName}` : null,
    categoryFilter ? `Category: ${categoryLabel(categoryFilter as Category)}` : null,
    search.trim() ? `Search: ${search.trim()}` : null,
    starredOnly ? 'Starred only' : null,
  ].filter(Boolean) as string[]
  const secondaryFilterCount = [categoryFilter, search.trim(), starredOnly].filter(Boolean).length
  const clearFilters = () => {
    setStoreFilter('')
    setCategoryFilter('')
    setSearch('')
    setStarredOnly(false)
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-editorial">Weekly Store Deals</h1>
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
            <RefreshCw className={`size-4 ${refresh.isPending ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
            {refresh.isPending ? 'Refreshing…' : 'Refresh Flyers'}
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

      {quickAddOpen && stores.data && <QuickAddBar stores={stores.data} />}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`min-h-10 rounded-full border px-3.5 py-1.5 text-sm font-medium ${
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
            className={`inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium ${
              storeFilter === store.id
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'border-stone-300 text-stone-700 dark:border-stone-700 dark:text-stone-300'
            }`}
            onClick={() => setStoreFilter(storeFilter === store.id ? '' : store.id)}
          >
            <StoreEmblem slug={store.chain_slug} name={store.name} logoUrl={store.logo_url} size="xs" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{store.name}</span>
          </button>
        ))}
        <button
          type="button"
          aria-expanded={filtersOpen}
          className="btn btn-secondary min-h-10 md:hidden"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          {secondaryFilterCount > 0 ? `Filters (${secondaryFilterCount})` : 'Filters'}
        </button>
        <div className={`${filtersOpen ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 md:flex md:w-auto`}>
          <select
            aria-label="Filter by category"
            className="input min-h-10 w-auto flex-1 md:flex-none"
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
          <button
            type="button"
            aria-pressed={starredOnly}
            className={`btn min-h-10 px-3.5 ${starredOnly ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setStarredOnly((value) => !value)}
          >
            <Star className="size-4" aria-hidden="true" fill={starredOnly ? 'currentColor' : 'none'} />
            Starred Only
          </button>
          <input
            type="search"
            aria-label="Search deals"
            className="input min-h-10 w-full sm:w-56"
            placeholder="Search item, category, or store…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      {activeFilters.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            Showing filtered deals: {activeFilters.join(' · ')}
          </span>
          <button type="button" className="btn btn-secondary min-h-10 px-3.5 py-1.5 text-xs" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      )}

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
              <DealCard key={deal.id} deal={deal} onList={onListKeys.has(dealCanonicalKey(deal))} />
            ))}
          </ul>
        ) : activeFilters.length > 0 ? (
          <EmptyStateCard
            icon={SearchX}
            title="No deals match your filters"
            description="Clear the filters to see every deal from your stores this week."
            primaryAction={<button type="button" className="btn btn-primary min-h-11" onClick={clearFilters}>Clear filters</button>}
          />
        ) : (
          <EmptyStateCard
            icon={Tag}
            title="No deals yet this week"
            description="Fetch this week's flyers and SupperGrid matches sales to your dinners."
            primaryAction={
              noZip || noFlyerStores ? (
                <Link to="/settings" className="btn btn-primary min-h-11">Finish flyer setup</Link>
              ) : (
                <button type="button" className="btn btn-primary min-h-11" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
                  <RefreshCw className={`size-4 ${refresh.isPending ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
                  {refresh.isPending ? 'Refreshing…' : 'Refresh Flyers'}
                </button>
              )
            }
            secondaryAction={
              (stores.data?.length ?? 0) > 0 && (
                <button type="button" className="btn btn-secondary min-h-11" onClick={() => setQuickAddOpen(true)}>
                  Add a deal by hand
                </button>
              )
            }
          />
        )}
      </section>
    </div>
  )
}
