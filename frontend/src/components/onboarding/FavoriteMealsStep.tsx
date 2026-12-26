import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ChevronDown, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { api, errorMessage, type Schemas } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { SmoothDisclosure } from '../SmoothDisclosure'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { readWizardDraft, updateWizardDraft, type WizardDraft } from './wizardDraft'
import { applyQuickWeeknights, chipClass, hasQuickWeeknights, normalizeRootDomain, toggleValue, unique, type MinutesByDay } from './wizardUtils'

const BLOG_SUGGESTIONS = ['budgetbytes.com', 'skinnytaste.com', 'seriouseats.com', 'halfbakedharvest.com', 'recipetineats.com', 'sallysbakingaddiction.com']
const INSPIRATION = ['Beef tacos', 'Spaghetti & meatballs', 'Sheet-pan chicken & broccoli', 'Cheeseburgers', 'Chicken stir-fry', 'Baked salmon']

const MEAL_STYLES: { value: NonNullable<Schemas['HouseholdOut']['health_focus']>; label: string; helper: string }[] = [
  { value: 'flexible', label: 'Flexible & Comfort-Friendly', helper: 'Hearty classics, cozy pastas, casseroles, and crowd-pleasing favorites.' },
  { value: 'balanced', label: 'Balanced Everyday', helper: 'A mix of comforting weeknight staples and fresh, veggie-paired dinners.' },
  { value: 'healthy', label: 'Health-Forward & Whole-Food', helper: 'Lean proteins, generous vegetables, whole grains, and lighter sauces most nights.' },
]
const NUTRITION_PRIORITIES = [
  ['high_protein', 'High-Protein', 'Filling, protein-centered mains'],
  ['veggie_forward', 'Veggie-Forward', 'Extra vegetables built into every plate'],
  ['whole_foods', 'Whole / Minimally Processed', 'Fresh ingredients over packaged shortcuts'],
  ['lower_carb', 'Lighter / Lower-Carb', 'Skips heavy starches when possible'],
  ['budget_friendly', 'Budget-Friendly', 'Affordable everyday ingredients & deals'],
] as const

function optionClass(selected: boolean) {
  return `min-h-11 min-w-0 rounded-xl border p-3 text-left transition-colors ${
    selected
      ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200'
      : 'border-stone-300 hover:border-stone-400 dark:border-stone-700 dark:hover:border-stone-500'
  }`
}

