import type { ReactNode } from 'react'

export function OnboardingStepFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 mt-6 -mx-5 border-t border-stone-200 bg-white/95 px-5 py-3 backdrop-blur md:bottom-0 dark:border-stone-800 dark:bg-stone-900/95">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">{children}</div>
    </div>
  )
}
