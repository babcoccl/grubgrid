import { useState } from 'react'

/** Decorative check box; the parent `group` button owns role="checkbox" and aria-checked. */
export function TactileCheckmark({ checked }: { checked: boolean }) {
  const [previous, setPrevious] = useState(checked)
  const [justChecked, setJustChecked] = useState(false)
  // Pop on a real change only, so rows that mount already checked stay still.
  if (previous !== checked) {
    setPrevious(checked)
    setJustChecked(checked)
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md border transition-[background-color,border-color,scale] duration-[var(--sg-duration-fast)] ease-[var(--sg-ease-out)] group-active:scale-95 motion-reduce:group-active:scale-100 ${
        checked
          ? 'border-emerald-600 bg-emerald-600 text-white'
          : 'border-stone-300 bg-white text-white dark:border-stone-700 dark:bg-stone-950'
      } ${justChecked ? 'sg-icon-pop' : ''}`}
    >
      <svg viewBox="0 0 16 16" className="size-4" fill="none" aria-hidden="true">
        <path
          d="M3.5 8.5 6.5 11.5 12.5 4.5"
          pathLength={1}
          stroke="currentColor"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeDasharray={1}
          className={`transition-[stroke-dashoffset] duration-[var(--sg-duration-fast)] ease-[var(--sg-ease-out)] ${
            checked ? '[stroke-dashoffset:0]' : '[stroke-dashoffset:1]'
          }`}
        />
      </svg>
    </span>
  )
}

export function ProgressTrack({ value, total, label }: { value: number; total: number; label: string }) {
  const ratio = total > 0 ? Math.min(value / total, 1) : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${value} of ${total}`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200/80 dark:bg-stone-800"
    >
      <div
        className="h-full origin-left rounded-full bg-emerald-600 transition-transform duration-[var(--sg-duration-base)] ease-[var(--sg-ease-out)] dark:bg-emerald-500"
        style={{ transform: `scaleX(${ratio})` }}
      />
    </div>
  )
}
