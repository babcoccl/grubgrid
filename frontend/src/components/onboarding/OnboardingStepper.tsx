import { Check } from 'lucide-react'

const STEPS = ['Household', 'Allergies & Likes', 'Favorites', 'Staples', 'Stores']

export function OnboardingStepper({ step }: { step: number }) {
  return (
    <div className="mb-6">
      <ol className="flex min-w-0 items-center gap-1.5 sm:gap-2" aria-label="Onboarding progress">
        {STEPS.map((label, index) => {
          const number = index + 1
          return (
            <li key={label} className="flex min-w-0 flex-1 items-center gap-1.5 last:flex-none sm:gap-2">
              <span
                className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  number <= step ? 'bg-emerald-600 text-white' : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
                }`}
                aria-current={number === step ? 'step' : undefined}
              >
                {number < step ? <Check className="size-4" aria-hidden="true" /> : number}
              </span>
              <span className="hidden truncate text-xs font-medium sm:block">{label}</span>
              {number < STEPS.length && <span className="h-px min-w-2 flex-1 bg-stone-200 dark:bg-stone-700" aria-hidden="true" />}
            </li>
          )
        })}
      </ol>
      <p className="mt-2 text-sm font-semibold sm:hidden">
        {`Step ${step} of ${STEPS.length} · ${STEPS[step - 1]}`}
      </p>
    </div>
  )
}
