import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, Plus, X } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { CategoryBadge } from '../components/CategoryBadge'
import { StoreCapabilityBadge } from '../components/StoreCapabilityBadge'
import { StoreEmblem } from '../components/StoreEmblem'

type StorePreset = Schemas['StorePresetOut']
type StaplePreset = Schemas['StaplePresetOut']
type Store = Schemas['StoreOut']
type Group = StaplePreset['staple_group']

const FDA_TOP_9 = ['peanuts', 'tree nuts', 'milk', 'eggs', 'wheat', 'soy', 'fish', 'shellfish', 'sesame']
const GROUPS: { key: Group; label: string }[] = [
  { key: 'school_lunch', label: 'School Lunch' },
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'pantry_core', label: 'Pantry Core' },
  { key: 'household', label: 'Household' },
]
const INSPIRATION = ['Beef tacos', 'Spaghetti & meatballs', 'Sheet-pan chicken & broccoli', 'Cheeseburgers', 'Chicken stir-fry', 'Baked salmon']

function chipClass(selected: boolean) {
  return `rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${selected
    ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
    : 'border-stone-300 text-stone-700 hover:border-stone-400 dark:border-stone-700 dark:text-stone-300 dark:hover:border-stone-500'}`
}

function StepperBar({ step }: { step: number }) {
  const steps = ['Stores & ZIP', 'Allergies', 'Preferences', 'Staples', 'Dinners']
  return (
    <ol className="mb-6 flex items-center gap-1.5 sm:gap-2" aria-label="Onboarding progress">
      {steps.map((label, index) => (
        <li key={label} className="flex flex-1 items-center gap-1.5 sm:gap-2">
          <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${index + 1 <= step ? 'bg-emerald-600 text-white' : 'bg-stone-200 text-stone-500 dark:bg-stone-800'}`} aria-current={index + 1 === step ? 'step' : undefined}>
            {index + 1 < step ? <Check className="size-4" aria-hidden="true" /> : index + 1}
          </span>
          <span className="hidden text-xs font-medium sm:block">{label}</span>
          {index < steps.length - 1 && <span className="h-px flex-1 bg-stone-200 dark:bg-stone-700" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  )
}

export function OnboardingPage() {
  const { session, refreshSession } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [step, setStep] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [zip, setZip] = useState(session?.household.zip_code ?? '')
  const [selectedPresets, setSelectedPresets] = useState<Set<string>>(new Set(['hannaford']))
  const [hannafordExplicitlyChosen, setHannafordExplicitlyChosen] = useState(false)
  const [customStore, setCustomStore] = useState('')
  const [customStores, setCustomStores] = useState<string[]>([])
  const [allergies, setAllergies] = useState<string[]>(session?.household.allergies ?? [])
  const [customAllergen, setCustomAllergen] = useState('')
  const [dislikes, setDislikes] = useState<string[]>(session?.household.dislikes ?? [])
  const [dislikeInput, setDislikeInput] = useState('')
  const [dinnersPerWeek, setDinnersPerWeek] = useState(session?.household.default_dinners_per_week ?? 5)
  const [notes, setNotes] = useState(session?.household.dietary_notes ?? '')
  const [selectedStaples, setSelectedStaples] = useState<Set<string>>(new Set())
  const [storeOverrides, setStoreOverrides] = useState<Record<string, string>>({})
  const [defaultStore, setDefaultStore] = useState<string | null>(null)
  const [customStaples, setCustomStaples] = useState<(StaplePreset & { custom?: boolean })[]>([])
  const [customStapleName, setCustomStapleName] = useState('')
  const [customStapleGroup, setCustomStapleGroup] = useState<Group>('pantry_core')
  const [customStapleStore, setCustomStapleStore] = useState<string | null>(null)
  const [dinners, setDinners] = useState('')
  const [chosenInspiration, setChosenInspiration] = useState<Set<string>>(new Set())

  const discoveryZip = /^\d{5}$/.test(zip.trim()) ? zip.trim() : ''
  const presets = useQuery({ queryKey: ['store-presets', discoveryZip], queryFn: async () => {
    if (discoveryZip) {
      try {
        const { data } = await api.GET('/api/v1/households/stores/discover', { params: { query: { zip_code: discoveryZip } } })
        if (data) return data
      } catch {
        // Curated presets remain the offline/failure baseline.
      }
    }
    const { data, error } = await api.GET('/api/v1/households/store-presets'); if (error) throw new Error(errorMessage(error)); return data ?? []
  } })
  const stores = useQuery({ queryKey: ['stores'], queryFn: async () => { const { data, error } = await api.GET('/api/v1/households/stores'); if (error) throw new Error(errorMessage(error)); return data ?? [] } })
  const starterPack = useQuery({ queryKey: ['starter-pack'], queryFn: async () => { const { data, error } = await api.GET('/api/v1/staples/starter-pack'); if (error) throw new Error(errorMessage(error)); return data ?? [] } })
  const loadError = presets.error ?? stores.error ?? starterPack.error
  const availableStores = stores.data ?? []
  const autoDefaultStore = availableStores.find((s) => s.is_primary_curbside)?.id || availableStores[0]?.id || ''
  const resolvedDefaultStore = defaultStore ?? autoDefaultStore
  const selectedItems = useMemo(() => (starterPack.data ?? []).filter((item) => selectedStaples.has(item.display_name)), [starterPack.data, selectedStaples])

  const togglePreset = (preset: StorePreset) => {
    if (preset.chain_slug === 'hannaford') setHannafordExplicitlyChosen(true)
    toggleSet(setSelectedPresets, preset.chain_slug)
  }
  const advance = (next: number) => { setError(null); setStep(next) }
  const saveStep1 = useMutation({ mutationFn: async () => {
    const { error: patchError } = await api.PATCH('/api/v1/households/current', { body: { zip_code: zip.trim() || null } }); if (patchError) throw new Error(errorMessage(patchError))
    const hasPrimary = availableStores.some((store) => store.is_primary_curbside)
    const effectiveSelectedPresets = new Set(selectedPresets)
    if (
      !hannafordExplicitlyChosen &&
      presets.data?.length &&
      !presets.data.some((preset) => preset.chain_slug === 'hannaford')
    ) effectiveSelectedPresets.delete('hannaford')
    const presetOptions = new Map<string, StorePreset>()
    for (const [, data] of queryClient.getQueriesData<StorePreset[]>({ queryKey: ['store-presets'] })) {
      for (const preset of data ?? []) presetOptions.set(preset.chain_slug, preset)
    }
    if ([...effectiveSelectedPresets].some((slug) => !presetOptions.has(slug))) {
      const { data: fallbackPresets, error: fallbackError } = await api.GET('/api/v1/households/store-presets')
      if (fallbackError) throw new Error(errorMessage(fallbackError))
      for (const preset of fallbackPresets ?? []) presetOptions.set(preset.chain_slug, preset)
    }
    const storePayloads = [ ...Array.from(presetOptions.values()).filter((p) => effectiveSelectedPresets.has(p.chain_slug)).map((p) => ({ name: p.name, chain_slug: p.chain_slug, is_primary_curbside: hasPrimary ? false : p.is_primary_curbside, supports_flyers: p.supports_flyers, search_url_template: p.search_url_template, logo_url: p.logo_url, sort_order: 0 })), ...customStores.map((name) => ({ name, is_primary_curbside: false, supports_flyers: true, sort_order: 0 })) ]
    if (storePayloads.length) { const { error } = await api.POST('/api/v1/households/stores/bulk', { body: { stores: storePayloads } }); if (error) throw new Error(errorMessage(error)) }
  }, onSuccess: async () => { await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['stores'] })]); advance(2) }, onError: (e) => setError(e.message) })

  const saveAllergies = useMutation({ mutationFn: async (none: boolean) => {
    const pending = customAllergen.trim().toLowerCase(); const finalAllergies = none ? [] : pending && !allergies.includes(pending) ? [...allergies, pending] : allergies
    const { error } = await api.PATCH('/api/v1/households/current', { body: { allergies: finalAllergies, confirm_allergies: true } }); if (error) throw new Error(errorMessage(error))
  }, onSuccess: async () => { await refreshSession(); advance(3) }, onError: (e) => setError(e.message) })
  const savePreferences = useMutation({ mutationFn: async () => { const pending = dislikeInput.trim().toLowerCase(); const finalDislikes = pending && !dislikes.includes(pending) ? [...dislikes, pending] : dislikes; const { error } = await api.PATCH('/api/v1/households/current', { body: { dislikes: finalDislikes, dietary_notes: notes || null, default_dinners_per_week: dinnersPerWeek } }); if (error) throw new Error(errorMessage(error)) }, onSuccess: async () => { await refreshSession(); advance(4) }, onError: (e) => setError(e.message) })
  const saveStaples = useMutation({ mutationFn: async () => {
    const customNames = new Set(customStaples.map((c) => c.display_name.toLowerCase()))
    const items = [...selectedItems.filter((i) => !customNames.has(i.display_name.toLowerCase())), ...customStaples].map((item) => ({ display_name: item.display_name, default_quantity: item.default_quantity, default_unit: item.default_unit, category: item.category, staple_group: item.staple_group, cadence: item.cadence, stock_mode: item.stock_mode ?? 'buy_regularly', default_store_id: (storeOverrides[item.display_name] ?? resolvedDefaultStore) || null, is_active: true }))
    if (items.length) { const { error } = await api.POST('/api/v1/staples/bulk', { body: { items } }); if (error) throw new Error(errorMessage(error)) }
  }, onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['staples'] }); advance(5) }, onError: (e) => setError(e.message) })
  const saveDinners = useMutation({ mutationFn: async () => { const entries = dinners.split('\n').map((d) => d.trim()).filter(Boolean).slice(0, 30); const { error } = await api.POST('/api/v1/meals/bulk', { body: { entries, auto_enrich: true } }); if (error) throw new Error(errorMessage(error)) }, onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['meals'] }); navigate('/') }, onError: (e) => setError(e.message) })

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, value: string) => setter((prev) => { const next = new Set(prev); if (next.has(value)) next.delete(value); else next.add(value); return next })
  const addCustomStore = (e: FormEvent) => { e.preventDefault(); const name = customStore.trim(); if (name && !customStores.includes(name)) setCustomStores((p) => [...p, name]); setCustomStore('') }
  const addCustomStaple = (e: FormEvent) => { e.preventDefault(); const name = customStapleName.trim(); if (!name) return; const item = { display_name: name, default_quantity: 1, default_unit: null, category: 'other' as const, staple_group: customStapleGroup, cadence: 'weekly' as const, stock_mode: 'buy_regularly' as const, custom: true }; setCustomStaples((p) => [...p, item]); if (customStapleStore !== null) setStoreOverrides((p) => ({ ...p, [item.display_name]: customStapleStore })); setCustomStapleName('') }
  const addAllergen = (e: FormEvent) => { e.preventDefault(); const value = customAllergen.trim().toLowerCase(); if (value && !allergies.includes(value)) setAllergies((p) => [...p, value]); setCustomAllergen('') }
  const addDislike = (e: FormEvent) => { e.preventDefault(); const value = dislikeInput.trim().toLowerCase(); if (value && !dislikes.includes(value)) setDislikes((p) => [...p, value]); setDislikeInput('') }
  if (!session) return null

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-1 text-2xl font-semibold">Set up {session.household.name}</h1>
      <p className="muted mb-6 text-sm">Two minutes now saves hours every week.</p>
      <StepperBar step={step} />
      {(error || loadError) && <div role="alert" className="error-banner mb-4 flex flex-wrap items-center justify-between gap-2"><span>{error ?? `Could not load onboarding options: ${loadError?.message}`}</span>{loadError && <button type="button" className="btn btn-secondary px-2.5 py-1 text-sm" onClick={() => { void presets.refetch(); void stores.refetch(); void starterPack.refetch() }}>Retry</button>}</div>}

      {step === 1 && <section className="card space-y-5"><div><h2 className="font-semibold">Where do you shop?</h2><p className="muted mt-1 text-sm">Your ZIP localizes deals; stores power flyers and curbside handoff.</p></div><label htmlFor="zip" className="block text-sm font-medium">ZIP code<input id="zip" className="input mt-1 max-w-40" placeholder="04101" value={zip} onChange={(e) => setZip(e.target.value)} /></label><div><span className="mb-2 block text-sm font-medium">Your grocery stores</span><div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{(presets.data ?? []).map((preset: StorePreset) => <button key={preset.chain_slug} type="button" aria-label={preset.name} aria-pressed={selectedPresets.has(preset.chain_slug)} className={`relative flex flex-col items-center gap-1 rounded-xl border p-2.5 text-center text-xs ${selectedPresets.has(preset.chain_slug) ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40' : 'border-stone-200 dark:border-stone-700'}`} onClick={() => togglePreset(preset)}><StoreEmblem slug={preset.chain_slug} name={preset.name} logoUrl={preset.logo_url} size="md" /><span>{preset.name}</span><StoreCapabilityBadge integrationType={preset.cart_integration_type} />{preset.note && <span className="muted truncate text-[10px]">{preset.note}</span>}{selectedPresets.has(preset.chain_slug) && <Check className="absolute top-1 right-1 size-3.5 text-emerald-600" aria-hidden="true" />}</button>)}</div><div className="mt-2 flex flex-wrap gap-1.5">{customStores.map((name) => <button key={name} type="button" className={chipClass(true)} onClick={() => setCustomStores((p) => p.filter((n) => n !== name))}><StoreEmblem name={name} size="sm" />{name}<X className="size-3" aria-hidden="true" /></button>)}</div><form onSubmit={addCustomStore} className="mt-3 flex gap-2"><input className="input" placeholder="Add a custom store…" aria-label="Custom store name" value={customStore} onChange={(e) => setCustomStore(e.target.value)} /><button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button></form></div><div className="flex justify-end"><button type="button" className="btn btn-primary" disabled={saveStep1.isPending || presets.isPending} onClick={() => saveStep1.mutate()}>Next: Allergies<ArrowRight className="size-4" aria-hidden="true" /></button></div></section>}

      {step === 2 && <section className="card space-y-5"><div><div className="mb-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">Required</div><h2 className="font-semibold">Any food allergies in your household?</h2><p className="muted mt-1 text-sm">Allergy confirmation keeps unsafe meals out of every plan.</p><p className="muted mt-2 text-xs">SupperGrid automatically checks meals for FDA Top 9 and hidden allergen sources (like soy sauce → wheat/soy), plus flags packaged items to verify. Always verify packaged food labels for hidden allergens and cross-contamination.</p></div><button type="button" className="btn btn-primary w-full sm:w-auto" disabled={saveAllergies.isPending} onClick={() => saveAllergies.mutate(true)}><Check className="size-4" aria-hidden="true" />No known allergies</button><div className="relative flex items-center gap-3"><span className="h-px flex-1 bg-stone-200 dark:bg-stone-700" /><span className="muted text-xs">or select specific allergies</span><span className="h-px flex-1 bg-stone-200 dark:bg-stone-700" /></div><div className="flex flex-wrap gap-2">{FDA_TOP_9.map((allergen) => <button key={allergen} type="button" className={chipClass(allergies.includes(allergen))} onClick={() => setAllergies((p) => p.includes(allergen) ? p.filter((a) => a !== allergen) : [...p, allergen])}>{allergen.replace(/\b\w/g, (c) => c.toUpperCase())}</button>)}{allergies.filter((item) => !FDA_TOP_9.includes(item)).map((item) => <button key={item} type="button" className={chipClass(true)} onClick={() => setAllergies((p) => p.filter((a) => a !== item))}>{item} <X className="inline size-3" aria-hidden="true" /></button>)}</div><form onSubmit={addAllergen} className="flex gap-2"><input className="input" placeholder="Add custom allergen…" aria-label="Custom allergen" value={customAllergen} onChange={(e) => setCustomAllergen(e.target.value)} /><button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button></form><div className="flex justify-between gap-2"><button type="button" className="btn btn-secondary" onClick={() => setStep(1)}><ArrowLeft className="size-4" aria-hidden="true" />Back</button><button type="button" className="btn btn-primary" disabled={saveAllergies.isPending} onClick={() => saveAllergies.mutate(false)}>Confirm Allergies & Continue<ArrowRight className="size-4" aria-hidden="true" /></button></div></section>}

      {step === 3 && <section className="card space-y-5"><div><div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div><h2 className="font-semibold">Food preferences & weekly rhythm</h2><p className="muted mt-1 text-sm">Helps SupperGrid tailor dinner suggestions. You can skip this or change it anytime in Settings.</p></div><div><span className="text-sm font-medium">Dislikes</span><div className="mt-2 flex flex-wrap gap-2">{dislikes.map((item) => <span key={item} className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-3 py-1 text-sm dark:bg-stone-800">{item}<button type="button" aria-label={`Remove ${item}`} onClick={() => setDislikes((p) => p.filter((d) => d !== item))}><X className="size-3" aria-hidden="true" /></button></span>)}</div><form onSubmit={addDislike} className="mt-2 flex gap-2"><input className="input" placeholder='e.g. "onions", "mushrooms"' aria-label="Add a dislike" value={dislikeInput} onChange={(e) => setDislikeInput(e.target.value)} /><button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button></form></div><div><span className="text-sm font-medium">Default dinners per week</span><div className="mt-2 flex flex-wrap gap-2">{[3, 4, 5, 6, 7].map((count) => <button key={count} type="button" className={chipClass(dinnersPerWeek === count)} onClick={() => setDinnersPerWeek(count)}>{count}</button>)}</div></div><label className="block text-sm font-medium">Dietary / kitchen notes<textarea aria-label="Dietary notes" className="input mt-1" rows={3} placeholder="e.g. 3 kids under 10, quick 30-min weeknights" value={notes} onChange={(e) => setNotes(e.target.value)} /></label><div className="flex justify-between gap-2"><button type="button" className="btn btn-secondary" onClick={() => setStep(2)}><ArrowLeft className="size-4" aria-hidden="true" />Back</button><div className="flex gap-2"><button type="button" className="btn btn-secondary" onClick={() => advance(4)}>Skip</button><button type="button" className="btn btn-primary" disabled={savePreferences.isPending} onClick={() => savePreferences.mutate()}>Save & Continue<ArrowRight className="size-4" aria-hidden="true" /></button></div></div></section>}

      {step === 4 && <section className="card space-y-5"><div><div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div><h2 className="font-semibold">Quick-pick family staples</h2><p className="muted mt-1 text-sm">Pick regulars you buy every week or two so they flow right onto your Shopping List.</p></div><label htmlFor="default-staple-store" className="block text-sm font-medium">Default store for selected staples<select id="default-staple-store" className="input mt-1 max-w-sm" value={resolvedDefaultStore} onChange={(e) => setDefaultStore(e.target.value)}><option value="">No store</option>{availableStores.map((store: Store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select></label><div className="space-y-4">{GROUPS.map((group) => <div key={group.key}><h3 className="mb-2 text-sm font-semibold">{group.label}</h3><div className="space-y-1.5">{(starterPack.data ?? []).filter((item) => item.staple_group === group.key && item.stock_mode === 'buy_regularly').map((item) => { const checked = selectedStaples.has(item.display_name); return <div key={item.display_name} className="flex flex-wrap items-center gap-2 rounded-lg border border-stone-100 p-2 dark:border-stone-800"><span className="flex min-w-44 flex-1 items-center gap-2 text-sm"><input type="checkbox" aria-label={item.display_name} checked={checked} onChange={() => toggleSet(setSelectedStaples, item.display_name)} />{item.display_name}<span className="muted text-xs">{item.default_quantity ?? 1} {item.default_unit ?? ''}</span></span><CategoryBadge category={item.category} size="sm" /><select aria-label={`Store for ${item.display_name}`} className="input w-auto min-w-32 py-1 text-xs" value={storeOverrides[item.display_name] ?? resolvedDefaultStore} onChange={(e) => setStoreOverrides((p) => ({ ...p, [item.display_name]: e.target.value }))}><option value="">No store</option>{availableStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select></div> })}</div></div>)}</div><form onSubmit={addCustomStaple} className="grid gap-2 rounded-xl border border-dashed border-stone-300 p-3 sm:grid-cols-[1fr_auto_auto_auto] dark:border-stone-700"><input className="input" aria-label="Add custom staple" placeholder="Staple name" value={customStapleName} onChange={(e) => setCustomStapleName(e.target.value)} /><select className="input" aria-label="Staple group" value={customStapleGroup} onChange={(e) => setCustomStapleGroup(e.target.value as Group)}>{GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select><select className="input" aria-label="Store for custom staple" value={customStapleStore ?? resolvedDefaultStore} onChange={(e) => setCustomStapleStore(e.target.value)}><option value="">No store</option>{availableStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select><button type="submit" className="btn btn-secondary"><Plus className="size-4" aria-hidden="true" />Add</button></form>{customStaples.length > 0 && <div className="space-y-1">{customStaples.map((item) => <div key={item.display_name} className="flex items-center gap-2 rounded-lg border border-stone-100 p-2 text-sm dark:border-stone-800"><input type="checkbox" checked readOnly aria-label={item.display_name} /><span className="flex-1">{item.display_name}</span><CategoryBadge category="other" size="sm" /><select aria-label={`Store for ${item.display_name}`} className="input w-auto min-w-32 py-1 text-xs" value={storeOverrides[item.display_name] ?? resolvedDefaultStore} onChange={(e) => setStoreOverrides((p) => ({ ...p, [item.display_name]: e.target.value }))}><option value="">No store</option>{availableStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select><button type="button" aria-label={`Remove ${item.display_name}`} onClick={() => setCustomStaples((p) => p.filter((i) => i.display_name !== item.display_name))}><X className="size-4" aria-hidden="true" /></button></div>)}</div>}<div className="flex flex-wrap justify-between gap-2"><button type="button" className="btn btn-secondary" onClick={() => setStep(3)}><ArrowLeft className="size-4" aria-hidden="true" />Back</button><div className="flex gap-2"><button type="button" className="btn btn-secondary" onClick={() => advance(5)}>Skip</button><button type="button" className="btn btn-primary" disabled={saveStaples.isPending} onClick={() => saveStaples.mutate()}>Save Staples & Continue<ArrowRight className="size-4" aria-hidden="true" /></button></div></div></section>}

      {step === 5 && <section className="card space-y-5"><div><div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div><h2 className="font-semibold">Add a few favorite dinners</h2><p className="callout-prep mt-3">Even 2-word names like <strong>Beef tacos</strong> work great — SupperGrid automatically expands ingredients, cook times, and kid-friendly tweaks in the background. You can also add details or paste recipe URLs, one per line.</p></div><div className="flex flex-wrap gap-2">{INSPIRATION.map((idea) => <button key={idea} type="button" className={chipClass(chosenInspiration.has(idea))} onClick={() => { toggleSet(setChosenInspiration, idea); setDinners((p) => p.split('\n').includes(idea) ? p : `${p}${p ? '\n' : ''}${idea}`) }}>{idea}</button>)}</div><textarea aria-label="Favorite dinners" className="input min-h-40" placeholder={'Beef tacos\nTacos — plain beef for kids, frozen Spanish rice\nhttps://budgetbytes.com/...'} value={dinners} onChange={(e) => setDinners(e.target.value)} /><div className="flex justify-between gap-2"><button type="button" className="btn btn-secondary" onClick={() => setStep(4)}><ArrowLeft className="size-4" aria-hidden="true" />Back</button><div className="flex gap-2"><button type="button" className="btn btn-secondary" onClick={() => navigate('/')}>Skip & Plan My Week</button><button type="button" className="btn btn-primary" disabled={!dinners.trim() || saveDinners.isPending} onClick={() => saveDinners.mutate()}>Add Dinners & Plan My Week</button></div></div></section>}
    </div>
  )
}
