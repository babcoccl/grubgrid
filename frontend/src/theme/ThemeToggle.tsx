import { Monitor, Moon, Sun } from 'lucide-react'

import { useTheme, type Theme } from './ThemeProvider'

const OPTIONS: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
]

export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  return (
    <div
      role="group"
      aria-label="Theme"
      className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
    >
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={`${label} theme`}
          aria-pressed={theme === value}
          title={`${label} theme`}
          onClick={() => setTheme(value)}
          className={`cursor-pointer rounded-md p-1.5 focus-visible:ring-2 focus-visible:ring-emerald-600/40 focus-visible:outline-none ${
            theme === value
              ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-zinc-950'
              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
          }`}
        >
          <Icon className="size-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}

const CYCLE: Record<Theme, Theme> = { light: 'dark', dark: 'system', system: 'light' }

/** Compact single-button theme cycler for the space-constrained mobile header. */
export function ThemeCycleButton() {
  const { theme, setTheme } = useTheme()
  const current = OPTIONS.find((option) => option.value === theme) ?? OPTIONS[2]!
  const CurrentIcon = current.Icon
  return (
    <button
      type="button"
      aria-label={`Theme: ${current.label} (switch theme)`}
      title={`Theme: ${current.label} (switch theme)`}
      onClick={() => setTheme(CYCLE[theme])}
      className="inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-emerald-600/40 focus-visible:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
    >
      <CurrentIcon className="size-4" aria-hidden="true" />
    </button>
  )
}
