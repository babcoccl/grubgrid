import type { ReactNode } from 'react'

export function OnboardingStepFooter({ children }: { children: ReactNode }) {
  return (
    <div data-step-footer className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] surface-floating z-20 mt-6 -mx-5 border-t border-stone-200 px-5 py-3 md:bottom-0 dark:border-stone-800">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">{children}</div>
    </div>
  )
}
