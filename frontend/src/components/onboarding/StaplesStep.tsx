import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { api, errorMessage, type Schemas } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { SmoothDisclosure } from '../SmoothDisclosure'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { readWizardDraft, updateWizardDraft } from './wizardDraft'
import { chipClass } from './wizardUtils'

type StaplePreset = Schemas['StaplePresetOut']
type StockMode = NonNullable<StaplePreset['stock_mode']>

const PANTRY_GROUPS: [StaplePreset['staple_group'], string][] = [
  ['oils_vinegars', 'Oils & Vinegars'],
  ['spices', 'Spices & Seasonings'],
  ['condiments', 'Sauces & Condiments'],
  ['baking_dry', 'Baking & Dry Goods'],
  ['pantry_core', 'Pantry Core'],
]
const WEEKLY_GROUPS: [StaplePreset['staple_group'], string][] = [
  ['breakfast', 'Breakfast & Dairy'],
  ['school_lunch', 'School Lunch & Produce'],
  ['household', 'Frozen & Household'],
  ['pantry_core', 'Pantry Core'],
]

// Everyday subset of the starter pack, so one tap never adds paper towels or lunch-box items.
const WEEKLY_REGULARS = ['Milk', 'Eggs', 'Sandwich bread', 'Bananas', 'Apples', 'Yogurt', 'Butter', 'Garlic', 'Yellow onions']

function itemKey(item: Pick<StaplePreset, 'display_name' | 'stock_mode'>) {
  return `${item.stock_mode ?? 'buy_regularly'}:${item.display_name.toLowerCase()}`
}

