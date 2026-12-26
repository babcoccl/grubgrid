import { useId } from 'react'

import type { Schemas } from '../api/client'

export type SlotType = Schemas['DayScheduleUpsert']['default_slot_type']
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const DAY_PRIORITY = [1, 2, 3, 4, 5, 6, 0]
export const SLOT_LABELS: Record<SlotType, string> = {
  planned_meal: 'Dinner',
  leftovers: 'Leftovers',
  eat_out: 'Eat Out',
  skip: 'Skip',
}
const PLAN_TYPES = (Object.keys(SLOT_LABELS) as SlotType[]).map((value) => ({
  value,
  label: value === 'planned_meal' ? 'Planned Dinner' : SLOT_LABELS[value],
}))

export function RadioPills<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5 sm:gap-2">
      {options.map((option) => (
        <label
          key={option.value}
          className={`relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-1.5 text-xs font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-emerald-600 sm:px-3 sm:text-sm ${option.value === value
            ? 'border-emerald-800 bg-emerald-800 text-white dark:border-emerald-300 dark:bg-emerald-300 dark:text-emerald-950'
            : 'border-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800'}`}
        >
          <input
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </div>
  )
}

export function DayScheduleStrip({ days, activeDay, onSelect, onTypeChange }: {
  days: Pick<Schemas['DayScheduleUpsert'], 'default_slot_type' | 'max_active_minutes'>[]
  activeDay: number
  onSelect: (day: number) => void
  onTypeChange: (type: SlotType) => void
}) {
  const activeName = DAY_NAMES[activeDay]
  return (
    <div className="mt-4 space-y-3">
      <div role="group" aria-label="Days of the week" className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {DAY_PRIORITY.map((day) => {
          const { default_slot_type: type, max_active_minutes: minutes } = days[day]!
          const dinner = type === 'planned_meal'
          const summary = dinner && minutes ? `≤${minutes}m` : SLOT_LABELS[type]
          return (
            <button
              key={day}
              type="button"
              aria-label={`${DAY_NAMES[day]} · ${summary}`}
              aria-pressed={day === activeDay}
              className="flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-stone-500 py-2 text-sm font-semibold transition-colors aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-900 aria-pressed:ring-1 aria-pressed:ring-emerald-700 dark:aria-pressed:border-emerald-400 dark:aria-pressed:bg-emerald-950 dark:aria-pressed:text-emerald-200 dark:aria-pressed:ring-emerald-400"
              onClick={() => onSelect(day)}
            >
              {DAY_NAMES[day]?.slice(0, 3)}
              <span className={`max-w-full rounded-full px-1 py-0.5 text-xs font-medium wrap-anywhere ${dinner
                ? 'text-stone-700 dark:text-stone-300'
                : 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200'}`}>
                {summary}
              </span>
            </button>
          )
        })}
      </div>
      <div>
        <span className="label">{activeName} plan type</span>
        <RadioPills
          label={`${activeName} plan type`}
          value={days[activeDay]!.default_slot_type}
          options={PLAN_TYPES}
          onChange={onTypeChange}
        />
      </div>
    </div>
  )
}
