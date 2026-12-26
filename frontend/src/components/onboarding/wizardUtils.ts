import type { Schemas } from '../../api/client'

export type Person = Schemas['HouseholdPersonOut']

export type WizardPerson = {
  id?: string
  wizard_key?: string
  linked_user_id?: string | null
  name: string
  role: 'adult' | 'kid'
  allergies: string[]
  block_household_plan: boolean
  likes: string[]
  dislikes: string[]
}

export const FDA_TOP_9 = ['peanuts', 'tree nuts', 'milk', 'eggs', 'wheat', 'soy', 'fish', 'shellfish', 'sesame']

export function chipClass(selected: boolean) {
  return `inline-flex max-w-full items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
    selected
      ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
      : 'border-stone-300 text-stone-700 hover:border-stone-400 dark:border-stone-700 dark:text-stone-300 dark:hover:border-stone-500'
  }`
}

export function toggleValue(values: string[], value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value]
}

export function newWizardPersonKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `wizard-person-${crypto.randomUUID()}`
  }
  return `wizard-person-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function personFromApi(person: Person): WizardPerson {
  return {
    id: person.id,
    wizard_key: person.id,
    linked_user_id: person.linked_user_id,
    name: person.name,
    role: person.role === 'adult' ? 'adult' : 'kid',
    allergies: person.allergies,
    block_household_plan: person.block_household_plan,
    likes: person.likes,
    dislikes: person.dislikes,
  }
}

export function commaList(value: string) {
  return value.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
}

export function normalizeRootDomain(value: string) {
  const withoutProtocol = value.trim().toLowerCase().replace(/^https?:\/\//, '')
  const host = withoutProtocol.split(/[/?#]/)[0] ?? ''
  return host.replace(/^www\./, '')
}

export function unique(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
}

export type MinutesByDay = Partial<Record<number, number | null>>
type DaySchedule = Schemas['DayScheduleOut']

const isPlannedWeeknight = (day: DaySchedule) => day.day_of_week >= 1 && day.day_of_week <= 5 && day.default_slot_type === 'planned_meal'

export function hasQuickWeeknights(schedule: DaySchedule[]) {
  const minutes = schedule.filter(isPlannedWeeknight).map((day) => day.max_active_minutes)
  return minutes.includes(30) && minutes.every((value) => value != null && value <= 30)
}

/** Caps planned Mon–Fri nights at 30 minutes (keeping tighter limits), or restores the limits from before the cap. */
export function applyQuickWeeknights(schedule: DaySchedule[], quick: boolean, before: MinutesByDay) {
  const wasQuick = hasQuickWeeknights(schedule)
  const nextBefore: MinutesByDay = quick ? { ...before } : {}
  const days = schedule.map((day) => {
    const minutes = day.max_active_minutes
    if (!isPlannedWeeknight(day)) return day
    if (quick) {
      const tight = minutes != null && minutes <= 30
      // Remember a night's own 30-minute limit too, so turning the cap off does not clear it.
      if (!tight || (!wasQuick && !(day.day_of_week in before))) nextBefore[day.day_of_week] = minutes
      if (tight) return day
      return { ...day, max_active_minutes: 30 }
    }
    if (minutes !== 30 || (!wasQuick && !(day.day_of_week in before))) return day
    return { ...day, max_active_minutes: before[day.day_of_week] ?? null }
  })
  return { days, before: nextBefore, changed: days.some((day, index) => day !== schedule[index]) }
}
