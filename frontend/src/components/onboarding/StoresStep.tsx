import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { api, errorMessage } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { StoreCapabilityBadge } from '../StoreCapabilityBadge'
import { StoreEmblem } from '../StoreEmblem'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { clearWizardDraft, readWizardDraft, updateWizardDraft } from './wizardDraft'
import { chipClass } from './wizardUtils'

type CustomStore = { name: string; slug: string }

function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64)
}

export function StoresStep({ zip: initialZip, onBack, onLaunch }: { zip: string; onBack: () => void; onLaunch: (zip: string) => void }) {
  const { session, refreshSession } = useAuth()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => readWizardDraft(householdId)?.stores)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [zip, setZip] = useState(initialDraft?.zip ?? initialZip)
  const [debouncedZip, setDebouncedZip] = useState(/^\d{5}$/.test(initialDraft?.zip ?? initialZip) ? (initialDraft?.zip ?? initialZip) : '')
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialDraft?.selectedStoreIds ?? []))
  const [userCustomStores, setUserCustomStores] = useState<CustomStore[]>(initialDraft?.explicitCustomStores ?? [])
  const [hydratedStores, setHydratedStores] = useState<CustomStore[]>([])
  const [customStore, setCustomStore] = useState(initialDraft?.customStore ?? '')
  const hydrated = useRef(false)
  const initialDiscoveredZip = /^\d{5}$/.test(initialZip.trim()) ? initialZip.trim() : null
  const startingZip = initialDraft?.zip ?? initialZip
  const initialLastDiscoveredZip = initialDraft?.lastDiscoveredZip ?? initialDiscoveredZip
  const [lastDiscoveredZip, setLastDiscoveredZip] = useState<string | null>(initialLastDiscoveredZip)
  const lastDiscoveredZipRef = useRef<string | null>(initialLastDiscoveredZip)
  const [zipHasChanged, setZipHasChanged] = useState(initialDraft?.zipHasChanged ?? Boolean(initialDiscoveredZip && /^\d{5}$/.test(startingZip) && startingZip !== initialDiscoveredZip))

  useEffect(() => {
    updateWizardDraft(householdId, {
      stores: {
        zip,
        selectedStoreIds: [...selected],
        explicitCustomStores: userCustomStores,
        customStore,
        lastDiscoveredZip: lastDiscoveredZip ?? undefined,
        zipHasChanged,
      },
    })
  }, [householdId, zip, selected, userCustomStores, customStore, lastDiscoveredZip, zipHasChanged])

  useEffect(() => {
    const trimmed = zip.trim()
    if (!/^\d{5}$/.test(trimmed)) return
    const timeout = window.setTimeout(() => setDebouncedZip(trimmed), 400)
    return () => window.clearTimeout(timeout)
  }, [zip])

  const discovery = useQuery({
    queryKey: ['store-discovery', debouncedZip],
    enabled: /^\d{5}$/.test(debouncedZip),
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/stores/discover', { params: { query: { zip_code: debouncedZip } } })
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const storesQuery = useQuery({
    queryKey: ['stores'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/stores')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  useEffect(() => {
    if (hydrated.current || !storesQuery.data) return
    const discoveryData = /^\d{5}$/.test(debouncedZip) && !discovery.isFetching && !discovery.error ? discovery.data : undefined
    if (zipHasChanged && !discoveryData) return
    const availableSlugs = new Set((discoveryData ?? []).map((preset) => preset.chain_slug))
    const stores = discoveryData
      ? storesQuery.data.filter((store) => availableSlugs.has(store.chain_slug))
      : storesQuery.data
    // eslint-disable-next-line react-hooks/set-state-in-effect -- server data hydration is intentionally one-shot
    setSelected((current) => new Set([...stores.map((store) => store.chain_slug), ...current]))
    setHydratedStores(stores.map((store) => ({ name: store.name, slug: store.chain_slug })))
    hydrated.current = true
  }, [debouncedZip, discovery.data, discovery.error, discovery.isFetching, storesQuery.data, zipHasChanged])

  useEffect(() => {
    if (!/^\d{5}$/.test(debouncedZip) || discovery.isFetching || discovery.error || !discovery.data) return

    const availableSlugs = new Set(discovery.data.map((preset) => preset.chain_slug))
    const explicitCustomSlugs = new Set(userCustomStores.map((store) => store.slug))
    const hydratedSlugs = new Set(hydratedStores.map((store) => store.slug))
    const zipChanged = lastDiscoveredZipRef.current !== debouncedZip
    // eslint-disable-next-line react-hooks/set-state-in-effect -- discovery resolution is the source of truth for pruning hydrated stores
    setHydratedStores((current) => {
      const next = current.filter((store) => availableSlugs.has(store.slug))
      return next.length === current.length ? current : next
    })
    setSelected((current) => {
      const next = new Set([...current].filter((slug) => {
        if (zipChanged) return availableSlugs.has(slug) || explicitCustomSlugs.has(slug)
        return !hydratedSlugs.has(slug) || availableSlugs.has(slug) || explicitCustomSlugs.has(slug)
      }))
      return next.size === current.size ? current : next
    })

    if (!zipChanged) return
    lastDiscoveredZipRef.current = debouncedZip
    setLastDiscoveredZip(debouncedZip)
    setZipHasChanged(true)
  }, [debouncedZip, discovery.data, discovery.error, discovery.isFetching, hydratedStores, userCustomStores])

  const presets = discovery.data ?? []
  const presetSlugs = new Set(presets.map((preset) => preset.chain_slug))
  const customStoresBySlug = new Map<string, CustomStore>()
  for (const store of hydratedStores) customStoresBySlug.set(store.slug, store)
  for (const store of userCustomStores) customStoresBySlug.set(store.slug, store)
  const visibleCustomStores = [...customStoresBySlug.values()].filter((store) => !presetSlugs.has(store.slug))
  const validSelectedSlugs = [
    ...presets.filter((preset) => selected.has(preset.chain_slug)).map((preset) => preset.chain_slug),
    ...visibleCustomStores.filter((store) => selected.has(store.slug)).map((store) => store.slug),
  ]

  const toggle = (slug: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(slug)) next.delete(slug)
    else next.add(slug)
    return next
  })

  const addCustomStore = () => {
    const name = customStore.trim()
    const slug = slugify(name)
    if (!name || !slug) return
    if (!userCustomStores.some((store) => store.slug === slug)) setUserCustomStores((current) => [...current, { name, slug }])
    setSelected((current) => new Set(current).add(slug))
    setCustomStore('')
  }

  const finish = useMutation({
    mutationFn: async (withSampleWeek: boolean) => {
      const trimmedZip = zip.trim()
      const { error: patchError } = await api.PATCH('/api/v1/households/current', { body: { zip_code: trimmedZip || null } })
      if (patchError) throw new Error(errorMessage(patchError))
      const existingStores = storesQuery.data ?? []
      const hasPrimary = existingStores.some((store) => store.is_primary_curbside)
      const chosenPresets = presets.filter((preset) => selected.has(preset.chain_slug))
      const chosenCustom = userCustomStores.filter((store) => selected.has(store.slug) && !presetSlugs.has(store.slug))
      const firstSelectedSlug = validSelectedSlugs[0]
      const payloads = [
        ...chosenPresets.map((preset) => ({
          name: preset.name,
          chain_slug: preset.chain_slug,
          supports_flyers: preset.supports_flyers,
          search_url_template: preset.search_url_template,
          logo_url: preset.logo_url ?? null,
          sort_order: 0,
        })),
        ...chosenCustom.map((store) => ({ name: store.name, chain_slug: store.slug, supports_flyers: true, sort_order: 0 })),
      ].map((store, index) => ({ ...store, is_primary_curbside: !hasPrimary && index === 0 }))
      if (payloads.length) {
        const { error } = await api.POST('/api/v1/households/stores/bulk', { body: { stores: payloads } })
        if (error) throw new Error(errorMessage(error))
      }
      const existingFirst = existingStores.find((store) => store.chain_slug === firstSelectedSlug)
      if (!hasPrimary && existingFirst) {
        const { error } = await api.PATCH('/api/v1/households/stores/{store_id}', {
          params: { path: { store_id: existingFirst.id } },
          body: { is_primary_curbside: true, clear_external_retailer_key: false, clear_search_url_template: false },
        })
        if (error) throw new Error(errorMessage(error))
      }
      if (!withSampleWeek) {
        const { error } = await api.POST('/api/v1/households/profile/generate')
        if (error) throw new Error(errorMessage(error))
      }
      return trimmedZip
    },
    onSuccess: async (trimmedZip, withSampleWeek) => {
      await Promise.all([
        refreshSession(),
        queryClient.invalidateQueries({ queryKey: ['stores'] }),
        queryClient.invalidateQueries({ queryKey: ['household-profile'] }),
      ])
      if (withSampleWeek) onLaunch(trimmedZip)
      else {
        clearWizardDraft(householdId)
        navigate('/')
      }
    },
  })

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="stores-step-heading">
      <div>
        <h2 id="stores-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">Where do you like to grocery shop?</h2>
        <p className="muted mt-1 text-sm">Enter your ZIP code to find nearby stores and weekly flyer deals.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label htmlFor="zip" className="block text-sm font-medium">ZIP code<input id="zip" className="input mt-1 block w-32" inputMode="numeric" maxLength={5} placeholder="04101" value={zip} onChange={(event) => setZip(event.target.value)} /></label>
        <button type="button" className="btn btn-secondary min-h-11 sm:min-h-0" disabled={!/^\d{5}$/.test(zip.trim()) || discovery.isFetching} onClick={() => { setDebouncedZip(zip.trim()); void discovery.refetch() }}>Find local stores</button>
      </div>
      {discovery.error && <p role="alert" className="error-banner">Could not discover local stores: {discovery.error.message}</p>}
      {storesQuery.error && <p role="alert" className="error-banner">Could not load saved stores: {storesQuery.error.message}</p>}
      {discovery.isFetching && <p className="muted text-sm">Finding local stores…</p>}
      {!discovery.isFetching && debouncedZip && presets.length === 0 && !discovery.error && <p className="muted text-sm">No flyer-supported grocery stores found for this ZIP. You can still add a custom store.</p>}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        {presets.map((preset) => (
          <button key={preset.chain_slug} type="button" aria-label={preset.name} aria-pressed={selected.has(preset.chain_slug)} className={`relative flex min-w-0 flex-col items-center gap-1 rounded-xl border p-2.5 text-center text-xs ${selected.has(preset.chain_slug) ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40' : 'border-stone-200 dark:border-stone-700'}`} onClick={() => toggle(preset.chain_slug)}>
            <StoreEmblem slug={preset.chain_slug} name={preset.name} logoUrl={preset.logo_url} size="md" />
            <span className="max-w-full truncate">{preset.name}</span>
            <StoreCapabilityBadge integrationType={preset.cart_integration_type} />
            {preset.note && <span className="muted line-clamp-2 text-[10px]">{preset.note}</span>}
            {selected.has(preset.chain_slug) && <Check className="absolute top-1 right-1 size-3.5 text-emerald-600" aria-hidden="true" />}
          </button>
        ))}
      </div>

      <div>
        <div className="flex flex-wrap gap-2">
          {visibleCustomStores.map((store) => (
            <button key={store.slug} type="button" aria-pressed={selected.has(store.slug)} className={chipClass(selected.has(store.slug))} onClick={() => toggle(store.slug)}><StoreEmblem slug={store.slug} name={store.name} size="sm" />{store.name}</button>
          ))}
        </div>
        <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); addCustomStore() }}>
          <input className="input" placeholder="Add a custom store…" aria-label="Custom store name" value={customStore} onChange={(event) => setCustomStore(event.target.value)} />
          <button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button>
        </form>
      </div>

      {finish.error && <p role="alert" className="error-banner">{finish.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
          <button type="button" className="btn btn-secondary min-h-11" disabled={finish.isPending} onClick={() => finish.mutate(false)}>Finish without sample week</button>
          <button type="button" className="btn btn-primary min-h-11" disabled={finish.isPending || validSelectedSlugs.length === 0} onClick={() => finish.mutate(true)}>Build My First Week</button>
        </div>
      </OnboardingStepFooter>
    </section>
  )
}
