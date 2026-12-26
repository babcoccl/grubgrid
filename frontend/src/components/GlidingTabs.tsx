import { useLayoutEffect, useRef, type ComponentProps } from 'react'

function placePill(root: HTMLElement, pill: HTMLElement, glide: boolean) {
  const item = root.querySelector<HTMLElement>('[data-active="true"]')
  pill.hidden = !item
  if (!item) return
  const top = `${item.offsetTop}px`
  // Glide along one row only; first paint, resizes and wrapped rows snap.
  pill.style.transitionDuration = glide && pill.style.top === top ? 'var(--sg-duration-base)' : '0ms'
  pill.style.top = top
  pill.style.height = `${item.offsetHeight}px`
  pill.style.width = `${item.offsetWidth}px`
  pill.style.transform = `translateX(${item.offsetLeft}px)`
}

/** Row of options with one decorative pill behind the direct child marked `data-active`. */
export function GlidingTabs({
  activeKey,
  className = '',
  children,
  ...props
}: ComponentProps<'div'> & { activeKey: string | number }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => placePill(rootRef.current!, pillRef.current!, true), [activeKey])

  useLayoutEffect(() => {
    if (!('ResizeObserver' in window)) return
    const root = rootRef.current!
    const pill = pillRef.current!
    const observer = new ResizeObserver(() => placePill(root, pill, false))
    observer.observe(root)
    // Late font loads change label widths without resizing a full-width row.
    for (const child of root.children) if (child !== pill) observer.observe(child)
    return () => observer.disconnect()
  }, [])

  return (
    <div {...props} ref={rootRef} className={`relative isolate ${className}`}>
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 -z-10 rounded-full bg-emerald-50 ring-1 ring-emerald-600 transition-[transform,width] ease-[var(--sg-ease-out)] ring-inset dark:bg-emerald-950 dark:ring-emerald-500"
      />
      {children}
    </div>
  )
}

export function glidingTabClass(active: boolean) {
  return active
    ? 'text-emerald-800 dark:text-emerald-300'
    : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
}