export function StaplesStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => readWizardDraft(householdId)?.staples)
  const [tab, setTab] = useState<StockMode>(initialDraft?.tab ?? 'always_on_hand')
  // null: untouched, so the default preset applies.
  const [chosen, setChosen] = useState<Set<string> | null>(() => initialDraft?.selected ? new Set(initialDraft.selected) : null)
  const [showItems, setShowItems] = useState(false)
  const [customItems, setCustomItems] = useState<StaplePreset[]>(initialDraft?.customItems ?? [])
  const [customName, setCustomName] = useState(initialDraft?.customName ?? '')

  useEffect(() => {
    updateWizardDraft(householdId, {
      staples: {
        customName,
        tab,
        selected: chosen ? [...chosen] : undefined,
        customItems,
      },
    })
  }, [householdId, customName, tab, chosen, customItems])

  const starterPack = useQuery({
    queryKey: ['starter-pack'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/staples/starter-pack')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  const savedStaples = useQuery({
    queryKey: ['staples'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/staples')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const loading = starterPack.isPending || savedStaples.isPending

  const starterKeys = (mode: StockMode) => (starterPack.data ?? []).filter((item) => (item.stock_mode ?? 'buy_regularly') === mode).map(itemKey)
  const pantryKeys = starterKeys('always_on_hand')
  const weeklyKeys = starterKeys('buy_regularly')
  const selected = chosen ?? new Set(savedStaples.data?.length === 0 ? pantryKeys : [])
  const setSelected = (update: (current: Set<string>) => Set<string>) => setChosen(update(selected))

  const presetCards = [
    {
      title: 'Standard Pantry Basics',
      description: "Salt, olive oil, garlic, butter, basic spices & cooking staples — auto-marked 'In pantry' on your shopping list.",
      adds: pantryKeys,
      clears: pantryKeys,
    },
    {
      title: 'Common Weekly Regulars',
      description: 'Milk, eggs, bread, fruit & everyday staples — auto-added to every weekly shopping list.',
      adds: weeklyKeys.filter((key) => WEEKLY_REGULARS.some((name) => key === itemKey({ display_name: name, stock_mode: 'buy_regularly' }))),
      clears: weeklyKeys,
    },
  ].map((card) => ({
    ...card,
    state: card.adds.length > 0 && card.adds.every((key) => selected.has(key)) ? true : card.clears.some((key) => selected.has(key)) ? 'mixed' as const : false,
  }))
  const togglePreset = ({ state, adds, clears }: (typeof presetCards)[number]) =>
    setSelected((current) => state === true ? new Set([...current].filter((key) => !clears.includes(key))) : new Set([...current, ...adds]))

  const allItems = useMemo(() => [...(starterPack.data ?? []), ...customItems], [starterPack.data, customItems])
  const tabItems = allItems.filter((item) => (item.stock_mode ?? 'buy_regularly') === tab)
  const groups = tab === 'always_on_hand' ? PANTRY_GROUPS : WEEKLY_GROUPS
  const pantryItems = allItems.filter((item) => item.stock_mode === 'always_on_hand')

  const toggle = (item: StaplePreset) => {
    const key = itemKey(item)
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const addCustom = () => {
    const display_name = customName.trim()
    if (!display_name) return
    const item: StaplePreset = {
      display_name,
      default_quantity: 1,
      default_unit: null,
      category: tab === 'always_on_hand' ? 'pantry' : 'other',
      staple_group: tab === 'always_on_hand' ? 'pantry_core' : 'household',
      cadence: 'weekly',
      stock_mode: tab,
    }
    setCustomItems((current) => [...current, item])
    setSelected((current) => new Set(current).add(itemKey(item)))
    setCustomName('')
  }

  const save = useMutation({
    mutationFn: async () => {
      const items = allItems.filter((item) => selected.has(itemKey(item))).map((item) => ({
        display_name: item.display_name,
        default_quantity: item.default_quantity,
        default_unit: item.default_unit,
        category: item.category,
        staple_group: item.staple_group,
        cadence: item.cadence,
        stock_mode: item.stock_mode ?? 'buy_regularly',
        is_active: true,
      }))
      if (items.length) {
        const { error } = await api.POST('/api/v1/staples/bulk', { body: { items } })
        if (error) throw new Error(errorMessage(error))
      }
    },
    onSuccess: async () => {
      // The staples now exist, so pin the selection or Back would drop the untouched default.
      updateWizardDraft(householdId, { staples: { customName, tab, selected: [...selected], customItems } })
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      onDone()
    },
  })

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="staples-step-heading">
      <div>
        <div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div>
        <h2 id="staples-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">What basics do you already keep on hand?</h2>
        <p className="muted mt-1 text-sm">We'll automatically mark pantry basics as 'already at home' so they don't clutter your grocery list.</p>
      </div>
      {starterPack.error && <p role="alert" className="error-banner">Could not load starter staples: {starterPack.error.message}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        {presetCards.map((card) => (
          <button key={card.title} type="button" aria-pressed={card.state} disabled={loading} className={`flex min-h-14 items-start gap-3 rounded-xl border p-4 text-left transition-colors disabled:opacity-60 ${card.state ? 'border-emerald-600 bg-emerald-50 dark:border-emerald-500 dark:bg-emerald-950/50' : 'border-stone-300 hover:border-stone-400 dark:border-stone-700 dark:hover:border-stone-500'}`} onClick={() => togglePreset(card)}>
            <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${card.state ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-stone-400 dark:border-stone-600'}`} aria-hidden="true">
              {card.state === 'mixed' ? <span className="h-0.5 w-2.5 bg-current" /> : card.state && <Check className="size-3.5" />}
            </span>
            <span className="min-w-0"><span className="block text-sm font-semibold">{card.title}</span><span className="muted mt-1 block text-xs">{card.description}</span></span>
          </button>
        ))}
      </div>

      <button type="button" className="btn btn-secondary min-h-11 max-w-full" aria-expanded={showItems} onClick={() => setShowItems((open) => !open)}>
        Fine-tune individual items ({selected.size} selected)<ChevronDown className={`size-4 shrink-0 transition-transform ${showItems ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      <SmoothDisclosure open={showItems}>
        <div className="min-w-0 p-1">
          <div className="flex items-end gap-1 border-b border-stone-200 dark:border-stone-700" role="tablist" aria-label="Staple types">
            {(['always_on_hand', 'buy_regularly'] as StockMode[]).map((mode) => {
              const count = [...selected].filter((key) => key.startsWith(`${mode}:`)).length
              const active = tab === mode
              return (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  id={`staples-tab-${mode}`}
                  aria-controls={`staples-panel-${mode}`}
                  className={active
                    ? '-mb-px inline-flex min-w-0 items-center gap-1.5 rounded-t-xl border border-b-0 border-stone-200 bg-white px-3 py-2.5 text-sm font-semibold text-emerald-700 sm:px-4 dark:border-stone-700 dark:bg-stone-900 dark:text-emerald-300'
                    : 'inline-flex min-w-0 items-center gap-1.5 rounded-t-xl border border-transparent px-3 py-2.5 text-sm font-medium text-stone-600 hover:bg-stone-100/70 hover:text-stone-900 sm:px-4 dark:text-stone-400 dark:hover:bg-stone-800/60 dark:hover:text-stone-200'}
                  onClick={() => setTab(mode)}
                >
                  <span className="truncate">{mode === 'always_on_hand' ? 'Always in my pantry' : 'Buy regularly'}</span>
                  {count > 0 && <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">{count}</span>}
                </button>
              )
            })}
          </div>
          <div role="tabpanel" id={`staples-panel-${tab}`} aria-labelledby={`staples-tab-${tab}`} className="space-y-4 rounded-b-xl rounded-tr-xl border border-t-0 border-stone-200 bg-white p-4 dark:border-stone-700 dark:bg-stone-900">
            <p className="muted text-sm">{tab === 'always_on_hand' ? "Auto-marked 'Already Have It' on your weekly shopping list." : 'Auto-added to every weekly shopping list.'}</p>

            {tab === 'always_on_hand' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-secondary px-3 py-1.5 text-sm" onClick={() => setSelected((current) => new Set([...current, ...pantryItems.map(itemKey)]))}>Select all standard basics</button>
                <button type="button" className="btn btn-secondary px-3 py-1.5 text-sm" onClick={() => setSelected((current) => new Set([...current].filter((key) => !key.startsWith('always_on_hand:'))))}>Clear</button>
              </div>
            )}

            {loading ? <p className="muted text-sm">Loading staples…</p> : (
              <div className="space-y-4">
                {groups.map(([group, label]) => {
                  const items = tabItems.filter((item) => item.staple_group === group)
                  if (!items.length) return null
                  return (
                    <div key={group}>
                      <h3 className="mb-2 text-sm font-semibold">{label}</h3>
                      <div className="flex flex-wrap gap-2">
                        {items.map((item) => (
                          <button key={itemKey(item)} type="button" aria-pressed={selected.has(itemKey(item))} className={chipClass(selected.has(itemKey(item)))} onClick={() => toggle(item)}>{item.display_name}</button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); addCustom() }}>
              <input className="input" placeholder={tab === 'always_on_hand' ? 'Add pantry item…' : 'Add weekly staple…'} aria-label="Add custom staple" value={customName} onChange={(event) => setCustomName(event.target.value)} />
              <button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button>
            </form>
          </div>
        </div>
      </SmoothDisclosure>

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
          <button type="button" className="btn btn-secondary min-h-11" onClick={onDone}>Skip for now</button>
          <button type="button" className="btn btn-primary min-h-11" disabled={save.isPending || loading} onClick={() => save.mutate()}>Save Staples & Continue<ArrowRight className="size-4" aria-hidden="true" /></button>
        </div>
      </OnboardingStepFooter>
    </section>
  )
}
