import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

import { api, errorMessage, type Schemas } from '../../api/client'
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
  const [tab, setTab] = useState<StockMode>('always_on_hand')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [customItems, setCustomItems] = useState<StaplePreset[]>([])
  const [customName, setCustomName] = useState('')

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
    <section className="card space-y-5" aria-labelledby="staples-step-heading">
      <div>
        <div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div>
        <h2 id="staples-step-heading" className="font-semibold">Pantry & weekly staples</h2>
        <p className="muted mt-1 text-sm">A few taps now keeps basic ingredients off your shopping list and weekly regulars on it.</p>
      </div>
      {starterPack.error && <p role="alert" className="error-banner">Could not load starter staples: {starterPack.error.message}</p>}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Staple types">
        <button type="button" role="tab" aria-selected={tab === 'always_on_hand'} className={chipClass(tab === 'always_on_hand')} onClick={() => setTab('always_on_hand')}>Always in my pantry</button>
        <button type="button" role="tab" aria-selected={tab === 'buy_regularly'} className={chipClass(tab === 'buy_regularly')} onClick={() => setTab('buy_regularly')}>Buy regularly</button>
      </div>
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

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className="btn btn-secondary" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary" onClick={onDone}>Skip</button>
          <button type="button" className="btn btn-primary" disabled={save.isPending || starterPack.isPending} onClick={() => save.mutate()}>Save Staples & Continue<ArrowRight className="size-4" aria-hidden="true" /></button>
        </div>
      </div>
    </section>
  )
}
