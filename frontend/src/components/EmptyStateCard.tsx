import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function EmptyStateCard({
  icon: Icon,
  title,
  description,
  primaryAction,
  secondaryAction,
}: {
  icon: LucideIcon
  title: string
  description: ReactNode
  primaryAction: ReactNode
  secondaryAction?: ReactNode
}) {
  return (
    <section className="card surface-cream flex flex-col items-center px-5 py-10 text-center">
      <span
        aria-hidden="true"
        className="flex size-16 items-center justify-center rounded-full border border-amber-300/80 bg-white text-emerald-700 ring-4 ring-white/70 dark:border-amber-800 dark:bg-stone-900 dark:text-emerald-300 dark:ring-stone-900/50"
      >
        <Icon className="size-7" />
      </span>
      <h2 className="font-editorial mt-4 text-2xl wrap-anywhere">{title}</h2>
      <p className="muted mt-1.5 max-w-md text-sm">{description}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {primaryAction}
        {secondaryAction}
      </div>
    </section>
  )
}
