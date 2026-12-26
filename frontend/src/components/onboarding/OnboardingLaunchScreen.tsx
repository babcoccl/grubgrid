import { useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { api, errorMessage, type Schemas } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'

type StageKey = 'profile' | 'deals' | 'plan' | 'recipes' | 'shopping'
type StageStatus = 'waiting' | 'active' | 'done' | 'warning' | 'failed'

type Stage = {
  key: StageKey
  title: string
  detail: string
  status: StageStatus
}

type MealProgress = {
  id: string
  title: string
  status: string
}

const initialStages = (zip: string): Stage[] => [
  { key: 'profile', title: 'Setting up your family profile', detail: 'Learning your family\u2019s tastes and kitchen setup…', status: 'waiting' },
  { key: 'deals', title: 'Checking local grocery deals', detail: zip ? `Looking up weekly sales near ${zip}…` : 'Skipped — no ZIP code added.', status: 'waiting' },
  { key: 'plan', title: 'Picking your first week of dinners', detail: 'Balancing your preferences, deals, and fresh ideas…', status: 'waiting' },
  { key: 'recipes', title: 'Writing recipes', detail: 'Preparing recipes…', status: 'waiting' },
  { key: 'shopping', title: 'Building your shopping list', detail: 'Gathering ingredients and checking off pantry basics…', status: 'waiting' },
]

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

export function OnboardingLaunchScreen({ zip }: { zip: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { refreshSession } = useAuth()
  const [stages, setStages] = useState<Stage[]>(() => initialStages(zip))
  const [meals, setMeals] = useState<MealProgress[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [canContinue, setCanContinue] = useState(false)
  const [allSet, setAllSet] = useState(false)
  const [blockedDinnerTitles, setBlockedDinnerTitles] = useState<string[]>([])
  const [replacing, setReplacing] = useState(false)
  const started = useRef(false)
  const exited = useRef(false)
  const replacementRunning = useRef(false)

  const updateStage = (key: StageKey, status: StageStatus, detail?: string) =>
    setStages((current) => current.map((stage) => stage.key === key ? { ...stage, status, detail: detail ?? stage.detail } : stage))

  const finishNavigation = async () => {
    await Promise.allSettled([
      queryClient.invalidateQueries({ queryKey: ['meal-plan'] }),
      queryClient.invalidateQueries({ queryKey: ['shopping-list'] }),
      queryClient.invalidateQueries({ queryKey: ['meals'] }),
      queryClient.invalidateQueries({ queryKey: ['staples'] }),
      queryClient.invalidateQueries({ queryKey: ['stores'] }),
      queryClient.invalidateQueries({ queryKey: ['household-profile'] }),
      refreshSession(),
    ])
    navigate('/')
  }

  const continueNow = () => {
    exited.current = true
    void finishNavigation()
  }

  const reportPipelineError = (error: unknown) => {
    if (exited.current) return
    setNotice(error instanceof Error ? error.message : 'Something went wrong while building your first week.')
    setCanContinue(true)
    setStages((current) => current.map((stage) => stage.status === 'active' ? { ...stage, status: 'failed' } : stage))
  }

  const generateWeek = async () => {
    const { data: generatedPlan, error: planError } = await api.POST('/api/v1/meal-plans/generate', { body: { avoid_current_plan: false, replace_locked: true, use_deals: true } })
    if (planError || !generatedPlan) throw new Error(errorMessage(planError, 'Could not generate your sample week.'))
    return generatedPlan
  }

  const finishPlanPipeline = async (plan: Schemas['MealPlanOut']) => {
    if (exited.current) return
    updateStage('recipes', 'active')

    let mealPlan: Schemas['MealPlanOut'] = plan
    let finalRecipeCount: number
    let consecutivePollErrors = 0
    for (;;) {
      if (exited.current) return
      const { data: current, error: currentError } = await api.GET('/api/v1/meal-plans/current')
      if (currentError) {
        consecutivePollErrors += 1
        if (consecutivePollErrors >= 5) {
          reportPipelineError(new Error('Lost connection while preparing your recipes. Continue to This Week and they will finish there.'))
          return
        }
        await sleep(1500)
        continue
      }
      consecutivePollErrors = 0
      if (current?.plan) mealPlan = current.plan
      const plannedMeals = [...new Map(
        mealPlan.slots
          .filter((slot) => slot.slot_type === 'planned_meal' && slot.meal)
          .map((slot) => [slot.meal!.id, { id: slot.meal!.id, title: slot.meal!.title, status: slot.meal!.enrichment_status }]),
      ).values()]
      setMeals(plannedMeals)
      const pending = plannedMeals.filter((meal) => meal.status === 'pending').length
      const failed = plannedMeals.filter((meal) => meal.status === 'failed').length
      const ready = plannedMeals.length - pending - failed
      finalRecipeCount = plannedMeals.length
      updateStage('recipes', 'active', `Preparing recipes: ${ready} of ${plannedMeals.length} ready…`)
      if (failed > 0) {
        updateStage('recipes', 'warning', `${failed} recipe${failed === 1 ? '' : 's'} need attention; you can continue and fix them from This Week.`)
        setCanContinue(true)
        setNotice('One or more recipes could not be prepared yet. You can continue now without getting stuck.')
        return
      }
      if (pending === 0) break
      await sleep(1500)
    }

    if (exited.current) return
    updateStage('recipes', 'done', `Preparing recipes: ${finalRecipeCount} recipes ready.`)
    updateStage('shopping', 'active')
    const { error: shoppingError } = await api.POST('/api/v1/shopping-lists/generate', { body: { allow_staples_only: false, include_optional_ingredients: true, include_routines: true, include_staples: true } })
    if (shoppingError) throw new Error(errorMessage(shoppingError, 'Could not populate your shopping list.'))
    updateStage('shopping', 'done')
    setAllSet(true)
    await sleep(800)
    if (!exited.current) await finishNavigation()
  }

  const replaceWithSafeWeek = async () => {
    if (replacementRunning.current || exited.current) return
    replacementRunning.current = true
    setReplacing(true)
    setNotice(null)
    updateStage('plan', 'active', 'Replacing allergy-blocked dinners with a safe week…')
    updateStage('shopping', 'waiting', 'Merging ingredients & auto-checking your pantry staples…')
    try {
      const plan = await generateWeek()
      if (exited.current) return
      updateStage('plan', 'done')
      await finishPlanPipeline(plan)
    } catch (error) {
      reportPipelineError(error)
    } finally {
      replacementRunning.current = false
      setReplacing(false)
    }
  }

  useEffect(() => {
    if (started.current) return
    started.current = true

    const run = async () => {
      try {
        updateStage('profile', 'active')
        const { error: profileError } = await api.POST('/api/v1/households/profile/generate')
        if (exited.current) return
        if (profileError) {
          updateStage('profile', 'warning', 'Profile generation hit a snag; SupperGrid will rebuild it automatically.')
          setNotice('Your household profile had a partial generation issue, but setup can continue.')
        } else updateStage('profile', 'done')

        updateStage('deals', 'active')
        if (!zip) updateStage('deals', 'warning', 'Skipped because no ZIP code was supplied.')
        else {
          const { error: dealsError } = await api.POST('/api/v1/deals/refresh')
          if (dealsError) {
            updateStage('deals', 'warning', 'Flyer scan is slow or unavailable right now; continuing without it.')
            setNotice('Weekly deals could not be scanned yet. Your week will still be planned.')
          } else updateStage('deals', 'done')
        }
        if (exited.current) return

        updateStage('plan', 'active')
        const { data: existingWeek, error: existingWeekError } = await api.GET('/api/v1/meal-plans/current')
        if (exited.current) return
        if (existingWeekError) throw new Error(errorMessage(existingWeekError, 'Could not check whether this week already has a plan.'))

        let plan: Schemas['MealPlanOut']
        if (existingWeek?.plan) {
          const blockedTitles = [...new Set(
            existingWeek.plan.slots
              .filter((slot) => slot.slot_type === 'planned_meal' && slot.safety?.status === 'blocked_allergen')
              .map((slot) => slot.meal?.title ?? 'Untitled dinner'),
          )]
          if (blockedTitles.length) {
            setBlockedDinnerTitles(blockedTitles)
            updateStage('plan', 'warning', `Allergy-blocked ${blockedTitles.length === 1 ? 'dinner needs' : 'dinners need'} review: ${blockedTitles.join(', ')}.`)
            updateStage('shopping', 'warning', 'Skipped until allergy-blocked dinners are replaced on This Week.')
            setNotice('Your existing week was preserved. Replace it with a safe week here, or continue and swap the flagged dinner slots manually.')
            setCanContinue(true)
            return
          }
          plan = existingWeek.plan
          updateStage('plan', 'done', 'This week already has a plan; preserving your saved dinners instead of replacing them.')
        } else {
          plan = await generateWeek()
          updateStage('plan', 'done')
        }
        if (exited.current) return
        await finishPlanPipeline(plan)
      } catch (error) {
        reportPipelineError(error)
      }
    }
    void run()
  })

  const activeIndex = stages.findIndex((stage) => stage.status === 'active')
  const readyCount = meals.filter((meal) => meal.status !== 'pending' && meal.status !== 'failed').length

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-2xl items-center py-6">
      <section className="card w-full min-w-0 space-y-5 overflow-hidden" aria-labelledby="launch-heading" aria-live="polite">
        <div className="text-center">
          <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            {allSet ? <Check className="size-7 motion-safe:animate-pulse" aria-hidden="true" /> : <LoaderCircle className="size-7 motion-safe:animate-spin" aria-hidden="true" />}
          </div>
          <h1 id="launch-heading" className="font-editorial">{allSet ? 'All set!' : 'Building your first week'}</h1>
          <p className="muted mt-1 text-sm">Getting your dinners, recipes, and shopping list ready.</p>
        </div>

        <ol>
          {stages.map((stage, index) => (
            <li key={stage.key} className="relative flex min-w-0 gap-3 pb-5 last:pb-0">
              {index < stages.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-7 -bottom-px left-3 w-px -translate-x-1/2 ${stage.status === 'done' ? 'bg-emerald-600' : 'bg-stone-300 dark:bg-stone-700'}`}
                />
              )}
              <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${stage.status === 'done' ? 'bg-emerald-600 text-white' : stage.status === 'active' ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : stage.status === 'failed' || stage.status === 'warning' ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'}`}>
                {stage.status === 'done' ? <Check className="size-4" aria-hidden="true" /> : stage.status === 'active' ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : stage.status === 'failed' || stage.status === 'warning' ? <CircleAlert className="size-4" aria-hidden="true" /> : index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">{stage.title}</h2>
                  {stage.key === 'recipes' && meals.length > 0 && <span className="muted text-xs">{readyCount} of {meals.length} ready</span>}
                </div>
                <p className="muted mt-0.5 text-xs">{stage.detail}</p>
                {stage.key === 'recipes' && meals.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {meals.map((meal) => (
                      <li key={meal.id} className="flex min-w-0 items-center gap-2 text-sm">
                        {meal.status === 'pending' ? <LoaderCircle className="size-4 shrink-0 text-amber-600 motion-safe:animate-spin" aria-hidden="true" /> : meal.status === 'failed' ? <CircleAlert className="size-4 shrink-0 text-red-600" aria-hidden="true" /> : <Check className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />}
                        <span className="truncate">{meal.title}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>

        {notice && <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{notice}</div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="muted text-xs">{activeIndex >= 0 ? 'This usually takes less than a minute.' : 'Finishing up…'}</span>
          <div className="flex flex-wrap gap-2">
            {blockedDinnerTitles.length > 0 && !allSet && (
              <button type="button" className="btn btn-primary" disabled={replacing} onClick={() => void replaceWithSafeWeek()}>Replace with a safe week</button>
            )}
            {canContinue && !allSet && <button type="button" className="btn btn-secondary" onClick={continueNow}>Continue to This Week now</button>}
          </div>
        </div>
      </section>
    </div>
  )
}
