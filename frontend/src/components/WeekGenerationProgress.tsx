import { Check, CircleAlert, LoaderCircle } from 'lucide-react'
import type { Ref } from 'react'

export type GenerationMeal = {
  id: string
  title: string
  status: string
}

type StageStatus = 'waiting' | 'active' | 'done' | 'failed'

type Props = {
  planning: boolean
  meals: GenerationMeal[]
  ref?: Ref<HTMLHeadingElement>
}

export function WeekGenerationProgress({ planning, meals, ref }: Props) {
  const pending = meals.filter((meal) => meal.status === 'pending').length
  const failed = meals.filter((meal) => meal.status === 'failed').length
  const ready = meals.length - pending - failed

  const stage1: StageStatus = planning ? 'active' : 'done'
  const stage2: StageStatus = planning
    ? 'waiting'
    : pending > 0
      ? 'active'
      : failed > 0
        ? 'failed'
        : 'done'

  const stages: { key: string; title: string; detail: string; status: StageStatus }[] = [
    {
      key: 'plan',
      title: "Picking this week\u2019s dinners",
      detail: 'Balancing your favorites, weekly deals, and new ideas…',
      status: stage1,
    },
    {
      key: 'recipes',
      title: 'Writing recipes',
      detail:
        stage2 === 'waiting'
          ? 'Preparing recipes…'
          : stage2 === 'done'
            ? `Preparing recipes: ${meals.length} recipes ready.`
            : stage2 === 'failed'
              ? `${failed} recipe${failed === 1 ? '' : 's'} need attention; you can fix them right here on This Week.`
              : `Preparing recipes: ${ready} of ${meals.length} ready…`,
      status: stage2,
    },
  ]

  return (
    <div className="mt-5" role="status" aria-label="Planning this week">
      <div className="mx-auto max-w-2xl">
        <div className="text-center">
          <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            <LoaderCircle className="size-7 motion-safe:animate-spin" aria-hidden="true" />
          </div>
          <h3 ref={ref} tabIndex={-1} className="scroll-mt-20 font-editorial text-2xl outline-none">Planning this week</h3>
          <p className="muted mt-1 text-sm">Getting your dinners and recipes ready.</p>
        </div>

        <ol className="mt-5 space-y-3">
          {stages.map((stage, index) => (
            <li key={stage.key} className="flex min-w-0 gap-3 rounded-xl border border-stone-200 bg-white p-3 dark:border-stone-800 dark:bg-stone-900">
              <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${stage.status === 'done' ? 'bg-emerald-600 text-white' : stage.status === 'active' ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : stage.status === 'failed' ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'}`}>
                {stage.status === 'done' ? <Check className="size-4" aria-hidden="true" /> : stage.status === 'active' ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : stage.status === 'failed' ? <CircleAlert className="size-4" aria-hidden="true" /> : index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{stage.title}</h4>
                  {stage.key === 'recipes' && !planning && meals.length > 0 && <span className="muted text-xs">{ready} of {meals.length} ready</span>}
                </div>
                <p className="muted mt-0.5 text-xs">{stage.detail}</p>
                {stage.key === 'recipes' && !planning && meals.length > 0 && (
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
        <p className="muted mt-4 text-center text-xs">This usually takes less than a minute.</p>
      </div>
    </div>
  )
}
