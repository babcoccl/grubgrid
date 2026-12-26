import { CookingPot } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'

import { ThemeToggle } from '../theme/ThemeToggle'

interface Props {
  title: string
  submitLabel: string
  pending: boolean
  error: string | null
  onSubmit: () => void
  footer: ReactNode
  children: ReactNode
}

/** Centered card layout shared by the Login and Register pages. */
export function AuthCard({
  title,
  submitLabel,
  pending,
  error,
  onSubmit,
  footer,
  children,
}: Props) {
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit()
  }
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <div className="flex w-full max-w-sm justify-end">
        <ThemeToggle />
      </div>
      <main className="card w-full max-w-sm overflow-hidden p-0">
        <div className="surface-cream border-0 border-b px-5 py-6 text-center">
          <span
            aria-hidden="true"
            className="mx-auto flex size-14 items-center justify-center rounded-full border border-amber-300/80 bg-white text-emerald-700 dark:border-amber-800 dark:bg-stone-900 dark:text-emerald-300"
          >
            <CookingPot className="size-7" />
          </span>
          <h1 className="font-editorial mt-3">SupperGrid</h1>
          <p className="muted mt-1 text-sm">Plan the week&apos;s dinners and grocery run in minutes.</p>
        </div>
        <div className="p-5">
          <h2 className="mb-4 text-xl font-bold">{title}</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            {children}
            {error && (
              <p role="alert" className="error-banner">
                {error}
              </p>
            )}
            <button type="submit" disabled={pending} className="btn btn-primary w-full">
              {pending ? 'Please wait…' : submitLabel}
            </button>
          </form>
          <p className="muted mt-4 text-center text-sm">{footer}</p>
        </div>
      </main>
    </div>
  )
}

export const authLinkClass = 'font-medium text-emerald-700 hover:underline dark:text-emerald-400'
