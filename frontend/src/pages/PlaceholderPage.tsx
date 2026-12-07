import { Hourglass } from 'lucide-react'

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      <div className="card flex flex-col items-center gap-2 py-12 text-center">
        <Hourglass className="size-8 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        <p className="font-medium">Coming in Phase 1</p>
        <p className="muted text-sm">{title} will live here soon.</p>
      </div>
    </>
  )
}
