import { useId } from 'react'

export function newMealRatioLabel(percent: number) {
  if (percent <= 0) return 'Favorites only'
  if (percent < 50) return 'Mostly favorites'
  if (percent === 50) return 'Balanced mix'
  if (percent < 100) return 'Mostly new ideas'
  return 'All new discoveries'
}

const PRESETS = [
  { percent: 0, label: 'Favorites only (0%)' },
  { percent: 50, label: 'Balanced (50%)' },
  { percent: 100, label: 'All new (100%)' },
] as const

type Props = {
  value: number
  onChange: (value: number) => void
  compact?: boolean
}

export function NewMealRatioSlider({ value, onChange, compact = false }: Props) {
  const id = useId()
  const percent = Math.round(value * 100)

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <label htmlFor={id} className={compact ? 'label' : 'text-sm font-medium'}>
          New meal ratio
        </label>
        <span className={`${compact ? 'text-xs' : 'text-sm'} font-medium tabular-meta text-emerald-700 dark:text-emerald-400`}>
          {percent}% — {newMealRatioLabel(percent)}
        </span>
      </div>
      <div className="mt-1 flex min-h-11 touch-pan-y items-center">
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          step={5}
          value={percent}
          className="h-11 w-full cursor-pointer accent-emerald-600 [&::-moz-range-thumb]:size-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-emerald-600 [&::-webkit-slider-thumb]:size-6 [&::-webkit-slider-thumb]:cursor-pointer"
          onChange={(event) => onChange(Number(event.target.value) / 100)}
        />
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {PRESETS.map((preset) => (
          <button
            key={preset.percent}
            type="button"
            aria-pressed={percent === preset.percent}
            className={`min-h-9 rounded-full px-2.5 text-xs font-semibold ${
              percent === preset.percent
                ? 'bg-emerald-600 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700'
            }`}
            onClick={() => onChange(preset.percent / 100)}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  )
}