export function FavoriteMealsStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const { session, refreshSession } = useAuth()
  const queryClient = useQueryClient()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => readWizardDraft(householdId)?.favoriteMeals)
  const [cuisines, setCuisines] = useState<string[]>(initialDraft?.selectedCuisines ?? session?.household.preferred_cuisines ?? [])
  const [sites, setSites] = useState<string[]>(initialDraft?.selectedBlogs ?? session?.household.preferred_recipe_sites ?? [])
  const [siteInput, setSiteInput] = useState(initialDraft?.customBlog ?? '')
  const [recipeUrlList, setRecipeUrlList] = useState<string[]>(initialDraft?.recipeUrlList ?? [])
  const [recipeUrlInput, setRecipeUrlInput] = useState(initialDraft?.recipeUrlInput ?? '')
  const [recipeUrlError, setRecipeUrlError] = useState<string | null>(null)
  const [favoriteMeals, setFavoriteMeals] = useState(initialDraft?.manualMeals ?? '')
  const [importedEntries, setImportedEntries] = useState<string[]>(initialDraft?.importedEntries ?? [])

  const [healthFocus, setHealthFocus] = useState(initialDraft?.healthFocus ?? session?.household.health_focus ?? 'balanced')
  const [nutritionGoals, setNutritionGoals] = useState<string[]>(initialDraft?.nutritionGoals ?? session?.household.nutrition_goals ?? [])
  const [quickChoice, setQuickChoice] = useState<boolean | null>(initialDraft?.quickWeeknights ?? null)
  const [kidForksChoice, setKidForksChoice] = useState<boolean | null>(initialDraft?.enableKidForks ?? null)
  const [minutesBeforeQuick, setMinutesBeforeQuick] = useState<MinutesByDay>(initialDraft?.minutesBeforeQuick ?? {})
  const [showImports, setShowImports] = useState(Boolean(sites.length || siteInput || recipeUrlList.length || recipeUrlInput || favoriteMeals.trim()))
  const [nudged, setNudged] = useState(false)
  const cuisineHeadingRef = useRef<HTMLHeadingElement>(null)

  const draft: NonNullable<WizardDraft['favoriteMeals']> = {
    recipeUrlList,
    recipeUrlInput,
    manualMeals: favoriteMeals,
    selectedBlogs: sites,
    customBlog: siteInput,
    selectedCuisines: cuisines,
    importedEntries,
    healthFocus,
    nutritionGoals,
    quickWeeknights: quickChoice,
    enableKidForks: kidForksChoice,
    minutesBeforeQuick,
  }
  const draftJson = JSON.stringify(draft)
  useEffect(() => {
    updateWizardDraft(householdId, { favoriteMeals: JSON.parse(draftJson) as typeof draft })
  }, [householdId, draftJson])

  const peopleQuery = useQuery({
    queryKey: ['household-people'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/people')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const fetchSchedule = async () => {
    const { data, error } = await api.GET('/api/v1/households/schedule')
    if (error) throw new Error(errorMessage(error))
    return data ?? []
  }
  const scheduleQuery = useQuery({ queryKey: ['weekly-schedule'], queryFn: fetchSchedule })
  const quickWeeknights = quickChoice ?? hasQuickWeeknights(scheduleQuery.data ?? [])
  const hasKids = (peopleQuery.data ?? []).some((person) => person.is_active && person.role === 'kid')
  // Forks default to on server-side, so a stored `false` is an earlier opt-out worth keeping.
  const enableKidForks = kidForksChoice ?? (hasKids && session?.household.enable_kid_forks !== false)

  const cuisinesQuery = useQuery({
    queryKey: ['cuisine-catalog'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/cuisines')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  const addSite = (value: string) => {
    const domain = normalizeRootDomain(value)
    if (domain) setSites((current) => unique([...current, domain]).slice(0, 20))
    setSiteInput('')
  }

  const isValidUrl = (value: string) => {
    if (!/^https?:\/\//i.test(value)) return false
    try {
      new URL(value)
      return true
    } catch {
      return false
    }
  }

  const addRecipeUrls = (raw: string) => {
    const entries = raw.split(/\s+/).map((entry) => entry.trim()).filter(Boolean)
    if (!entries.length) return
    const invalid = entries.filter((entry) => !isValidUrl(entry))
    if (invalid.length) {
      setRecipeUrlError('Enter a full recipe URL starting with https:// or http://')
      return
    }
    setRecipeUrlError(null)
    setRecipeUrlList((current) => unique([...current, ...entries]).slice(0, 30))
    setRecipeUrlInput('')
  }

  const pendingInputUrls = recipeUrlInput.split(/\s+/).map((entry) => entry.trim()).filter((entry) => entry && isValidUrl(entry))
  const mealEntries = () => unique([
    ...recipeUrlList,
    ...pendingInputUrls,
    ...favoriteMeals.split('\n'),
  ]).slice(0, 30)
  const hasTasteBias = cuisines.length > 0 || mealEntries().length > 0

  const save = useMutation({
    mutationFn: async () => {
      const { error: patchError } = await api.PATCH('/api/v1/households/current', {
        body: {
          health_focus: healthFocus,
          nutrition_goals: nutritionGoals,
          // An untouched, kid-free household keeps the server default so kids added later still get forks.
          ...(kidForksChoice !== null || hasKids ? { enable_kid_forks: enableKidForks } : {}),
          preferred_cuisines: cuisines.slice(0, 20),
          preferred_recipe_sites: sites.slice(0, 20),
        },
      })
      if (patchError) throw new Error(errorMessage(patchError))
      if (quickChoice !== null) {
        const { days, before, changed } = applyQuickWeeknights(await fetchSchedule(), quickChoice, minutesBeforeQuick)
        if (changed) {
          const { error } = await api.PUT('/api/v1/households/schedule', { body: { days } })
          if (error) throw new Error(errorMessage(error))
          setMinutesBeforeQuick(before)
          updateWizardDraft(householdId, { favoriteMeals: { ...draft, minutesBeforeQuick: before } })
        }
      }
      const entries = mealEntries().filter((entry) => !importedEntries.includes(entry))
      if (entries.length) {
        const { error } = await api.POST('/api/v1/meals/bulk', { body: { entries, auto_enrich: true } })
        if (error) throw new Error(errorMessage(error))
      }
      return entries
    },
    onSuccess: async (submittedEntries) => {
      if (submittedEntries.length) {
        const nextImportedEntries = unique([...importedEntries, ...submittedEntries])
        setImportedEntries(nextImportedEntries)
        updateWizardDraft(householdId, {
          favoriteMeals: { ...(readWizardDraft(householdId)?.favoriteMeals ?? draft), importedEntries: nextImportedEntries },
        })
      }
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['meals'] }), queryClient.invalidateQueries({ queryKey: ['weekly-schedule'] })])
      onDone()
    },
  })

  const submit = () => {
    if (hasTasteBias) return save.mutate()
    setNudged(true)
    cuisineHeadingRef.current?.scrollIntoView({ block: 'start' })
    cuisineHeadingRef.current?.focus({ preventScroll: true })
  }

  const priorities = [
    { key: 'quick', label: 'Quick weeknights (≤ 30 min)', helper: 'Aim for 30-minute active cook times Mon–Fri', on: quickWeeknights, toggle: () => setQuickChoice(!quickWeeknights) },
    ...NUTRITION_PRIORITIES.map(([key, label, helper]) => ({ key, label, helper, on: nutritionGoals.includes(key), toggle: () => setNutritionGoals((current) => toggleValue(current, key)) })),
    { key: 'kid_forks', label: 'Kid-Friendly Forks', helper: 'Easy side-by-side tweaks for picky eaters', on: enableKidForks, toggle: () => setKidForksChoice(!enableKidForks) },
  ]

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="favorites-step-heading">
      <div>
        <h2 id="favorites-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">What does your family enjoy for dinner?</h2>
        <p className="muted mt-1 text-sm">Tell us your weeknight vibe and favorite cuisines—SupperGrid will build a varied first week automatically.</p>
      </div>

      <div>
        <h3 className="text-sm font-semibold">Overall meal style</h3>
        <div role="radiogroup" aria-label="Overall meal style" className="mt-2 grid gap-2 sm:grid-cols-3">
          {MEAL_STYLES.map(({ value, label, helper }) => (
            <label key={value} className={`relative cursor-pointer focus-within:ring-2 focus-within:ring-emerald-600/40 ${optionClass(healthFocus === value)}`}>
              <input type="radio" name="meal-style" className="sr-only" checked={healthFocus === value} onChange={() => setHealthFocus(value)} />
              <span className="block text-sm font-semibold">{label}</span>
              <span className="muted mt-1 block text-xs">{helper}</span>
            </label>
          ))}
        </div>
      </div>

      <div role="group" aria-labelledby="priorities-heading">
        <h3 id="priorities-heading" className="text-sm font-semibold">What matters most on weeknights? <span className="muted font-normal">(pick any that fit)</span></h3>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {priorities.map(({ key, label, helper, on, toggle }) => (
            <button key={key} type="button" aria-pressed={on} className={`flex flex-col items-start ${optionClass(on)}`} onClick={toggle}>
              <span className="block text-sm font-semibold">{label}</span>
              <span className="muted mt-0.5 block text-xs">{helper}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 ref={cuisineHeadingRef} tabIndex={-1} className="scroll-mt-20 text-sm font-semibold outline-none">Which cuisines & dinner styles do you enjoy?</h3>
          <span role="status" className={`rounded-full px-2.5 py-1 text-xs font-medium ${cuisines.length >= 2 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'}`}>
            {cuisines.length >= 2 ? `Great mix — ${cuisines.length} selected` : `${cuisines.length} selected · Pick at least 2 for great variety`}
          </span>
        </div>
        <p className="muted mt-1 text-sm">Pick at least 2–3 styles so your weekly menu reflects what you actually love.</p>
        {cuisinesQuery.error && <p role="alert" className="error-banner mt-2">Could not load cuisines: {cuisinesQuery.error.message}</p>}
        {nudged && !hasTasteBias && (
          <p role="alert" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Pick at least 1–2 cuisines you enjoy so SupperGrid knows what kind of dinners to suggest.</p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {(cuisinesQuery.data ?? []).map((cuisine) => (
            <button key={cuisine.slug} type="button" aria-pressed={cuisines.includes(cuisine.slug)} className={`${chipClass(cuisines.includes(cuisine.slug))} min-h-11`} onClick={() => setCuisines((current) => toggleValue(current, cuisine.slug))}>{cuisine.label}</button>
          ))}
        </div>
      </div>

      <div>
        <button type="button" className="btn btn-secondary min-h-11 max-w-full text-left" aria-expanded={showImports} onClick={() => setShowImports((open) => !open)}>
          <Plus className="size-4 shrink-0" aria-hidden="true" />Already have favorite recipes or food blogs? (optional)
          <ChevronDown className={`size-4 shrink-0 transition-transform ${showImports ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        <SmoothDisclosure open={showImports}>
          <div className="space-y-5 px-1 pt-4 pb-1">
            <div>
              <h3 className="text-sm font-semibold">Quick family standbys</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {INSPIRATION.map((idea) => (
                  <button key={idea} type="button" aria-pressed={favoriteMeals.split('\n').includes(idea)} className={chipClass(favoriteMeals.split('\n').includes(idea))} onClick={() => setFavoriteMeals((current) => current.split('\n').includes(idea) ? current.split('\n').filter((line) => line !== idea).join('\n') : `${current}${current.trim() ? '\n' : ''}${idea}`)}>{idea}</button>
                ))}
              </div>
            </div>
            <div className="min-w-0">
              <label htmlFor="recipe-url-input" className="block text-sm font-medium">Recipe URLs</label>
              <form className="mt-1 flex gap-2" onSubmit={(event) => { event.preventDefault(); addRecipeUrls(recipeUrlInput) }}>
                <input
                  id="recipe-url-input"
                  className="input min-w-0 flex-1"
                  type="text"
                  inputMode="url"
                  aria-label="Recipe URL"
                  placeholder="https://www.budgetbytes.com/..."
                  value={recipeUrlInput}
                  onChange={(event) => { setRecipeUrlInput(event.target.value); setRecipeUrlError(null) }}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData('text')
                    if (/\s/.test(text.trim())) {
                      // single-line inputs strip pasted newlines, so handle batch pastes before the browser merges the links
                      event.preventDefault()
                      const input = event.currentTarget
                      const start = input.selectionStart ?? recipeUrlInput.length
                      const end = input.selectionEnd ?? recipeUrlInput.length
                      // a paste replaces the current selection; keep each whitespace-separated remainder
                      // token only when it is itself a complete valid URL — partial draft fragments must
                      // not merge into an unintended link or block the pasted batch
                      const remainder = (recipeUrlInput.slice(0, start) + recipeUrlInput.slice(end)).trim()
                      const kept = remainder.split(/\s+/).filter((token) => token && isValidUrl(token))
                      addRecipeUrls([...kept, text].join(' '))
                    }
                  }}
                />
                <button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button>
              </form>
              {recipeUrlError && <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{recipeUrlError}</p>}
              {recipeUrlList.length > 0 ? (
                <ul aria-label="Added recipe URLs" className="mt-2 space-y-1.5">
                  {recipeUrlList.map((url) => (
                    <li key={url} className="flex min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs dark:border-stone-800 dark:bg-stone-950/40">
                      <span className="min-w-0 flex-1 truncate"><strong>{(() => { try { return new URL(url).hostname } catch { return url } })()}</strong> {url}</span>
                      <button type="button" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full p-0.5 text-stone-500 hover:bg-stone-200 hover:text-stone-800 dark:hover:bg-stone-800 dark:hover:text-stone-200" aria-label={`Remove ${url}`} onClick={() => setRecipeUrlList((current) => current.filter((item) => item !== url))}><X className="size-3.5" aria-hidden="true" /></button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted mt-1 text-xs">Paste a link and click Add — repeat for as many recipes as you'd like.</p>
              )}
            </div>
            <div>
              <h3 className="text-sm font-semibold">Favorite food blogs</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {BLOG_SUGGESTIONS.map((site) => (
                  <button key={site} type="button" aria-pressed={sites.includes(site)} className={chipClass(sites.includes(site))} onClick={() => setSites((current) => current.includes(site) ? current.filter((item) => item !== site) : [...current, site])}>{site}</button>
                ))}
                {sites.filter((site) => !BLOG_SUGGESTIONS.includes(site)).map((site) => (
                  <button key={site} type="button" aria-pressed={true} className={chipClass(true)} onClick={() => setSites((current) => current.filter((item) => item !== site))}>{site}</button>
                ))}
              </div>
              <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); addSite(siteInput) }}>
                <input className="input" placeholder="blogginggreatrecipes.com" aria-label="Add food blog domain" value={siteInput} onChange={(event) => setSiteInput(event.target.value)} />
                <button type="submit" className="btn btn-secondary shrink-0"><Plus className="size-4" aria-hidden="true" />Add</button>
              </form>
            </div>
            <label className="block text-sm font-medium">Type your own favorite meals<textarea aria-label="Manual favorite meals" className="input mt-1 min-h-32" placeholder={'Beef tacos — plain beef for kids, frozen Spanish rice\nSheet-pan chicken & broccoli'} value={favoriteMeals} onChange={(event) => setFavoriteMeals(event.target.value)} /></label>
          </div>
        </SmoothDisclosure>
      </div>

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
          <button type="button" className="btn btn-secondary min-h-11" onClick={onDone}>Skip for now</button>
          <button type="button" className="btn btn-primary min-h-11" disabled={save.isPending} onClick={submit}>Save & Continue<ArrowRight className="size-4" aria-hidden="true" /></button>
        </div>
      </OnboardingStepFooter>
    </section>
  )
}
