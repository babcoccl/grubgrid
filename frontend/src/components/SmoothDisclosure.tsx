import type { ReactNode } from 'react'

import { useExitTransition } from './useExitTransition'

export function SmoothDisclosure({ open, children }: { open: boolean; children: ReactNode }) {
  const { mounted, onTransitionEnd } = useExitTransition(open)
  return (
    <div className="sg-accordion" data-open={open} onTransitionEnd={onTransitionEnd}>
      <div inert={!open} aria-hidden={!open}>
        {mounted && children}
      </div>
    </div>
  )
}
