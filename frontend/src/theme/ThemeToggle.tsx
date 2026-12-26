import { Monitor, Moon, Sun } from 'lucide-react'

import { useTheme, type Theme } from './ThemeProvider'

const OPTIONS: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
]

export function ThemeToggle({ showLabels = false }: { showLabels?: boolean }) {
  const { theme, setTheme } = useTheme()
  return (
    <div
      role="group"
      aria-label="Theme"
      className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 dark:border-stone-800 dark:bg-stone-900"
    >
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={`${label} theme`}
          aria-pressed={theme === value}
          title={`${label} theme`}
          onClick={() => setTheme(value)}
          className={`inline-flex cursor-pointer items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-emerald-600/40 focus-visible:outline-none ${
            showLabels ? 'min-h-10 min-w-10 gap-1.5 px-2' : 'p-1.5'
          } ${
            theme === value
              ? `${showLabels ? 'bg-emerald-700' : 'bg-emerald-600'} text-white dark:bg-emerald-500 dark:text-stone-950`
              : 'text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
          }`}
        >
          <Icon className="size-4" aria-hidden="true" />
          {showLabels && <span className="text-xs font-semibold">{label}</span>}
        </button>
      ))}
    </div>
  )
}
