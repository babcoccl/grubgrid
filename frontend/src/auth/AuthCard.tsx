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
      <div className="flex w-full max-w-sm items-center justify-between">
        <span className="flex items-center gap-2 text-lg font-semibold">
          <img src="/favicon.svg" alt="" className="size-7" />
          SupperGrid
        </span>
        <ThemeToggle />
      </div>
      <main className="card w-full max-w-sm">
        <h1 className="font-editorial mb-4 text-2xl md:text-3xl">{title}</h1>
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
      </main>
    </div>
  )
}

export const authLinkClass = 'font-medium text-emerald-700 hover:underline dark:text-emerald-400'
