import { ArrowRight, CookingPot, Heart, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'

import { useAuth } from '../auth/AuthContext'

type CelebrationAccent = {
  left: string
  top: string
  delay: string
  duration: string
  className: string
  children?: string
}

const CELEBRATION_ACCENTS: CelebrationAccent[] = [
  { left: '12%', top: '18%', delay: '0s', duration: '7.5s', className: 'text-xl text-amber-300/90', children: '✦' },
  { left: '18%', top: '72%', delay: '0.8s', duration: '8.5s', className: 'size-2 rounded-full bg-emerald-400/80' },
  { left: '24%', top: '30%', delay: '1.4s', duration: '9s', className: 'text-lg text-rose-300/80', children: '♥' },
  { left: '29%', top: '82%', delay: '0.4s', duration: '7s', className: 'text-base text-emerald-400/80', children: '✦' },
  { left: '34%', top: '12%', delay: '1.8s', duration: '8s', className: 'size-1.5 rounded-full bg-orange-300/90' },
  { left: '41%', top: '78%', delay: '1s', duration: '9.5s', className: 'text-lg text-amber-400/80', children: '✦' },
  { left: '48%', top: '10%', delay: '0.2s', duration: '8.8s', className: 'text-base text-rose-300/70', children: '♥' },
  { left: '55%', top: '84%', delay: '1.6s', duration: '7.8s', className: 'size-2 rounded-full bg-amber-300/90' },
  { left: '62%', top: '14%', delay: '0.9s', duration: '8.2s', className: 'text-xl text-emerald-400/80', children: '✦' },
  { left: '69%', top: '77%', delay: '1.9s', duration: '9.2s', className: 'text-lg text-orange-300/80', children: '♥' },
  { left: '75%', top: '26%', delay: '0.5s', duration: '7.4s', className: 'size-1.5 rounded-full bg-emerald-500/80' },
  { left: '81%', top: '66%', delay: '1.2s', duration: '8.7s', className: 'text-xl text-amber-300/90', children: '✦' },
  { left: '87%', top: '18%', delay: '1.5s', duration: '8.1s', className: 'text-base text-rose-300/80', children: '♥' },
  { left: '8%', top: '48%', delay: '2s', duration: '9.4s', className: 'size-2 rounded-full bg-amber-400/80' },
  { left: '91%', top: '48%', delay: '0.7s', duration: '7.9s', className: 'text-lg text-emerald-400/80', children: '✦' },
  { left: '16%', top: '88%', delay: '1.1s', duration: '8.4s', className: 'text-base text-orange-300/80', children: '✦' },
  { left: '84%', top: '86%', delay: '0.3s', duration: '9.1s', className: 'size-2 rounded-full bg-rose-300/80' },
  { left: '68%', top: '8%', delay: '1.7s', duration: '7.7s', className: 'size-1.5 rounded-full bg-amber-300/90' },
]

function readSeen(key: string) {
  try {
    return key !== '' && window.localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeSeen(key: string) {
  try {
    if (key !== '') window.localStorage.setItem(key, '1')
  } catch {
    // Restricted storage still dismisses for the current view.
  }
}

export function WelcomeEasterEggOverlay() {
  const { session } = useAuth()
  const welcome = session?.welcome_easter_egg
  const seenKey = session ? `suppergrid:welcome-easter-egg-seen:${session.user.id}` : ''
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const visible = Boolean(session && welcome && dismissedKey !== seenKey && !readSeen(seenKey))

  const dismiss = useCallback(() => {
    writeSeen(seenKey)
    setDismissedKey(seenKey)
  }, [seenKey])

  useEffect(() => {
    if (!visible) return
    primaryRef.current?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute('disabled'))
      const first = focusable[0]
      const last = focusable.at(-1)
      if (!first || !last) return
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', closeOnEscape)
    window.addEventListener('keydown', trapTab)
    return () => {
      window.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('keydown', trapTab)
    }
  }, [dismiss, visible])

  if (!session || !welcome || !visible) return null

  const confirmed = Boolean(session.household.allergies_confirmed_at)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-stone-950/65 p-4 backdrop-blur-sm">
      <div aria-hidden="true" className="sg-welcome-celebration pointer-events-none absolute inset-0 motion-reduce:hidden">
        {CELEBRATION_ACCENTS.map((accent, index) => {
          const style: CSSProperties = {
            left: accent.left,
            top: accent.top,
            animationDelay: accent.delay,
            animationDuration: accent.duration,
          }
          return (
            <span
              key={index}
              style={style}
              className={`absolute animate-[sg-welcome-float_8s_ease-in-out_infinite] ${accent.className}`}
            >
              {accent.children}
            </span>
          )
        })}
      </div>

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-easter-egg-title"
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-hidden rounded-3xl border border-amber-200/80 bg-stone-50 shadow-2xl dark:border-amber-800/60 dark:bg-stone-900"
      >
        <div className="h-2 bg-gradient-to-r from-emerald-700 via-emerald-600 to-amber-500" />
        <button
          type="button"
          aria-label="Close welcome message"
          onClick={dismiss}
          className="btn absolute right-3 top-4 z-10 min-h-11 min-w-11 rounded-full px-0 text-2xl text-stone-500 hover:bg-stone-200/80 hover:text-stone-800 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
        >
          <X className="size-5" aria-hidden="true" />
        </button>

        <div className="max-h-[calc(100dvh-3rem)] overflow-y-auto px-6 pb-6 pt-7 text-center sm:px-8">
          <div className="relative mx-auto mb-4 flex size-20 items-center justify-center rounded-full border border-amber-200 bg-gradient-to-br from-amber-100 via-stone-50 to-emerald-100 text-emerald-800 shadow-inner motion-safe:animate-[sg-welcome-pop_0.5s_ease-out] dark:border-amber-800/70 dark:from-amber-950/70 dark:via-stone-900 dark:to-emerald-950/70 dark:text-emerald-300">
            <CookingPot className="size-9" aria-hidden="true" />
            <Sparkles className="absolute -right-1 -top-1 size-5 text-amber-500 dark:text-amber-300" aria-hidden="true" />
            <Heart className="absolute -bottom-1 -left-1 size-5 fill-current text-rose-400 dark:text-rose-300" aria-hidden="true" />
          </div>

          <p className="mx-auto mb-3 inline-flex rounded-full border border-amber-200/80 bg-amber-100/80 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
            A little kitchen surprise
          </p>
          <h2 id="welcome-easter-egg-title" className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
            {welcome.title}
          </h2>
          <p className="mt-4 whitespace-pre-line text-base leading-relaxed text-stone-700 dark:text-stone-300">
            {welcome.message}
          </p>
          {welcome.from_name && (
            <p className="mt-4 text-sm font-medium italic text-emerald-800 dark:text-emerald-300">
              — {welcome.from_name}
            </p>
          )}

          <button ref={primaryRef} type="button" onClick={dismiss} className="btn btn-primary mt-6 min-h-12 w-full text-base">
            {confirmed ? 'Open SupperGrid' : "Let's set up our kitchen"}
            <ArrowRight className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
