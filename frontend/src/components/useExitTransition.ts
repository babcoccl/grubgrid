import { useEffect, useState, type TransitionEvent } from 'react'

// Keep the exiting surface mounted until its own transition ends, even if a child finishes first.
export function useExitTransition(open: boolean) {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  if (!open && mounted && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setMounted(false)
  }

  useEffect(() => {
    if (open || !mounted) return
    // A transition can be skipped (e.g. a rapid toggle before the first paint).
    const timeout = window.setTimeout(() => setMounted(false), 260)
    return () => window.clearTimeout(timeout)
  }, [mounted, open])

  function onTransitionEnd(event: TransitionEvent) {
    if (!open && event.target === event.currentTarget) setMounted(false)
  }

  return { mounted, onTransitionEnd }
}
