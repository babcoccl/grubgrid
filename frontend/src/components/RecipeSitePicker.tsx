import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import { useId, useState } from 'react'

import { api, errorMessage, type Schemas } from '../api/client'
import { chipClass, normalizeRootDomain, toggleValue, unique } from './onboarding/wizardUtils'
import { SmoothDisclosure } from './SmoothDisclosure'

type RecipeSite = Schemas['RecipeSitePresetOut']

const RECOMMENDED_COUNT = 6
// The API keeps only the first 20 favorites, so extra picks would be dropped on save.
const MAX_SITES = 20

function rankRecommendedSites(catalog: RecipeSite[], cuisines: string[], vibes: string[]) {
  const score = (site: RecipeSite) =>
    3 * (site.cuisine_tags ?? []).filter((tag) => cuisines.includes(tag)).length +
    2 * (site.vibe_tags ?? []).filter((tag) => vibes.includes(tag)).length
  // Array sort is stable, so ties keep catalog order (popular all-rounders first).
  return [...catalog].sort((a, b) => score(b) - score(a))
}

export function RecipeSitePicker({
  selectedSites,
  onChange,
  mode,
  customInput,
  onCustomInputChange,
  recommendedCuisines = [],
  recommendedVibes = [],
  customInputLabel = 'Add food blog domain',
  customButtonLabel = 'Add',
}: {
  selectedSites: string[]
  onChange: (nextSites: string[]) => void
  mode: 'onboarding' | 'settings'
  customInput: string
  onCustomInputChange: (value: string) => void
  recommendedCuisines?: string[]
  recommendedVibes?: string[]
  customInputLabel?: string
  customButtonLabel?: string
}) {
  const settings = mode === 'settings'
  const [filter, setFilter] = useState(settings ? 'recommended' : 'all')
  const [browsing, setBrowsing] = useState(Boolean(customInput))
  const browseButtonId = useId()
  const catalogQuery = useQuery({
    queryKey: ['recipe-site-catalog'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/recipe-sites')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
    staleTime: Infinity,
  })

  const catalog = catalogQuery.data ?? []
  const byDomain = new Map(catalog.map((site) => [site.domain, site]))
  const ranked = rankRecommendedSites(catalog, recommendedCuisines, recommendedVibes)
  const recommendedFor = (selected: string[]) => {
    if (settings) return ranked.slice(0, RECOMMENDED_COUNT)
    const pinned = selected.flatMap((domain) => byDomain.get(domain) ?? [])
    return [...pinned, ...ranked.filter((site) => !selected.includes(site.domain))].slice(0, Math.max(RECOMMENDED_COUNT, pinned.length))
  }
  const recommended = recommendedFor(selectedSites)
  const visible = filter === 'recommended' ? recommended : catalog.filter((site) => filter === 'all' || site.category === filter)
  const filters: [string, string][] = [
    ...(settings ? [['recommended', 'Recommended'] as [string, string]] : []),
    ['all', settings ? `All (${catalog.length})` : 'All'],
    ...new Map<string, string>(catalog.map((site) => [site.category, site.category_label])),
  ]
  // Settings lists every favorite; onboarding only lists domains that have no card of their own.
  const pills = settings ? selectedSites : catalogQuery.isPending ? [] : selectedSites.filter((domain) => !byDomain.has(domain))
  const full = selectedSites.length >= MAX_SITES

  const toggleRecommended = (domain: string) => {
    const next = toggleValue(selectedSites, domain)
    // An unpicked card can drop out of the matches; keep keyboard focus in the picker.
    if (!recommendedFor(next).some((site) => site.domain === domain)) document.getElementById(browseButtonId)?.focus()
    onChange(next)
  }

  const cards = (label: string, sites: RecipeSite[], onToggle = (domain: string) => onChange(toggleValue(selectedSites, domain))) => (
    <div role="group" aria-label={label} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {sites.map((site) => {
        const selected = selectedSites.includes(site.domain)
        return (
          <button
            key={site.domain}
            type="button"
            aria-pressed={selected}
            disabled={full && !selected}
            onClick={() => onToggle(site.domain)}
            className={`flex min-h-14 min-w-0 cursor-pointer items-start gap-2 rounded-2xl border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-emerald-600/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
              selected
                ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600 dark:border-emerald-500 dark:bg-emerald-950/50 dark:ring-emerald-500'
                : 'border-stone-200 bg-white hover:border-stone-400 dark:border-stone-700 dark:bg-stone-900 dark:hover:border-stone-500'
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-bold">{site.name}</span>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700 dark:bg-stone-800 dark:text-stone-300">{site.category_label}</span>
              </span>
              <span className="muted mt-0.5 block text-xs wrap-anywhere">{site.domain}</span>
              <span className="mt-1 block text-xs leading-relaxed text-stone-600 dark:text-stone-300">{site.description}</span>
            </span>
            <Check className={`size-4 shrink-0 text-emerald-700 dark:text-emerald-400 ${selected ? '' : 'invisible'}`} aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )

  const filterPills = (
    <div role="group" aria-label="Filter food blogs by theme" className="flex flex-wrap gap-2">
      {filters.map(([value, label]) => (
        <button key={value} type="button" aria-pressed={filter === value} className={`${chipClass(filter === value)} min-h-11`} onClick={() => setFilter(value)}>{label}</button>
      ))}
    </div>
  )

  const customForm = (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const domain = normalizeRootDomain(customInput)
        if (domain) onChange(unique([...selectedSites, domain]))
        onCustomInputChange('')
      }}
    >
      <input className="input min-w-0 flex-1" placeholder="yourfavoriteblog.com" aria-label={customInputLabel} value={customInput} onChange={(event) => onCustomInputChange(event.target.value)} />
      <button type="submit" className="btn btn-secondary min-h-11 shrink-0" disabled={full}><Plus className="size-4" aria-hidden="true" />{customButtonLabel}</button>
    </form>
  )

  return (
    <div className="mt-3 min-w-0 space-y-3">
      {pills.length > 0 && (
        <ul aria-label="Selected food blogs" className="flex flex-wrap gap-2">
          {pills.map((domain) => (
            <li key={domain} className="max-w-full">
              <button type="button" aria-label={`Remove ${domain}`} className={`${chipClass(true)} min-h-11`} onClick={() => onChange(selectedSites.filter((site) => site !== domain))}>
                <span className="truncate">{byDomain.get(domain)?.name ?? domain}</span>
                <X className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {settings && selectedSites.length === 0 && <p className="muted text-sm">No favorite blogs yet.</p>}
      {full && <p role="status" className="muted text-sm">You've picked the maximum of {MAX_SITES} blogs. Remove one to add another.</p>}
      {catalogQuery.isPending && <p className="muted text-sm">Loading food blogs…</p>}
      {catalogQuery.error && <p role="alert" className="error-banner">Could not load food blogs: {catalogQuery.error.message}</p>}

      {settings ? (
        <>
          {catalog.length > 0 && filterPills}
          {cards('Food blogs', visible)}
          {customForm}
        </>
      ) : (
        <>
          {cards('Recommended food blogs', recommended, toggleRecommended)}
          <div>
            <button id={browseButtonId} type="button" className="btn btn-secondary min-h-11 max-w-full text-left" aria-expanded={browsing} onClick={() => setBrowsing((open) => !open)}>
              {catalog.length > 0 ? `Browse all ${catalog.length} blogs by theme` : 'Add a food blog'}
              <ChevronDown className={`size-4 shrink-0 transition-transform ${browsing ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            <SmoothDisclosure open={browsing}>
              <div className="space-y-3 px-1 pt-4 pb-1">
                {catalog.length > 0 && filterPills}
                {cards('All food blogs', visible)}
                {customForm}
              </div>
            </SmoothDisclosure>
          </div>
        </>
      )}
    </div>
  )
}
