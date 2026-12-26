import { X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

import { useExitTransition } from './useExitTransition'

type MobileSheetProps = {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  onBack?: () => void
  children: ReactNode
  footer?: ReactNode
  triggerRef?: RefObject<HTMLElement | null>
}

export function MobileSheet({ open, onClose, title, subtitle, onBack, children, footer, triggerRef }: MobileSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const { mounted, onTransitionEnd } = useExitTransition(open)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) return
    const trigger = triggerRef?.current ?? document.activeElement
    const card = trigger?.closest('article')
    const root = document.documentElement
    const overflow = root.style.overflow
    root.style.overflow = 'hidden'
    if (dialog.showModal) dialog.showModal()
    else dialog.open = true

    // Phone keyboards can shrink the visual viewport without changing dvh.
    const viewport = window.visualViewport
    function fitKeyboard() {
      if (!viewport || !dialog) return
      dialog.style.height = `${viewport.height}px`
      dialog.style.top = `${viewport.offsetTop}px`
    }
    fitKeyboard()
    viewport?.addEventListener('resize', fitKeyboard)
    viewport?.addEventListener('scroll', fitKeyboard)

    return () => {
      viewport?.removeEventListener('resize', fitKeyboard)
      viewport?.removeEventListener('scroll', fitKeyboard)
      // Release native modality immediately, while the inert panel animates out.
      if (dialog.close) dialog.close()
      else dialog.open = false
      root.style.overflow = overflow
      // React restores the previous focus at the end of the DOM commit.
      queueMicrotask(() => {
        if (dialog.open) return
        const target = trigger?.isConnected ? trigger : card
        if (target instanceof HTMLElement) target.focus({ preventScroll: true })
      })
    }
  }, [open, triggerRef])

  useLayoutEffect(() => {
    if (open) headingRef.current?.focus({ preventScroll: true })
  }, [open, title])

  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const controls = event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, [href], input:enabled:not([type="hidden"]), select:enabled, textarea:enabled, [tabindex="0"]',
    )
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (event.target === headingRef.current || event.target === (event.shiftKey ? first : last)) {
      event.preventDefault()
      if (event.shiftKey) last?.focus()
      else first?.focus()
    }
  }

  if (!mounted) return null
  return createPortal(
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-hidden={!open}
      inert={!open}
      onKeyDown={handleKey}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className={`fixed inset-0 z-50 m-0 flex h-dvh max-h-none w-full max-w-none flex-col justify-end overflow-hidden bg-transparent p-0 text-inherit backdrop:bg-transparent ${open ? '' : 'pointer-events-none'}`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-0 bg-stone-950/40 transition-opacity starting:opacity-0 ${open
          ? 'duration-[var(--sg-duration-base)]'
          : 'opacity-0 duration-[var(--sg-duration-fast)] ease-[var(--sg-ease-in)]'}`}
        onClick={() => {
          // Search only filters choices. Keep editable drafts safe from accidental taps.
          if (!dialogRef.current?.querySelector('textarea, input:not([type="search"]), [contenteditable="true"]')) onClose()
        }}
      />
      <div
        onTransitionEnd={onTransitionEnd}
        className={`relative flex max-h-[85dvh] min-h-0 w-full flex-col rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-16px_40px_rgba(0,0,0,0.18)] transition-[translate,opacity] starting:opacity-0 motion-safe:starting:translate-y-10 dark:bg-stone-900 ${open
          ? 'duration-[var(--sg-duration-expressive)] ease-[var(--sg-ease-out)]'
          : 'opacity-0 duration-[200ms] ease-[var(--sg-ease-in)] motion-safe:translate-y-10 motion-reduce:duration-[0ms]'}`}
      >
        <header className="flex items-center gap-2 border-b border-stone-200 px-4 py-3 dark:border-stone-700">
          {onBack && (
            <button type="button" className="min-h-11 min-w-11 text-sm font-semibold" onClick={onBack}>
              ← Back
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 ref={headingRef} tabIndex={-1} id={titleId} className="font-editorial text-xl wrap-anywhere">
              {title}
            </h2>
            {subtitle && <p className="muted text-sm">{subtitle}</p>}
          </div>
          <button type="button" className="btn btn-secondary min-h-11 min-w-11 p-2" aria-label={`Close ${title}`} onClick={onClose}>
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>
        <div key={title} className="min-h-0 overflow-y-auto overscroll-contain p-4">{children}</div>
        {footer}
      </div>
    </dialog>,
    document.body,
  )
}
