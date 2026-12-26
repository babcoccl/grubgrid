import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { api, errorMessage, type Schemas } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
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

function itemKey(item: Pick<StaplePreset, 'display_name' | 'stock_mode'>) {
  return `${item.stock_mode ?? 'buy_regularly'}:${item.display_name.toLowerCase()}`
}

export function StaplesStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => readWizardDraft(householdId)?.staples)
  const [tab, setTab] = useState<StockMode>(initialDraft?.tab ?? 'always_on_hand')
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialDraft?.selected ?? []))
  const [customItems, setCustomItems] = useState<StaplePreset[]>(initialDraft?.customItems ?? [])
  const [customName, setCustomName] = useState(initialDraft?.customName ?? '')

  useEffect(() => {
    updateWizardDraft(householdId, {
      staples: {
        customName,
        tab,
        selected: [...selected],
        customItems,
      },
    })
  }, [householdId, customName, tab, selected, customItems])

  const starterPack = useQuery({
    queryKey: ['starter-pack'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/staples/starter-pack')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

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
      await queryClient.invalidateQueries({ queryKey: ['staples'] })
      onDone()
    },
  })

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="staples-step-heading">
      <div>
        <div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div>
        <h2 id="staples-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">Pantry & weekly staples</h2>
        <p className="muted mt-1 text-sm">A few taps now keeps basic ingredients off your shopping list and weekly regulars on it.</p>
      </div>
      {starterPack.error && <p role="alert" className="error-banner">Could not load starter staples: {starterPack.error.message}</p>}

      <div className="min-w-0">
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

          {starterPack.isPending ? <p className="muted text-sm">Loading staples…</p> : (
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

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
          <button type="button" className="btn btn-secondary min-h-11" onClick={onDone}>Skip for now</button>
          <button type="button" className="btn btn-primary min-h-11" disabled={save.isPending || starterPack.isPending} onClick={() => save.mutate()}>Save Staples & Continue<ArrowRight className="size-4" aria-hidden="true" /></button>
        </div>
      </OnboardingStepFooter>
    </section>
  )
}
