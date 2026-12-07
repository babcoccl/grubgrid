import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, Plus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'

type StorePreset = Schemas['StorePresetOut']
type StaplePreset = Schemas['StaplePresetOut']
type Store = Schemas['StoreOut']

const FDA_TOP_9 = [
  'peanuts',
  'tree nuts',
  'milk',
  'eggs',
  'wheat',
  'soy',
  'fish',
  'shellfish',
  'sesame',
]

const GROUP_LABELS: Record<string, string> = {
  school_lunch: 'School Lunch',
  breakfast: 'Breakfast',
  pantry_core: 'Pantry Core',
  household: 'Household',
}

function chipClass(selected: boolean) {
  return `rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
    selected
      ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
      : 'border-zinc-300 text-zinc-700 hover:border-zinc-400 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-500'
  }`
}

function StepperBar({ step }: { step: number }) {
  const steps = ['Location & Stores', 'Allergies', 'Staples']
  return (
    <ol className="mb-6 flex items-center gap-2" aria-label="Onboarding progress">
      {steps.map((label, index) => (
        <li key={label} className="flex flex-1 items-center gap-2">
          <span
            className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
              index + 1 <= step
                ? 'bg-emerald-600 text-white'
                : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800'
            }`}
            aria-current={index + 1 === step ? 'step' : undefined}
          >
            {index + 1 < step ? <Check className="size-4" aria-hidden="true" /> : index + 1}
          </span>
          <span className="hidden text-xs font-medium sm:block">{label}</span>
          {index < steps.length - 1 && (
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" aria-hidden="true" />
          )}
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

  // Step 1 state
  const [zip, setZip] = useState(session?.household.zip_code ?? '')
  const [selectedPresets, setSelectedPresets] = useState<Set<string>>(new Set(['hannaford']))
  const [customStore, setCustomStore] = useState('')
  const [customStores, setCustomStores] = useState<string[]>([])

  // Step 2 state
  const [allergies, setAllergies] = useState<string[]>(session?.household.allergies ?? [])
  const [customAllergen, setCustomAllergen] = useState('')
  const [dislikes, setDislikes] = useState<string[]>(session?.household.dislikes ?? [])
  const [dislikeInput, setDislikeInput] = useState('')

  // Step 3 state
  const [selectedStaples, setSelectedStaples] = useState<Set<string>>(new Set())
  const [assignStoreId, setAssignStoreId] = useState('')

  const presets = useQuery({
    queryKey: ['store-presets'],
    queryFn: async () => {
      const { data, error: queryError } = await api.GET('/api/v1/households/store-presets')
      if (queryError) throw new Error(errorMessage(queryError))
      return data ?? []
    },
  })
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: async () => {
      const { data, error: queryError } = await api.GET('/api/v1/households/stores')
      if (queryError) throw new Error(errorMessage(queryError))
      return data ?? []
    },
  })
  const starterPack = useQuery({
    queryKey: ['starter-pack'],
    queryFn: async () => {
      const { data, error: queryError } = await api.GET('/api/v1/staples/starter-pack')
      if (queryError) throw new Error(errorMessage(queryError))
      return data ?? []
    },
  })
  const loadError = presets.error ?? stores.error ?? starterPack.error

  const saveStep1 = useMutation({
    mutationFn: async () => {
      const { error: patchError } = await api.PATCH('/api/v1/households/current', {
        body: { zip_code: zip.trim() || null },
      })
      if (patchError) throw new Error(errorMessage(patchError))
      // A preset's primary flag is only a default for a fresh household;
      // never override a curbside preference the user already configured.
      const hasPrimary = (stores.data ?? []).some((store) => store.is_primary_curbside)
      const storePayloads = [
        ...(presets.data ?? [])
          .filter((preset) => selectedPresets.has(preset.chain_slug))
          .map((preset) => ({
            name: preset.name,
            chain_slug: preset.chain_slug,
            is_primary_curbside: hasPrimary ? false : preset.is_primary_curbside,
            supports_flyers: preset.supports_flyers,
            search_url_template: preset.search_url_template,
            sort_order: 0,
          })),
        ...customStores.map((name) => ({
          name,
          is_primary_curbside: false,
          supports_flyers: true,
          sort_order: 0,
        })),
      ]
      if (storePayloads.length) {
        const { error: bulkError } = await api.POST('/api/v1/households/stores/bulk', {
          body: { stores: storePayloads },
        })
        if (bulkError) throw new Error(errorMessage(bulkError))
      }
    },
    onSuccess: async () => {
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['stores'] })])
      setError(null)
      setStep(2)
    },
    onError: (err) => setError(err.message),
  })

  const saveAllergies = useMutation({
    mutationFn: async (none: boolean) => {
      // Fold anything still sitting in the inputs into the saved lists so a
      // user who types but forgets to click Add doesn't lose entries.
      const pendingAllergen = customAllergen.trim().toLowerCase()
      const pendingDislike = dislikeInput.trim().toLowerCase()
      const finalAllergies = none
        ? []
        : pendingAllergen && !allergies.includes(pendingAllergen)
          ? [...allergies, pendingAllergen]
          : allergies
      const finalDislikes =
        pendingDislike && !dislikes.includes(pendingDislike)
          ? [...dislikes, pendingDislike]
          : dislikes
      const { error: patchError } = await api.PATCH('/api/v1/households/current', {
        body: {
          allergies: finalAllergies,
          dislikes: finalDislikes,
          confirm_allergies: true,
        },
      })
      if (patchError) throw new Error(errorMessage(patchError))
    },
    onSuccess: async () => {
      await refreshSession()
      setError(null)
      setStep(3)
    },
    onError: (err) => setError(err.message),
  })

  const finish = useMutation({
    mutationFn: async () => {
      const items = (starterPack.data ?? [])
        .filter((item) => selectedStaples.has(item.display_name))
        .map((item) => ({
          display_name: item.display_name,
          default_quantity: item.default_quantity,
          default_unit: item.default_unit,
          category: item.category,
          staple_group: item.staple_group,
          cadence: item.cadence,
          default_store_id: assignStoreId || null,
          is_active: true,
        }))
      if (items.length) {
        const { error: bulkError } = await api.POST('/api/v1/staples/bulk', {
          body: { items },
        })
        if (bulkError) throw new Error(errorMessage(bulkError))
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      navigate(selectedStaples.size ? '/staples' : '/')
    },
    onError: (err) => setError(err.message),
  })

  const togglePreset = (slug: string) => {
    setSelectedPresets((prev) => {
      const next = new Set(prev)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })
  }

  const addCustomStore = (event: FormEvent) => {
    event.preventDefault()
    const name = customStore.trim()
    if (name && !customStores.includes(name)) setCustomStores((prev) => [...prev, name])
    setCustomStore('')
  }

  const toggleAllergen = (allergen: string) => {
    setAllergies((prev) =>
      prev.includes(allergen) ? prev.filter((item) => item !== allergen) : [...prev, allergen],
    )
  }

  const addCustomAllergen = (event: FormEvent) => {
    event.preventDefault()
    const value = customAllergen.trim().toLowerCase()
    if (value && !allergies.includes(value)) setAllergies((prev) => [...prev, value])
    setCustomAllergen('')
  }

  const addDislike = (event: FormEvent) => {
    event.preventDefault()
    const value = dislikeInput.trim().toLowerCase()
    if (value && !dislikes.includes(value)) setDislikes((prev) => [...prev, value])
    setDislikeInput('')
  }

  const toggleStaple = (name: string) => {
    setSelectedStaples((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-1 text-2xl font-semibold">Set up {session?.household.name}</h1>
      <p className="muted mb-6 text-sm">Two minutes now saves hours every week.</p>
      <StepperBar step={step} />
      {error && (
        <p role="alert" className="error-banner mb-4">
          {error}
        </p>
      )}
      {loadError && (
        <div role="alert" className="error-banner mb-4 flex flex-wrap items-center justify-between gap-2">
          <span>Could not load onboarding options: {loadError.message}</span>
          <button
            type="button"
            className="btn btn-secondary px-2.5 py-1 text-sm"
            onClick={() => {
              void presets.refetch()
              void stores.refetch()
              void starterPack.refetch()
            }}
          >
            Retry
          </button>
        </div>
      )}

      {step === 1 && (
        <section className="card space-y-5">
          <div>
            <h2 className="font-semibold">Where do you shop?</h2>
            <p className="muted mt-1 text-sm">
              Your ZIP localizes deals; stores power flyers and curbside handoff.
            </p>
          </div>
          <div>
            <label htmlFor="zip" className="mb-1 block text-sm font-medium">
              ZIP code
            </label>
            <input
              id="zip"
              className="input max-w-40"
              placeholder="04101"
              value={zip}
              onChange={(event) => setZip(event.target.value)}
            />
          </div>
          <div>
            <span className="mb-2 block text-sm font-medium">Your grocery stores</span>
            <div className="flex flex-wrap gap-2">
              {(presets.data ?? []).map((preset: StorePreset) => (
                <button
                  key={preset.chain_slug}
                  type="button"
                  className={chipClass(selectedPresets.has(preset.chain_slug))}
                  onClick={() => togglePreset(preset.chain_slug)}
                >
                  {preset.name}
                </button>
              ))}
              {customStores.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={chipClass(true)}
                  onClick={() => setCustomStores((prev) => prev.filter((n) => n !== name))}
                >
                  {name} <X className="inline size-3" aria-hidden="true" />
                </button>
              ))}
            </div>
            <form onSubmit={addCustomStore} className="mt-3 flex gap-2">
              <input
                className="input"
                placeholder="Add a custom store…"
                aria-label="Custom store name"
                value={customStore}
                onChange={(event) => setCustomStore(event.target.value)}
              />
              <button type="submit" className="btn btn-secondary shrink-0">
                <Plus className="size-4" aria-hidden="true" />
                Add
              </button>
            </form>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={saveStep1.isPending}
              onClick={() => saveStep1.mutate()}
            >
              Next: Allergies
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="card space-y-5">
          <div>
            <h2 className="font-semibold">Allergies & food preferences</h2>
            <p className="muted mt-1 text-sm">
              Allergy confirmation is required — it keeps unsafe meals out of every plan.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary w-full sm:w-auto"
            disabled={saveAllergies.isPending}
            onClick={() => saveAllergies.mutate(true)}
          >
            <Check className="size-4" aria-hidden="true" />
            No known allergies
          </button>
          <div className="relative flex items-center gap-3">
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" />
            <span className="muted text-xs">or select specific allergies</span>
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" />
          </div>
          <div className="flex flex-wrap gap-2">
            {FDA_TOP_9.map((allergen) => (
              <button
                key={allergen}
                type="button"
                className={chipClass(allergies.includes(allergen))}
                onClick={() => toggleAllergen(allergen)}
              >
                {allergen}
              </button>
            ))}
            {allergies
              .filter((item) => !FDA_TOP_9.includes(item))
              .map((item) => (
                <button
                  key={item}
                  type="button"
                  className={chipClass(true)}
                  onClick={() => toggleAllergen(item)}
                >
                  {item} <X className="inline size-3" aria-hidden="true" />
                </button>
              ))}
          </div>
          <form onSubmit={addCustomAllergen} className="flex gap-2">
            <input
              className="input"
              placeholder="Add custom allergen…"
              aria-label="Custom allergen"
              value={customAllergen}
              onChange={(event) => setCustomAllergen(event.target.value)}
            />
            <button type="submit" className="btn btn-secondary shrink-0">
              <Plus className="size-4" aria-hidden="true" />
              Add
            </button>
          </form>
          <div>
            <span className="mb-2 block text-sm font-medium">
              Dislikes / preferences <span className="muted font-normal">(optional)</span>
            </span>
            <div className="mb-2 flex flex-wrap gap-2">
              {dislikes.map((item) => (
                <span
                  key={item}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1 text-sm dark:bg-zinc-800"
                >
                  {item}
                  <button
                    type="button"
                    aria-label={`Remove ${item}`}
                    onClick={() => setDislikes((prev) => prev.filter((d) => d !== item))}
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
            <form onSubmit={addDislike} className="flex gap-2">
              <input
                className="input"
                placeholder='e.g. "onions" — press Enter or Add'
                aria-label="Add a dislike"
                value={dislikeInput}
                onChange={(event) => setDislikeInput(event.target.value)}
              />
              <button type="submit" className="btn btn-secondary shrink-0">
                <Plus className="size-4" aria-hidden="true" />
                Add
              </button>
            </form>
          </div>
          <div className="flex justify-between gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saveAllergies.isPending}
              onClick={() => saveAllergies.mutate(false)}
            >
              Confirm allergies & continue
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="card space-y-5">
          <div>
            <h2 className="font-semibold">Quick-pick family staples</h2>
            <p className="muted mt-1 text-sm">
              Tap the items your household buys regularly. Optional — you can skip this.
            </p>
          </div>
          {(['school_lunch', 'breakfast', 'pantry_core', 'household'] as const).map((group) => (
            <div key={group}>
              <h3 className="mb-2 text-sm font-medium">{GROUP_LABELS[group]}</h3>
              <div className="flex flex-wrap gap-2">
                {(starterPack.data ?? [])
                  .filter((item: StaplePreset) => item.staple_group === group)
                  .map((item) => (
                    <button
                      key={item.display_name}
                      type="button"
                      className={chipClass(selectedStaples.has(item.display_name))}
                      onClick={() => toggleStaple(item.display_name)}
                    >
                      {item.display_name}
                    </button>
                  ))}
              </div>
            </div>
          ))}
          <div>
            <label htmlFor="assign-store" className="mb-1 block text-sm font-medium">
              Assign selected items to store <span className="muted font-normal">(optional)</span>
            </label>
            <select
              id="assign-store"
              className="input max-w-64"
              value={assignStoreId}
              onChange={(event) => setAssignStoreId(event.target.value)}
            >
              <option value="">No store</option>
              {(stores.data ?? []).map((store: Store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(2)}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back
            </button>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary" onClick={() => navigate('/')}>
                Skip for now
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={finish.isPending}
                onClick={() => finish.mutate()}
              >
                Add Selected Staples & Finish
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
