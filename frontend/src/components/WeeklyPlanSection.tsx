import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Baby,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Heart,
  RefreshCw,
  Tag,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { mealVisual } from '../lib/mealVisuals'
import { MealPhoto } from './MealPhoto'
import { FeedbackBar } from './FeedbackBar'
import { SafetyBadge } from './SafetyBadge'

type Plan = Schemas['MealPlanOut']
type Slot = Schemas['MealPlanSlotOut']
type Meal = Schemas['MealSummaryOut']
type SlotType = 'planned_meal' | 'leftovers' | 'eat_out' | 'skip'
type RerollMode = Schemas['SlotRerollRequest']['mode']

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DAY_PRIORITY = [1, 2, 3, 4, 5, 0, 6]
const SLOT_LABELS: Record<SlotType, string> = {
  planned_meal: 'Dinner',
  leftovers: 'Leftovers',
  eat_out: 'Eat Out',
  skip: 'Skip',
}
const REROLL_OPTIONS: { mode: RerollMode; label: string }[] = [
  { mode: 'any', label: 'Any idea' },
  { mode: 'favorite', label: 'Family Favorite' },
  { mode: 'new', label: 'New Idea' },
  { mode: 'deal_focused', label: 'On Sale' },
]
const PLANNING_STAGES = [
  'Checking this week\u2019s store deals…',
  'Matching your family favorites…',
  'Discovering fresh weeknight ideas…',
  'Balancing cook times & kid forks…',
]

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function toDateInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function currentSunday() {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  date.setDate(date.getDate() - date.getDay())
  return date
}

function addWeeks(weekStart: string, weeks: number) {
  const date = new Date(`${weekStart}T00:00:00`)
  date.setDate(date.getDate() + weeks * 7)
  return toDateInput(date)
}

