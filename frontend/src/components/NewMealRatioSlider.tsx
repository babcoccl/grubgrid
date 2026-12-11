import { useId } from 'react'

export function newMealRatioLabel(percent: number) {
  if (percent <= 0) return 'Favorites only'
  if (percent < 50) return 'Mostly favorites'
  if (percent === 50) return 'Balanced mix'
  if (percent < 100) return 'Mostly new ideas'
  return 'All new discoveries'
}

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
        <span className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-emerald-700 dark:text-emerald-400`}>
          {percent}% — {newMealRatioLabel(percent)}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={5}
        value={percent}
        className="mt-2 w-full accent-emerald-600"
        onChange={(event) => onChange(Number(event.target.value) / 100)}
      />
    </div>
  )
}
