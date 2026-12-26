import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { readWizardDraft, updateWizardDraft } from './wizardDraft'
import { chipClass, normalizeRootDomain, unique } from './wizardUtils'

const BLOG_SUGGESTIONS = ['budgetbytes.com', 'skinnytaste.com', 'seriouseats.com', 'halfbakedharvest.com', 'recipetineats.com', 'sallysbakingaddiction.com']
const INSPIRATION = ['Beef tacos', 'Spaghetti & meatballs', 'Sheet-pan chicken & broccoli', 'Cheeseburgers', 'Chicken stir-fry', 'Baked salmon']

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

  useEffect(() => {
    updateWizardDraft(householdId, {
      favoriteMeals: {
        recipeUrlList,
        recipeUrlInput,
        manualMeals: favoriteMeals,
        selectedBlogs: sites,
        customBlog: siteInput,
        selectedCuisines: cuisines,
        importedEntries,
      },
    })
  }, [householdId, recipeUrlList, recipeUrlInput, favoriteMeals, sites, siteInput, cuisines, importedEntries])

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

  const save = useMutation({
    mutationFn: async () => {
      const { error: patchError } = await api.PATCH('/api/v1/households/current', {
        body: { preferred_cuisines: cuisines.slice(0, 20), preferred_recipe_sites: sites.slice(0, 20) },
      })
      if (patchError) throw new Error(errorMessage(patchError))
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
          favoriteMeals: {
            recipeUrlList,
            recipeUrlInput,
            manualMeals: favoriteMeals,
            selectedBlogs: sites,
            customBlog: siteInput,
            selectedCuisines: cuisines,
            importedEntries: nextImportedEntries,
          },
        })
      }
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['meals'] })])
      onDone()
    },
  })

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="favorites-step-heading">
      <div>
        <div className="mb-2 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">Optional</div>
        <h2 id="favorites-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">Favorite meals & recipe inspiration</h2>
        <p className="muted mt-1 text-sm">Give SupperGrid a head start, or skip and let it invent your first week.</p>
      </div>

      <div>
        <h3 className="text-sm font-semibold">Preferred cuisines</h3>
        {cuisinesQuery.error && <p role="alert" className="error-banner mt-2">Could not load cuisines: {cuisinesQuery.error.message}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {(cuisinesQuery.data ?? []).map((cuisine) => (
            <button key={cuisine.slug} type="button" aria-pressed={cuisines.includes(cuisine.slug)} className={chipClass(cuisines.includes(cuisine.slug))} onClick={() => setCuisines((current) => current.includes(cuisine.slug) ? current.filter((item) => item !== cuisine.slug) : [...current, cuisine.slug])}>{cuisine.label}</button>
          ))}
        </div>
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

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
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
        <div className="min-w-0">
          <label className="block text-sm font-medium">Manual favorite meals<textarea className="input mt-1 min-h-32" placeholder={'Beef tacos — plain beef for kids, frozen Spanish rice\nSheet-pan chicken & broccoli'} value={favoriteMeals} onChange={(event) => setFavoriteMeals(event.target.value)} /></label>
          <div className="mt-2 flex flex-wrap gap-2">
            {INSPIRATION.map((idea) => (
              <button key={idea} type="button" aria-pressed={favoriteMeals.split('\n').includes(idea)} className={chipClass(favoriteMeals.split('\n').includes(idea))} onClick={() => setFavoriteMeals((current) => current.split('\n').includes(idea) ? current.split('\n').filter((line) => line !== idea).join('\n') : `${current}${current.trim() ? '\n' : ''}${idea}`)}>{idea}</button>
            ))}
          </div>
        </div>
      </div>

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
          <button type="button" className="btn btn-secondary min-h-11" onClick={onDone}>Skip for now</button>
          <button type="button" className="btn btn-primary min-h-11" disabled={save.isPending} onClick={() => save.mutate()}>Save & Continue<ArrowRight className="size-4" aria-hidden="true" /></button>
        </div>
      </OnboardingStepFooter>
    </section>
  )
}