function formatWeekLabel(weekStart: string) {
  const date = new Date(`${weekStart}T00:00:00`)
  return `Week of ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

function slotDateParts(slot: Slot) {
  const date = new Date(`${slot.slot_date}T00:00:00`)
  return {
    dayName: DAY_NAMES[slot.day_of_week] ?? date.toLocaleDateString(undefined, { weekday: 'long' }),
    shortDate: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
  }
}

function totalMinutes(slot: Slot) {
  if (!slot.meal) return null
  const total = (slot.meal.prep_minutes ?? 0) + (slot.meal.cook_minutes ?? 0)
  return total > 0 ? total : null
}

function defaultDayTypes(dinnerCount: number): Record<number, SlotType> {
  const entries = Array.from({ length: 7 }, (_, day) => [day, 'skip' as SlotType] as const)
  const result = Object.fromEntries(entries) as Record<number, SlotType>
  DAY_PRIORITY.slice(0, dinnerCount).forEach((day) => {
    result[day] = 'planned_meal'
  })
  return result
}

function mutationError(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function DayBadge({ slot }: { slot: Slot }) {
  const { dayName, shortDate } = slotDateParts(slot)
  const rhythm = [
    slot.schedule_label,
    slot.max_active_minutes != null ? `≤${slot.max_active_minutes}m` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div>
      <p className="text-sm font-bold text-stone-900 dark:text-stone-100">{dayName}</p>
      <p className="muted text-xs">{shortDate}</p>
      {rhythm && (
        <span className="mt-1 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-400">
          {rhythm}
        </span>
      )}
    </div>
  )
}

function PrePrepStrip({ reminders }: { reminders: NonNullable<Plan['pre_prep_reminders']> }) {
  const [open, setOpen] = useState(true)
  if (reminders.length === 0) return null
  return (
    <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-900 dark:bg-amber-950/30">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          <span className="font-semibold text-amber-950 dark:text-amber-200">Pre-Prep Ahead</span>
          <span className="muted ml-2 text-xs">{reminders.length} {reminders.length === 1 ? 'night' : 'nights'}</span>
        </span>
        <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="mt-3 space-y-2">
          {reminders.map((reminder) => (
            <li key={reminder.slot_id} className="text-sm text-stone-800 dark:text-stone-200">
              <span className="font-semibold">
                {DAY_NAMES[reminder.day_of_week]} ({reminder.meal_title})
                {reminder.schedule_label ? ` · ${reminder.schedule_label}` : ''}:
              </span>{' '}
              {reminder.note}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type NightAction = 'pick_saved' | 'leftovers' | 'eat_out' | 'skip'

const NIGHT_ACTIONS: { action: Exclude<NightAction, 'pick_saved'>; label: string }[] = [
  { action: 'leftovers', label: 'Switch to Leftovers' },
  { action: 'eat_out', label: 'Switch to Eat Out' },
  { action: 'skip', label: 'Skip night' },
]

function RerollSplitButton({
  dayName,
  disabled,
  rerolling,
  onReroll,
  onNightAction,
}: {
  dayName: string
  disabled: boolean
  rerolling: boolean
  onReroll: (mode: RerollMode) => void
  onNightAction: (action: NightAction) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  const choose = (mode: RerollMode) => {
    setMenuOpen(false)
    onReroll(mode)
  }

  const chooseAction = (action: NightAction) => {
    setMenuOpen(false)
    onNightAction(action)
  }

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        className="btn btn-secondary rounded-r-none border-r-0 px-2.5 py-1.5"
        onClick={() => choose('any')}
        disabled={disabled}
      >
        <RefreshCw className={`size-4 ${rerolling ? 'animate-spin' : ''}`} aria-hidden="true" />
        Reroll
      </button>
      <button
        type="button"
        className="btn btn-secondary rounded-l-none px-1.5 py-1.5"
        aria-label={`More reroll options for ${dayName}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
        disabled={disabled}
      >
        <ChevronDown className={`size-4 transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {menuOpen && (
        <div
          role="menu"
          aria-label={`Reroll options for ${dayName}`}
          className="absolute left-0 top-full z-40 mt-1 w-52 max-w-[calc(100vw-2rem)] rounded-xl border border-stone-200 bg-white p-1 shadow-lg dark:border-stone-700 dark:bg-stone-900"
        >
          {REROLL_OPTIONS.map((option) => (
            <button
              key={option.mode}
              type="button"
              role="menuitem"
              className="block w-full rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none dark:text-stone-200 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800"
              onClick={() => choose(option.mode)}
            >
              {option.label}
            </button>
          ))}
          <div className="my-1 border-t border-stone-200 dark:border-stone-700" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="block w-full rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none dark:text-stone-200 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800"
            onClick={() => chooseAction('pick_saved')}
          >
            Pick a saved meal…
          </button>
          {NIGHT_ACTIONS.map((option) => (
            <button
              key={option.action}
              type="button"
              role="menuitem"
              className="block w-full rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none dark:text-stone-200 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800"
              onClick={() => chooseAction(option.action)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function PendingRecipeBody() {
  return (
    <div role="status" aria-live="polite" className="space-y-2" aria-label="Preparing recipe details">
      <div className="flex items-center gap-2 text-sm font-medium text-amber-800 dark:text-amber-300">
        <span className="size-2 animate-pulse rounded-full bg-amber-500" aria-hidden="true" />
        Preparing recipe details…
        <span className="muted text-xs font-normal">Writing full recipe…</span>
      </div>
      <div className="skeleton-shimmer h-4 w-full" aria-hidden="true" />
      <div className="skeleton-shimmer h-4 w-4/5" aria-hidden="true" />
      <div className="skeleton-shimmer h-4 w-2/3" aria-hidden="true" />
    </div>
  )
}


type BreakfastMode = 'options' | 'prepared_meal' | 'skip'
type LunchMode = 'pack' | 'school_plus_snacks' | 'off'

const LUNCH_LABELS: Record<LunchMode, string> = {
  pack: 'Pack',
  school_plus_snacks: 'School + snacks',
  off: 'Off',
}
const LUNCH_CYCLE: Record<LunchMode, LunchMode> = {
  pack: 'school_plus_snacks',
  school_plus_snacks: 'off',
  off: 'pack',
}
const LUNCH_TITLES: Record<LunchMode, string> = {
  pack: 'Packed lunch from home',
  school_plus_snacks: 'School lunch + snacks from home',
  off: 'No school lunch (holiday / home)',
}

function DayBreakfastLunchFooter({
  plan,
  slot,
  meals,
  disabled,
}: {
  plan: Plan
  slot: Slot
  meals: Meal[]
  disabled: boolean
}) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [editorOpen, setEditorOpen] = useState(false)
  const [mode, setMode] = useState<BreakfastMode>(slot.breakfast?.mode ?? 'options')
  const [optionsText, setOptionsText] = useState(slot.breakfast?.options_text ?? '')
  const [mealId, setMealId] = useState(slot.breakfast?.meal_id ?? '')
  const [routineEditor, setRoutineEditor] = useState<'breakfast' | string>('breakfast')
  const [newItem, setNewItem] = useState('')
  const [newItemRole, setNewItemRole] = useState<'main' | 'snack'>('main')

  const showFooter = session?.household.show_breakfast_lunch_on_week ?? true
  const breakfast = slot.breakfast ?? null
  const lunches = slot.lunches ?? []
  const routinesQuery = useQuery({
    queryKey: ['routines', 'card-editor'],
    enabled: editorOpen,
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/routines')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const matchingRoutines = (routinesQuery.data ?? []).filter(
    (routine) =>
      routine.is_active &&
      routine.period === (routineEditor === 'breakfast' ? 'breakfast' : 'school_lunch') &&
      (routineEditor === 'breakfast'
        ? routine.person_id == null
        : routine.person_id === (routineEditor === 'household' ? null : routineEditor)),
  )
  // Prefer the routine covering this card's day; fall back to any match so
  // off-day edits still update the existing routine instead of duplicating it.
  const selectedRoutine =
    matchingRoutines.find((routine) => routine.active_days.includes(slot.day_of_week)) ??
    matchingRoutines[0]

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
  }

  const saveBreakfast = useMutation({
    mutationFn: async (body: Schemas['DayBreakfastUpdateRequest']) => {
      const { error } = await api.PUT('/api/v1/meal-plans/{plan_id}/days/{day_of_week}/breakfast', {
        params: { path: { plan_id: plan.id, day_of_week: slot.day_of_week } },
        body,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setEditorOpen(false)
      await invalidate()
    },
  })

  const updateRoutine = useMutation({
    mutationFn: async ({ routine, items, period, personId, title }: {
      routine: Schemas['RoutineTemplateOut'] | undefined
      items: Schemas['RoutineItemIn'][]
      period: 'breakfast' | 'school_lunch'
      personId: string | null
      title: string
    }) => {
      if (routine) {
        const { error } = await api.PATCH('/api/v1/routines/{template_id}', {
          params: { path: { template_id: routine.id } }, body: { items },
        })
        if (error) throw new Error(errorMessage(error))
      } else {
        const { error } = await api.POST('/api/v1/routines', {
          body: { period, title, person_id: personId, active_days: [1, 2, 3, 4, 5], is_active: true, items },
        })
        if (error) throw new Error(errorMessage(error))
      }
    },
    onSuccess: () => { setNewItem(''); void queryClient.invalidateQueries({ queryKey: ['routines', 'card-editor'] }) },
  })

  const cycleLunch = useMutation({
    mutationFn: async ({ personId, next }: { personId: string | null; next: LunchMode }) => {
      const { error } = await api.PUT('/api/v1/meal-plans/{plan_id}/days/{day_of_week}/lunch', {
        params: { path: { plan_id: plan.id, day_of_week: slot.day_of_week } },
        body: { person_id: personId, mode: next },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onMutate: ({ personId, next }) => {
      queryClient.setQueriesData(
        { queryKey: ['meal-plan'] },
        (data: Schemas['CurrentMealPlanResponse'] | undefined) => {
          if (!data?.plan) return data
          return {
            ...data,
            plan: {
              ...data.plan,
              slots: data.plan.slots.map((entry) =>
                entry.id === slot.id
                  ? {
                      ...entry,
                      lunches: (entry.lunches ?? []).map((lunch) =>
                        lunch.person_id === personId ? { ...lunch, mode: next } : lunch,
                      ),
                    }
                  : entry,
              ),
            },
          }
        },
      )
    },
    onSettled: invalidate,
  })

  if (!showFooter) return null

  const breakfastLabel =
    breakfast?.mode === 'skip'
      ? 'Skipped'
      : breakfast?.mode === 'prepared_meal'
        ? (breakfast.meal_title ?? 'Prepared meal')
        : (breakfast?.options_text ?? null)

  return (
    <div className="mt-3 border-t border-stone-200/70 pt-2.5 text-xs dark:border-stone-800" aria-label="Breakfast and school lunch">
      {(
        <div className="flex items-center gap-1.5 text-stone-600 dark:text-stone-400">
          <span aria-hidden="true">☀</span>
          <span className="font-semibold">Breakfast</span>
          {breakfast == null ? (
            <span className="muted truncate">—</span>
          ) : breakfast.mode === 'prepared_meal' && breakfast.meal_id ? (
            <Link
              to={`/meals/${breakfast.meal_id}`}
              state={{ backTo: '/', backLabel: 'Back to This Week' }}
              className="truncate text-emerald-700 hover:underline dark:text-emerald-400"
            >
              {breakfastLabel}
            </Link>
          ) : (
            <span className="truncate" title={breakfastLabel ?? undefined}>
              {breakfastLabel}
            </span>
          )}
          <button
            type="button"
            className="ml-auto -my-1 inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded p-0.5 text-stone-400 hover:text-emerald-700 dark:hover:text-emerald-400"
            aria-label={`Edit breakfast for ${DAY_NAMES[slot.day_of_week]}`}
            aria-expanded={editorOpen}
            disabled={disabled}
            onClick={() => {
              setMode(breakfast?.mode ?? 'options')
              setOptionsText(breakfast?.options_text ?? '')
              setMealId(breakfast?.meal_id ?? '')
              setRoutineEditor('breakfast')
              setEditorOpen((open) => !open)
            }}
          >
            ✎
          </button>
        </div>
      )}
      {editorOpen && routineEditor === 'breakfast' && (
        <div className="mt-2 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2 dark:border-stone-700 dark:bg-stone-900/60">
          {routinesQuery.error && <p role="alert" className="error-banner">{routinesQuery.error.message}</p>}
          <div className="flex gap-1" role="tablist" aria-label="Breakfast mode">
            {(
              [
                ['options', 'Quick Options'],
                ['prepared_meal', 'Prepared Meal'],
                ['skip', 'Skip'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  mode === value
                    ? 'bg-emerald-600 text-white'
                    : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
                }`}
                onClick={() => setMode(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === 'options' && (
            <div className="space-y-1.5">
              <input className="input py-1 text-xs" aria-label="Breakfast options" placeholder="Cereal, Oatmeal, Yogurt & Granola" value={optionsText} onChange={(event) => setOptionsText(event.target.value)} />
              <div className="flex flex-wrap gap-1">
                {(selectedRoutine?.items ?? []).map((item) => (
                  <button key={item.id} type="button" className="rounded-full bg-white px-2 py-0.5 text-xs dark:bg-stone-800" onClick={() => selectedRoutine && updateRoutine.mutate({ routine: selectedRoutine, period: 'breakfast', personId: null, title: 'Weekday Breakfast', items: selectedRoutine.items.filter((current) => current.id !== item.id).map((current) => ({ display_name: current.display_name, quantity: current.quantity, unit: current.unit, category: current.category, default_store_id: current.default_store_id, item_role: current.item_role, per_occurrence: current.per_occurrence })) })}>{item.display_name} ×</button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1"><input className="input min-w-0 flex-1 basis-40 py-1 text-xs" aria-label="Add breakfast shopping item" placeholder="Add shopping item" value={newItem} onChange={(event) => setNewItem(event.target.value)} /><button type="button" className="btn btn-secondary px-2 py-0.5 text-xs" disabled={!newItem.trim() || updateRoutine.isPending || routinesQuery.isPending} onClick={() => updateRoutine.mutate({ routine: selectedRoutine, period: 'breakfast', personId: null, title: 'Weekday Breakfast', items: [...(selectedRoutine?.items ?? []).map((item) => ({ display_name: item.display_name, quantity: item.quantity, unit: item.unit, category: item.category, default_store_id: item.default_store_id, item_role: item.item_role, per_occurrence: item.per_occurrence })), { display_name: newItem.trim(), category: 'pantry', item_role: 'main', per_occurrence: false }] })}>Add</button></div>
            </div>
          )}
          {mode === 'prepared_meal' && (
            <select
              className="input py-1 text-xs"
              aria-label="Prepared breakfast meal"
              value={mealId}
              onChange={(event) => setMealId(event.target.value)}
            >
              <option value="">Pick a saved meal…</option>
              {meals.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-primary px-2 py-0.5 text-xs"
              disabled={saveBreakfast.isPending || (mode === 'prepared_meal' && !mealId)}
              onClick={() =>
                saveBreakfast.mutate({
                  mode,
                  options_text: mode === 'options' ? optionsText || null : null,
                  meal_id: mode === 'prepared_meal' ? mealId : null,
                  reset_to_default: false,
                })
              }
            >
              Save
            </button>
            {breakfast?.is_override && (
              <button
                type="button"
                className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                disabled={saveBreakfast.isPending}
                onClick={() =>
                  saveBreakfast.mutate({ mode: 'options', reset_to_default: true })
                }
              >
                Reset to default
              </button>
            )}
          </div>
          {saveBreakfast.error && (
            <p role="alert" className="error-banner">
              {saveBreakfast.error.message}
            </p>
          )}
        </div>
      )}
      {lunches.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-stone-600 dark:text-stone-400">
          <span aria-hidden="true">🎒</span>
          <span className="font-semibold">Lunches</span>
          {lunches.map((lunch) => {
            const lunchMode = lunch.mode as LunchMode
            const next = LUNCH_CYCLE[lunchMode] ?? 'pack'
            const hint = lunch.summary
              ? `${LUNCH_TITLES[lunchMode] ?? lunchMode}: ${lunch.summary}`
              : (LUNCH_TITLES[lunchMode] ?? lunchMode)
            return (
              <button
                key={lunch.person_id ?? 'household'}
                type="button"
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  lunchMode === 'off'
                    ? 'bg-stone-200 text-stone-500 dark:bg-stone-800 dark:text-stone-500'
                    : lunchMode === 'school_plus_snacks'
                      ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                }`}
                title={hint}
                disabled={disabled || cycleLunch.isPending}
                onClick={() => cycleLunch.mutate({ personId: lunch.person_id, next })}
              >
                {lunch.person_name}: {LUNCH_LABELS[lunchMode] ?? lunch.mode}
              </button>
            )
          })}
          <button type="button" className="ml-auto -my-1 inline-flex min-h-8 min-w-8 items-center justify-center rounded p-0.5 text-stone-400 hover:text-emerald-700" aria-label={`Edit lunches for ${DAY_NAMES[slot.day_of_week]}`} aria-expanded={editorOpen && routineEditor !== 'breakfast'} disabled={disabled} onClick={() => { setRoutineEditor(lunches[0]?.person_id ?? 'household'); setEditorOpen((open) => !open) }}>✎</button>
        </div>
      )}
      {editorOpen && routineEditor !== 'breakfast' && (() => {
        const activeLunch = lunches.find((lunch) => (lunch.person_id ?? 'household') === routineEditor) ?? lunches[0]
        const personId = activeLunch?.person_id ?? null
        const personName = activeLunch?.person_name ?? 'Household'
        const routineTitle = personId ? `${personName}'s School Lunch` : 'Household School Lunch'
        const toPayload = (items: NonNullable<Schemas['RoutineTemplateOut']['items']>) =>
          items.map((item) => ({
            display_name: item.display_name,
            quantity: item.quantity,
            unit: item.unit,
            category: item.category,
            default_store_id: item.default_store_id,
            item_role: item.item_role,
            per_occurrence: item.per_occurrence,
          }))
        return (
        <div className="relative z-10 mt-2 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2 dark:border-stone-700 dark:bg-stone-900/60">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Choose child">
            {lunches.map((lunch) => (
              <button key={lunch.person_id ?? 'household'} type="button" role="tab" aria-selected={routineEditor === (lunch.person_id ?? 'household')} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${routineEditor === (lunch.person_id ?? 'household') ? 'bg-emerald-600 text-white' : 'bg-stone-200 dark:bg-stone-800'}`} onClick={() => setRoutineEditor(lunch.person_id ?? 'household')}>{lunch.person_name}</button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1" aria-label={`${personName} lunch mode`}>
            {(['pack', 'school_plus_snacks', 'off'] as const).map((value) => (
              <button key={value} type="button" className={`rounded-full px-2 py-0.5 text-xs font-semibold ${activeLunch?.mode === value ? 'bg-sky-600 text-white' : 'bg-stone-200 dark:bg-stone-800'}`} disabled={disabled || cycleLunch.isPending} onClick={() => cycleLunch.mutate({ personId, next: value })}>{LUNCH_LABELS[value]}</button>
            ))}
          </div>
          <p className="muted text-xs">Items added here automatically populate your weekly Shopping List based on each kid&apos;s Pack vs. School + snacks days.</p>
          <div className="flex flex-wrap gap-1">
            {(selectedRoutine?.items ?? []).map((item) => (
              <button key={item.id} type="button" className="rounded-full bg-white px-2 py-0.5 text-xs dark:bg-stone-800" onClick={() => selectedRoutine && updateRoutine.mutate({ routine: selectedRoutine, period: 'school_lunch', personId, title: routineTitle, items: toPayload(selectedRoutine.items.filter((current) => current.id !== item.id)) })}>{item.display_name} · {item.item_role === 'main' ? 'Main' : 'Snack'} ×</button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            <input className="input min-w-0 flex-1 basis-40 py-1 text-xs" aria-label="Lunch shopping item" placeholder="Peanut butter, Sandwich bread, Apples" value={newItem} onChange={(event) => setNewItem(event.target.value)} />
            <select className="input w-auto py-1 text-xs" aria-label="Lunch item role" value={newItemRole} onChange={(event) => setNewItemRole(event.target.value as 'main' | 'snack')}>
              <option value="main">Main (Pack)</option>
              <option value="snack">Snack (Pack & School)</option>
            </select>
            <button type="button" className="btn btn-secondary px-2 py-0.5 text-xs" disabled={!newItem.trim() || updateRoutine.isPending || routinesQuery.isPending} onClick={() => updateRoutine.mutate({ routine: selectedRoutine, period: 'school_lunch', personId, title: routineTitle, items: [...toPayload(selectedRoutine?.items ?? []), { display_name: newItem.trim(), category: 'pantry', item_role: newItemRole, per_occurrence: false }] })}>Add</button>
          </div>
          {updateRoutine.error && <p role="alert" className="error-banner">{updateRoutine.error.message}</p>}
          <Link className="inline-block text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400" to="/staples?tab=routines">Manage all routines →</Link>
        </div>
        )
      })()}
    </div>
  )
}

function DinnerSlotCard({
  plan,
  slot,
  meals,
  disabled,
  rerolling,
  compact = false,
  onPatch,
  onReroll,
  onFeedbackSaved,
}: {
  plan: Plan
  slot: Slot
  meals: Meal[]
  disabled: boolean
  rerolling: boolean
  compact?: boolean
  onPatch: (slot: Slot, body: Schemas['SlotUpdateRequest']) => void
  onReroll: (slot: Slot, mode: RerollMode) => void
  onFeedbackSaved: () => void
}) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const kidForksEnabled = session?.household.enable_kid_forks ?? true
  const [openNote, setOpenNote] = useState<'kid' | 'prep' | null>(null)
  const [mealPickerOpen, setMealPickerOpen] = useState(false)
  const [dealsOpen, setDealsOpen] = useState(false)
  const { dayName } = slotDateParts(slot)
  const total = totalMinutes(slot)
  const meal = slot.meal
  const isEditable = plan.status !== 'completed'
  const planned = slot.slot_type === 'planned_meal'
  const visual = meal ? mealVisual(meal.tags) : null
  const kidNote = meal ? (slot.custom_kid_notes ?? meal.kid_variation_notes) : slot.custom_kid_notes
  const prePrepNote = meal ? (slot.custom_pre_prep_notes ?? meal.pre_prep_notes) : slot.custom_pre_prep_notes

  const retryEnrichment = useMutation({
    mutationFn: async () => {
      if (!meal) throw new Error('No meal assigned to this night.')
      const { error } = await api.POST('/api/v1/meals/{meal_id}/retry-enrichment', {
        params: { path: { meal_id: meal.id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['meal-plan'] }),
  })

  const saveFavorite = useMutation({
    mutationFn: async () => {
      if (!meal) throw new Error('No meal assigned to this night.')
      const { error } = await api.PATCH('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: meal.id } },
        body: { status: 'active' },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
      await queryClient.invalidateQueries({ queryKey: ['meals'] })
    },
  })

  const handleNightAction = (action: NightAction) => {
    if (action === 'pick_saved') {
      setMealPickerOpen((open) => !open)
      return
    }
    onPatch(slot, { slot_type: action })
  }

  const mealPicker = (
    <select
      className="input mt-2"
      aria-label={`Pick a saved meal for ${dayName}`}
      value=""
      onChange={(event) => {
        if (event.target.value) {
          onPatch(slot, { meal_id: event.target.value })
          setMealPickerOpen(false)
        }
      }}
      disabled={disabled}
    >
      <option value="">Pick a saved meal…</option>
      {meals
        .filter((item) => item.safety?.status !== 'blocked_allergen')
        .map((item) => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
    </select>
  )

  const cardClass = planned
    ? 'card flex h-full min-w-0 flex-col p-4'
    : compact
      ? 'flex h-full min-w-0 flex-col rounded-xl border border-dashed border-stone-300 bg-stone-50/80 p-3 dark:border-stone-700 dark:bg-stone-900/50'
      : 'flex h-full min-w-0 flex-col rounded-2xl border border-dashed border-stone-300 bg-stone-50/80 p-4 dark:border-stone-700 dark:bg-stone-900/50'

  return (
    <article className={cardClass} aria-label={`${dayName} dinner`}>
      <div className="flex items-start justify-between gap-3">
        <DayBadge slot={slot} />
        <div className="flex items-center gap-1.5">
          {total != null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
            <Clock className="size-3" aria-hidden="true" />
            {total} min
          </span>
          )}
          {planned && meal?.status === 'candidate' && (
            <button type="button" className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300" disabled={disabled || saveFavorite.isPending} onClick={() => saveFavorite.mutate()}>
              <Heart className="size-3" aria-hidden="true" /> + Favorite
            </button>
          )}
        </div>
      </div>

      {planned && meal?.image_url && (
        <MealPhoto
          imageUrl={meal.image_url}
          alt={meal.title}
          className="h-full w-full object-cover"
          wrapperClassName="relative mt-3 h-24 w-full overflow-hidden rounded-xl"
          imageSource={meal.image_source}
          attributionUrl={meal.image_attribution_url}
          attributionLabel={meal.image_attribution_label}
        />
      )}

      {planned && meal ? (
        <div className="mt-3 space-y-3">
          <div className="flex items-start gap-2.5">
            {visual && !meal.image_url && (
              <span className={`mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full ${visual.badgeClass}`}>
                <visual.Icon className="size-4" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              <Link
                to={`/meals/${meal.id}`}
                state={{ backTo: '/', backLabel: 'Back to This Week' }}
                className="text-base font-semibold text-stone-900 hover:text-emerald-700 dark:text-stone-100 dark:hover:text-emerald-400"
              >
                {meal.title}
              </Link>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    meal.status === 'candidate'
                      ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                  }`}
                >
                  {meal.status === 'candidate' ? 'New Idea' : 'Favorite'}
                </span>
                <SafetyBadge safety={slot.safety} />
              </div>
            </div>
          </div>

          {meal.enrichment_notice && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {meal.enrichment_notice}
            </p>
          )}
          {meal.enrichment_status === 'failed' && (
            <div className="flex flex-wrap items-center gap-2 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 dark:bg-red-950/40 dark:text-red-300">
              Recipe details failed
              <button
                type="button"
                className="rounded-full bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                onClick={() => retryEnrichment.mutate()}
                disabled={disabled || retryEnrichment.isPending}
              >
                {retryEnrichment.isPending ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          )}
          {retryEnrichment.error && <p role="alert" className="error-banner">{retryEnrichment.error.message}</p>}

          {meal.enrichment_status === 'pending' ? (
            <PendingRecipeBody />
          ) : (
            <>
              {meal.recipe_summary && <p className="muted line-clamp-2 text-sm">{meal.recipe_summary}</p>}

              {(slot.reasoning_badge || slot.matched_deals.length > 0) && (
                <div className="relative">
                  <div className="flex min-w-0 flex-nowrap items-center gap-1.5">
                    {slot.reasoning_badge && (
                      <span className="max-w-full shrink truncate rounded-full bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                        {slot.reasoning_badge}
                      </span>
                    )}
                    {slot.matched_deals[0] && (
                      <span className="badge-deal min-w-0 max-w-44 shrink truncate">
                        <Tag className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {slot.matched_deals[0].item_name} {slot.matched_deals[0].sale_price_text}
                        </span>
                      </span>
                    )}
                    {slot.matched_deals.length > 1 && (
                      <button
                        type="button"
                        className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:hover:bg-emerald-900"
                        title={slot.matched_deals.map((deal) => `${deal.item_name} ${deal.sale_price_text}`).join('\n')}
                        aria-expanded={dealsOpen}
                        onClick={() => setDealsOpen((open) => !open)}
                      >
                        +{slot.matched_deals.length - 1}
                      </button>
                    )}
                  </div>
                  {dealsOpen && slot.matched_deals.length > 1 && (
                    <div className="absolute left-0 top-full z-40 mt-1 w-64 rounded-xl border border-stone-200 bg-white p-2 shadow-lg dark:border-stone-700 dark:bg-stone-900">
                      <ul className="space-y-1.5">
                        {slot.matched_deals.map((deal) => (
                          <li key={deal.id} className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                            <Tag className="size-3 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{deal.item_name} {deal.sale_price_text}</span>
                            <span className="muted shrink-0 font-normal">{deal.store_name}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {((kidForksEnabled && kidNote) || prePrepNote) && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {kidForksEnabled && kidNote && (
                      <button
                        type="button"
                        className="inline-flex min-h-8 items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:hover:bg-amber-900/70"
                        title={kidNote}
                        aria-expanded={openNote === 'kid'}
                        onClick={() => setOpenNote((open) => (open === 'kid' ? null : 'kid'))}
                      >
                        <Baby className="size-3.5" aria-hidden="true" />
                        Kid Fork
                      </button>
                    )}
                    {prePrepNote && (
                      <button
                        type="button"
                        className="inline-flex min-h-8 items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                        title={prePrepNote}
                        aria-expanded={openNote === 'prep'}
                        onClick={() => setOpenNote((open) => (open === 'prep' ? null : 'prep'))}
                      >
                        <Clock className="size-3.5" aria-hidden="true" />
                        Pre-Prep
                      </button>
                    )}
                  </div>
                  {openNote === 'kid' && kidNote && (
                    <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-200">
                      {kidNote}
                    </p>
                  )}
                  {openNote === 'prep' && prePrepNote && (
                    <p className="rounded-xl bg-stone-100 px-3 py-2 text-sm text-stone-800 dark:bg-stone-800/70 dark:text-stone-200">
                      {prePrepNote}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ) : planned ? (
        <p className="muted mt-3 text-sm">No meal assigned yet.</p>
      ) : (
        <p className="muted mt-3 text-sm">{slot.slot_type === 'skip' ? 'Unplanned / Skip' : SLOT_LABELS[slot.slot_type as SlotType]}</p>
      )}

      {(isEditable || (planned && meal?.status === 'candidate')) && (
        <div className="pt-4">
          {planned ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {isEditable && (
                  <RerollSplitButton
                    dayName={dayName}
                    disabled={disabled}
                    rerolling={rerolling}
                    onReroll={(mode) => onReroll(slot, mode)}
                    onNightAction={handleNightAction}
                  />
                )}
              </div>
              {saveFavorite.error && <p role="alert" className="error-banner mt-2">{saveFavorite.error.message}</p>}
              {isEditable && mealPickerOpen && mealPicker}
            </>
          ) : (
            <div className="space-y-2">
              <select
                className="input py-1.5 text-sm"
                aria-label={`Dinner type for ${dayName}`}
                value={slot.slot_type}
                onChange={(event) => onPatch(slot, { slot_type: event.target.value as SlotType })}
                disabled={disabled}
              >
                {Object.entries(SLOT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              {meals.length > 0 ? (
                mealPicker
              ) : (
                <p className="muted text-xs">Add favorite meals to plan this night.</p>
              )}
            </div>
          )}
        </div>
      )}

      <DayBreakfastLunchFooter plan={plan} slot={slot} meals={meals} disabled={disabled} />

      {planned && meal && (
        <div className="mt-auto border-t border-stone-200 pt-2.5 dark:border-stone-800">
          <FeedbackBar
            key={`${slot.id}:${meal.id}`}
            mealId={meal.id}
            slotId={slot.id}
            latestRating={slot.latest_feedback?.rating ?? null}
            onSaved={onFeedbackSaved}
            variant="compact"
          />
        </div>
      )}
    </article>
  )
}

function PlanningSkeleton() {
  const [stage, setStage] = useState(0)

  useEffect(() => {
    const interval = window.setInterval(() => {
      setStage((current) => (current + 1) % PLANNING_STAGES.length)
    }, 3200)
    return () => window.clearInterval(interval)
  }, [])

  return (
    <div className="mt-5" aria-label="Planning this week">
      <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium text-stone-700 dark:text-stone-300">
        <RefreshCw className="size-4 animate-spin text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        {PLANNING_STAGES[stage]}
      </div>
      <div className="mt-2 flex gap-1.5" aria-hidden="true">
        {PLANNING_STAGES.map((label, index) => (
          <span
            key={label}
            className={`size-2 rounded-full ${index <= stage ? 'bg-emerald-500' : 'bg-stone-300 dark:bg-stone-700'}`}
          />
        ))}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="card p-4" aria-hidden="true">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2">
                <div className="skeleton-shimmer h-4 w-20" />
                <div className="skeleton-shimmer h-3 w-12" />
              </div>
              <div className="skeleton-shimmer h-6 w-16 rounded-full" />
            </div>
            <div className="mt-4 flex items-center gap-2">
              <div className="skeleton-shimmer size-8 rounded-full" />
              <div className="skeleton-shimmer h-5 flex-1" />
            </div>
            <div className="mt-3 flex gap-1.5">
              <div className="skeleton-shimmer h-5 w-20 rounded-full" />
              <div className="skeleton-shimmer h-5 w-24 rounded-full" />
            </div>
            <div className="skeleton-shimmer mt-3 h-10 w-full" />
          </div>
        ))}
      </div>
    </div>
  )
}


export function WeeklyPlanSection() {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [dinnerCount, setDinnerCount] = useState(session?.household.default_dinners_per_week ?? 5)
  const [useDeals, setUseDeals] = useState(true)
  const [notes, setNotes] = useState('')
  const [dayTypes, setDayTypes] = useState<Record<number, SlotType>>(() =>
    defaultDayTypes(session?.household.default_dinners_per_week ?? 5),
  )
  const [daysCustomized, setDaysCustomized] = useState(false)

  const planQuery = useQuery({
    queryKey: ['meal-plan', 'current', weekStart ?? 'household-current'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meal-plans/current', {
        params: { query: { week_start: weekStart ?? undefined } },
      })
      if (error) throw new Error(errorMessage(error))
      return data
    },
    retry: 1,
    refetchInterval: (query) => {
      if (query.state.errorUpdateCount >= 3) return false
      const currentPlan = query.state.data?.plan
      return currentPlan?.slots.some((slot) => slot.meal?.enrichment_status === 'pending')
        ? 2000
        : false
    },
  })
  const plan = planQuery.data?.plan ?? null
  const displayedWeekStart = planQuery.data?.week_start_date ?? weekStart ?? toDateInput(currentSunday())

  const navigateWeeks = (weeks: number) => {
    const defaultCount = session?.household.default_dinners_per_week ?? 5
    setDinnerCount(defaultCount)
    setUseDeals(true)
    setNotes('')
    setDayTypes(defaultDayTypes(defaultCount))
    setDaysCustomized(false)
    setWeekStart(addWeeks(displayedWeekStart, weeks))
  }

  const mealsQuery = useQuery({
    queryKey: ['meals', 'planner-active'],
    enabled: !plan || plan.status !== 'completed',
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/meals', { params: { query: { status: 'active' } } })
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  const invalidatePlan = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meal-plan'] })
  }

  const generate = useMutation({
    mutationFn: async () => {
      const currentWeek = planQuery.data ?? (await planQuery.refetch()).data
      if (!currentWeek) throw new Error('Unable to determine the household week. Try again.')
      const plannedDays = DAY_PRIORITY.filter((day) => dayTypes[day] === 'planned_meal')
      const overrides = Object.fromEntries(
        Object.entries(dayTypes)
          .filter(([, type]) => type !== 'planned_meal')
          .map(([day, type]) => [day, type]),
      ) as Schemas['MealPlanGenerateRequest']['slot_overrides']
      const body: Schemas['MealPlanGenerateRequest'] = {
        week_start_date: currentWeek.week_start_date,
        dinners_count: Math.max(1, Math.min(7, plannedDays.length || dinnerCount)),
        ...(daysCustomized ? { days: plannedDays, slot_overrides: overrides } : {}),
        use_deals: useDeals,
        notes: notes.trim() || null,
        replace_locked: true,
        avoid_current_plan: true,
      }
      const { data, error } = await api.POST('/api/v1/meal-plans/generate', { body })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })

  const patchSlot = useMutation({
    mutationFn: async ({ slot, body }: { slot: Slot; body: Schemas['SlotUpdateRequest'] }) => {
      if (!plan) throw new Error('No meal plan loaded.')
      const { data, error } = await api.PATCH('/api/v1/meal-plans/{plan_id}/slots/{slot_id}', {
        params: { path: { plan_id: plan.id, slot_id: slot.id } },
        body,
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })
  const reroll = useMutation({
    mutationFn: async ({ slot, mode }: { slot: Slot; mode: RerollMode }) => {
      if (!plan) throw new Error('No meal plan loaded.')
      const { data, error } = await api.POST('/api/v1/meal-plans/{plan_id}/slots/{slot_id}/reroll', {
        params: { path: { plan_id: plan.id, slot_id: slot.id } },
        body: { mode },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: invalidatePlan,
  })

  const allergiesConfirmed = Boolean(session?.household.allergies_confirmed_at)
  const busy = generate.isPending || patchSlot.isPending || reroll.isPending
  const plannedDays = DAY_PRIORITY.filter((day) => dayTypes[day] === 'planned_meal')
  const actionError = generate.error ?? patchSlot.error ?? reroll.error
  const canCustomize = plan?.status !== 'completed'

  const updateDinnerCount = (count: number) => {
    const clamped = Math.max(1, Math.min(7, count))
    setDinnerCount(clamped)
    setDayTypes(defaultDayTypes(clamped))
    setDaysCustomized(true)
  }

  const sortedSlots = [...(plan?.slots ?? [])].sort((a, b) => a.slot_date.localeCompare(b.slot_date))
  const skipSlots = sortedSlots.filter((slot) => slot.slot_type === 'skip')
  const allSkipped = sortedSlots.length > 0 && skipSlots.length === sortedSlots.length
  const mainSlots = allSkipped ? sortedSlots : sortedSlots.filter((slot) => slot.slot_type !== 'skip')

  return (
    <section className="card" aria-labelledby="weekly-plan-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="weekly-plan-heading" className="flex items-center gap-2 text-lg font-semibold">
            <CalendarDays className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            This Week&apos;s Dinners
          </h2>
          <p className="muted mt-1 text-sm">Plan proven favorites and a few sale-inspired new ideas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-secondary px-2.5 py-1.5" onClick={() => navigateWeeks(-1)} disabled={planQuery.isPending}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            Prev Week
          </button>
          <span className="min-w-28 text-center text-sm font-medium">{formatWeekLabel(displayedWeekStart)}</span>
          <button type="button" className="btn btn-secondary px-2.5 py-1.5" onClick={() => navigateWeeks(1)} disabled={planQuery.isPending}>
            Next Week
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!allergiesConfirmed ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" disabled>
              Plan My Week
            </button>
            <span className="muted text-sm">
              Confirm allergies first. <Link to="/onboarding" className="text-emerald-700 underline dark:text-emerald-400">Finish onboarding</Link>
            </span>
          </div>
        ) : plan ? (
          <>
            <Link to={`/shopping?week_start=${displayedWeekStart}`} className="btn btn-primary">
              View Shopping List
            </Link>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => generate.mutate()}
              disabled={busy || plannedDays.length === 0}
            >
              Regenerate Week
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => generate.mutate()}
            disabled={busy || plannedDays.length === 0}
          >
            Plan My Week
          </button>
        )}
      </div>

      {canCustomize && (
        <div className="mt-4 rounded-lg border border-stone-200 dark:border-stone-800">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            aria-label="Customize this week"
            aria-expanded={customizeOpen}
            onClick={() => setCustomizeOpen((value) => !value)}
          >
            <span>
              <span className="text-sm font-semibold">Customize this week</span>
              <span className="muted ml-2 text-xs">
                {plannedDays.length} dinners · Deals {useDeals ? 'on' : 'off'}
              </span>
            </span>
            <ChevronDown className={`size-4 transition-transform ${customizeOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {customizeOpen && (
            <div className="border-t border-stone-200 p-4 dark:border-stone-800">
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label htmlFor="planner-dinner-count" className="label">
                    Dinners this week
                  </label>
                  <input
                    id="planner-dinner-count"
                    className="input"
                    type="number"
                    min={1}
                    max={7}
                    value={dinnerCount}
                    onChange={(event) => updateDinnerCount(Number(event.target.value))}
                  />
                </div>
                <div className="flex items-end">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      className="size-4 accent-emerald-600"
                      checked={useDeals}
                      onChange={(event) => setUseDeals(event.target.checked)}
                    />
                    Use weekly store deals
                  </label>
                </div>
                <div>
                  <label htmlFor="planner-week-notes" className="label">
                    Week notes
                  </label>
                  <input
                    id="planner-week-notes"
                    className="input"
                    placeholder="e.g., quick 30-min meal Tuesday"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {DAY_NAMES.map((name, day) => (
                  <label key={name} className="text-xs font-medium text-stone-600 dark:text-stone-400">
                    {name.slice(0, 3)}
                    <select
                      className="input mt-1"
                      aria-label={`${name} plan type`}
                      value={dayTypes[day]}
                      onChange={(event) => {
                        setDaysCustomized(true)
                        setDayTypes((current) => ({ ...current, [day]: event.target.value as SlotType }))
                      }}
                    >
                      {Object.entries(SLOT_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {(planQuery.error || generate.error) &&
        [planQuery.error, generate.error].some(
          (err) => err && /failed to fetch|load failed|networkerror|fetch failed/i.test(err.message),
        ) && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200"
          >
            <span>
              Could not reach SupperGrid right now (the server may be restarting). Try again in a few seconds.
            </span>
            <button
              type="button"
              className="rounded-full bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-700"
              onClick={() => {
                generate.reset()
                void planQuery.refetch()
              }}
            >
              Retry
            </button>
          </div>
        )}
      {plan && (plan.generation_summary.warnings?.length ?? 0) > 0 && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          {(plan.generation_summary.warnings ?? []).map((warning, index) => (
            <p key={`${warning}-${index}`}>{warning}</p>
          ))}
        </div>
      )}
      {actionError && <p role="alert" className="error-banner mt-4">{mutationError(actionError)}</p>}
      {planQuery.error && <p role="alert" className="error-banner mt-4">{planQuery.error.message}</p>}

      {generate.isPending ? (
        <PlanningSkeleton />
      ) : planQuery.isPending ? (
        <p className="muted mt-5">Loading this week…</p>
      ) : plan ? (
        <>
          <PrePrepStrip reminders={plan.pre_prep_reminders ?? []} />
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {mainSlots.map((slot) => (
              <DinnerSlotCard
                key={slot.id}
                plan={plan}
                slot={slot}
                meals={mealsQuery.data ?? []}
                disabled={busy}
                rerolling={reroll.isPending && reroll.variables?.slot.id === slot.id}
                onPatch={(target, body) => patchSlot.mutate({ slot: target, body })}
                onReroll={(target, mode) => reroll.mutate({ slot: target, mode })}
                onFeedbackSaved={() => void invalidatePlan()}
              />
            ))}
          </div>
          {!allSkipped && skipSlots.length > 0 && (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-stone-700 dark:text-stone-300">Unplanned nights</h3>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {skipSlots.map((slot) => (
                  <DinnerSlotCard
                    key={slot.id}
                    compact
                    plan={plan}
                    slot={slot}
                    meals={mealsQuery.data ?? []}
                    disabled={busy}
                    rerolling={reroll.isPending && reroll.variables?.slot.id === slot.id}
                    onPatch={(target, body) => patchSlot.mutate({ slot: target, body })}
                    onReroll={(target, mode) => reroll.mutate({ slot: target, mode })}
                    onFeedbackSaved={() => void invalidatePlan()}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="mt-5 rounded-lg border border-dashed border-stone-300 px-4 py-8 text-center dark:border-stone-700">
          <h3 className="font-semibold">No dinner plan for this week yet</h3>
          <p className="muted mt-1 text-sm">Use Plan My Week to create a plan in seconds.</p>
        </div>
      )}
    </section>
  )
}
