import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown,
  Baby,
  Backpack,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CookingPot,
  Heart,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingCart,
  Sun,
  Tag,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { DAY_NAMES, DAY_PRIORITY, DayScheduleStrip, SLOT_LABELS, type SlotType } from './DayScheduleStrip'
import { EmptyStateCard } from './EmptyStateCard'
import { IntegerStepper } from './IntegerStepper'
import { MealPhoto } from './MealPhoto'
import { MobileSheet } from './MobileSheet'
import { NewMealRatioSlider } from './NewMealRatioSlider'
import { FeedbackBar } from './FeedbackBar'
import { SafetyBadge } from './SafetyBadge'
import { SmoothDisclosure } from './SmoothDisclosure'
import { WeekGenerationProgress } from './WeekGenerationProgress'

type Plan = Schemas['MealPlanOut']
type Slot = Schemas['MealPlanSlotOut']
type Meal = Schemas['MealSummaryOut']
type RerollMode = Schemas['SlotRerollRequest']['mode']
type SkipUndoState = {
  slotId: string
  dayName: string
  restoreBody: Schemas['SlotUpdateRequest']
}

const REROLL_OPTIONS: { mode: RerollMode; label: string; mobileLabel: string }[] = [
  { mode: 'any', label: 'Any idea', mobileLabel: 'Reroll any dinner' },
  { mode: 'favorite', label: 'Family Favorite', mobileLabel: 'Swap to a Family Favorite' },
  { mode: 'new', label: 'New Idea', mobileLabel: 'Try a New Idea' },
  { mode: 'deal_focused', label: 'On Sale', mobileLabel: 'Use a Weekly Deal' },
]
function pad(value: number) {
  return String(value).padStart(2, '0')
}

function toDateInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dateInputInTimeZone(date: Date, timeZone: string) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date).map((part) => [part.type, part.value]),
    )
    if (parts.year && parts.month && parts.day) return `${parts.year}-${parts.month}-${parts.day}`
  } catch {
    // Invalid or unsupported stored time zones fall back to the device date.
  }
  return toDateInput(date)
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

function reconcileDayTypesForCount(
  currentDayTypes: Record<number, SlotType>,
  targetCount: number,
  defaultScheduleTypes: Record<number, SlotType>,
): Record<number, SlotType> {
  const next = { ...defaultScheduleTypes, ...currentDayTypes }
  const plannedCount = () => DAY_PRIORITY.filter((day) => next[day] === 'planned_meal').length

  if (plannedCount() > targetCount) {
    for (const day of [...DAY_PRIORITY].reverse()) {
      if (plannedCount() <= targetCount) break
      if (next[day] === 'planned_meal') next[day] = 'skip'
    }
  } else if (plannedCount() < targetCount) {
    for (const day of DAY_PRIORITY) {
      if (plannedCount() >= targetCount) break
      if (next[day] === 'skip') next[day] = 'planned_meal'
    }
  }
  return next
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
        <span className="mt-1 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium tabular-meta text-stone-600 dark:bg-stone-700/60 dark:text-stone-300">
          {rhythm}
        </span>
      )}
    </div>
  )
}

function PrePrepStrip({
  reminders,
  todayIso,
}: {
  reminders: NonNullable<Plan['pre_prep_reminders']>
  todayIso: string
}) {
  const single = reminders.length === 1
  const [open, setOpen] = useState(single)
  if (reminders.length === 0) return null
  const sorted = [...reminders].sort((a, b) => a.slot_date.localeCompare(b.slot_date))
  const nextIndex = single ? -1 : sorted.findIndex((reminder) => reminder.slot_date >= todayIso)
  const next = sorted[nextIndex]
  const notes = (items: typeof reminders) => (
    <ul className="space-y-2 pb-2">
      {items.map((reminder) => (
        <li key={reminder.slot_id} className="text-sm">
          <span className="font-semibold">
            {DAY_NAMES[reminder.day_of_week]} ({reminder.meal_title})
            {reminder.schedule_label ? ` · ${reminder.schedule_label}` : ''}:
          </span>{' '}
          {reminder.note}
        </li>
      ))}
    </ul>
  )
  return (
    <section className="surface-sage rounded-2xl px-3 py-1 sm:px-4" aria-label="Pre-prep reminders">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {single ? (
          <span>
            <span className="font-semibold">Pre-Prep Ahead</span>
            <span className="muted ml-2 text-xs tabular-meta">1 night</span>
          </span>
        ) : (
          <>
            <span className="font-semibold" aria-hidden="true">{open || !next ? 'Pre-Prep Ahead' : 'Next prep'}</span>
            <span className="ml-auto font-medium tabular-meta">All {reminders.length} prep notes</span>
          </>
        )}
        <ChevronDown className={`size-4 shrink-0 transition-transform ${open ? 'rotate-180 duration-[var(--sg-duration-base)]' : ''}`} aria-hidden="true" />
      </button>
      {nextIndex > 0 && <SmoothDisclosure open={open}>{notes(sorted.slice(0, nextIndex))}</SmoothDisclosure>}
      {next && notes([next])}
      {nextIndex < sorted.length - 1 && (
        <SmoothDisclosure open={open}>{notes(sorted.slice(nextIndex + 1))}</SmoothDisclosure>
      )}
    </section>
  )
}

function TonightBand({ slot, onJump }: { slot: Slot; onJump: () => void }) {
  const meal = slot.slot_type === 'planned_meal' ? slot.meal : null
  const total = totalMinutes(slot)
  if (!meal) {
    const label = slot.slot_type === 'planned_meal' ? 'No meal assigned yet' : SLOT_LABELS[slot.slot_type as SlotType]
    return (
      <button
        type="button"
        className="surface-cream flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left text-sm"
        aria-label={`Jump to Tonight: ${label}`}
        onClick={onJump}
      >
        <span>
          <span className="font-semibold">Tonight:</span> {label}
        </span>
        <ArrowDown className="size-4 shrink-0" aria-hidden="true" />
      </button>
    )
  }
  return (
    <button
      type="button"
      className="surface-cream flex min-h-24 w-full cursor-pointer items-center gap-3.5 rounded-2xl p-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.06),0_6px_18px_rgba(120,72,20,0.08)] transition-colors hover:border-amber-400 focus-visible:ring-2 focus-visible:ring-emerald-600/40 focus-visible:outline-none sm:gap-5 sm:px-4 dark:hover:border-amber-700"
      aria-label={`Jump to Tonight: ${meal.title}${total != null ? `, ${total} min` : ''}`}
      onClick={onJump}
    >
      <MealPhoto mealId={meal.id} tags={meal.tags} variant="thumb" imageUrl={meal.image_url} alt="" />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold tracking-[0.06em] text-amber-900 uppercase dark:text-amber-200">Tonight</span>
        <span className="mt-0.5 line-clamp-3 font-editorial text-[1.3125rem]/6.25 [overflow-wrap:anywhere] lg:text-2xl/7">{meal.title}</span>
        {total != null && (
          <span className="muted mt-1 flex items-center gap-1 text-sm tabular-meta">
            <Clock className="size-3.5" aria-hidden="true" />
            {total} min
          </span>
        )}
      </span>
      <ArrowDown className="size-5 shrink-0 text-amber-900 dark:text-amber-200" aria-hidden="true" />
    </button>
  )
}

type NightAction = 'pick_saved' | SlotType

const NIGHT_ACTIONS: { action: Exclude<NightAction, 'pick_saved'>; label: string }[] = [
  { action: 'leftovers', label: 'Switch to Leftovers' },
  { action: 'eat_out', label: 'Switch to Eat Out' },
  { action: 'skip', label: 'Skip this night' },
]

const MOBILE_QUERY = '(width < 768px)'

function subscribeToMobile(listener: () => void) {
  const media = window.matchMedia(MOBILE_QUERY)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

const choiceClass = 'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-base font-medium hover:bg-stone-100 focus-visible:bg-stone-100 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800'

function SavedMealList({ meals, currentId, onPick }: {
  meals: Meal[]
  currentId: Slot['meal_id']
  onPick: (mealId: string) => void
}) {
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matches = meals.filter((meal) => meal.title.toLowerCase().includes(query))
  return (
    <>
      <input
        type="search"
        className="input mb-2 min-h-11 sm:text-base"
        aria-label="Search saved meals"
        placeholder="Search saved meals"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {matches.length === 0 && <p className="muted py-3">No matching saved meals.</p>}
      {matches.map((meal) => (
        <button
          key={meal.id}
          type="button"
          className={choiceClass}
          aria-current={meal.id === currentId}
          onClick={() => onPick(meal.id)}
        >
          <MealPhoto mealId={meal.id} tags={meal.tags} variant="thumb" className="size-12!" imageUrl={meal.image_url} alt="" />
          <span className="min-w-0 wrap-anywhere">
            {meal.title}
            <span className="muted block text-sm tabular-meta">
              {meal.cook_minutes == null ? 'Cook time unavailable' : `${meal.cook_minutes} min cook`}
              {meal.id === currentId && ' · Current meal'}
            </span>
          </span>
        </button>
      ))}
    </>
  )
}

function RerollSplitButton({
  dayName,
  mobile,
  slot,
  meals,
  onPick,
  disabled,
  rerolling,
  menuButtonRef,
  onReroll,
  onNightAction,
}: {
  dayName: string
  mobile: boolean
  slot: Slot
  meals: Meal[]
  onPick: (mealId: string) => void
  disabled: boolean
  rerolling: boolean
  menuButtonRef: RefObject<HTMLButtonElement | null>
  onReroll: (mode: RerollMode) => void
  onNightAction: (action: NightAction) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const planned = slot.slot_type === 'planned_meal'
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerId = `dinner-options-${slot.id}`

  // A refetch can move this slot between grids after the sheet has returned focus.
  useLayoutEffect(() => {
    const trigger = menuButtonRef.current
    return () => {
      if (!mobile || document.activeElement !== trigger) return
      queueMicrotask(() => {
        if (document.activeElement === document.body) document.getElementById(triggerId)?.focus()
      })
    }
  }, [menuButtonRef, mobile, triggerId])

  useEffect(() => {
    if (!menuOpen || mobile) return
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
  }, [menuOpen, mobile])

  const choose = (mode: RerollMode) => {
    if (disabled) return
    if (menuOpen && !mobile) menuButtonRef.current?.focus()
    setMenuOpen(false)
    onReroll(mode)
  }

  const chooseAction = (action: NightAction) => {
    if (disabled) return
    if (!mobile) menuButtonRef.current?.focus()
    setMenuOpen(false)
    onNightAction(action)
  }

  return (
    // aria-disabled rather than disabled: a disabled button would drop focus while the new dinner loads.
    <div ref={rootRef} className="relative inline-flex gap-2">
      {planned && (
        <button
          type="button"
          className="btn btn-secondary min-h-11 px-2.5 py-1.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          onClick={() => choose('any')}
          aria-disabled={disabled}
        >
          <RefreshCw className={`size-4 ${rerolling ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
          Reroll
        </button>
      )}
      <button
        id={triggerId}
        ref={menuButtonRef}
        type="button"
        className="btn btn-secondary min-h-11 min-w-11 px-2.5 py-1.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        aria-label={`More reroll options for ${dayName}`}
        aria-haspopup={mobile ? 'dialog' : 'menu'}
        aria-expanded={menuOpen}
        onClick={() => {
          if (disabled) return
          setPicking(false)
          setMenuOpen((open) => !open)
        }}
        aria-disabled={disabled}
      >
        {!planned && 'Dinner options'}
        <ChevronDown className={`size-4 transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {mobile ? (
        <MobileSheet
          open={menuOpen}
          title={picking ? 'Pick a saved meal' : `${dayName} dinner options`}
          triggerRef={menuButtonRef}
          onClose={() => setMenuOpen(false)}
          onBack={picking ? () => setPicking(false) : undefined}
        >
          {picking ? (
            <SavedMealList
              meals={meals}
              currentId={slot.meal_id}
              onPick={(id) => {
                if (disabled) return
                setMenuOpen(false)
                onPick(id)
              }}
            />
          ) : (
            <>
              <section aria-label="Swap Dinner">
                <h3 className="muted px-3 text-sm font-semibold">Swap Dinner</h3>
                {REROLL_OPTIONS.map(({ mode, mobileLabel }) => (
                  <button key={mode} type="button" className={choiceClass} onClick={() => choose(mode)}>
                    {mobileLabel}
                  </button>
                ))}
                <button type="button" className={choiceClass} onClick={() => setPicking(true)}>
                  Pick a saved meal… <ChevronRight className="ml-auto size-5" aria-hidden="true" />
                </button>
              </section>
              <section aria-label="Change Night Type" className="mt-2 border-t border-stone-200 pt-3 dark:border-stone-700">
                <h3 className="muted px-3 text-sm font-semibold">Change Night Type</h3>
                {!planned && (
                  <button type="button" className={choiceClass} onClick={() => chooseAction('planned_meal')}>
                    Restore planned dinner
                  </button>
                )}
                {NIGHT_ACTIONS.filter(({ action }) => action !== slot.slot_type).map(({ action }) => (
                  <button key={action} type="button" className={choiceClass} onClick={() => chooseAction(action)}>
                    {action === 'skip' ? 'Skip this night' : SLOT_LABELS[action]}
                  </button>
                ))}
              </section>
            </>
          )}
        </MobileSheet>
      ) : menuOpen && (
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
              className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none dark:text-stone-200 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800"
              onClick={() => choose(option.mode)}
            >
              {option.label}
            </button>
          ))}
          <div className="my-1 border-t border-stone-200 dark:border-stone-700" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none dark:text-stone-200 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800"
            onClick={() => chooseAction('pick_saved')}
          >
            Pick a saved meal…
          </button>
          {NIGHT_ACTIONS.map((option) => (
            <button
              key={option.action}
              type="button"
              role="menuitem"
              className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none dark:text-stone-200 dark:hover:bg-stone-800 dark:focus-visible:bg-stone-800"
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
        <span className="size-2 motion-safe:animate-pulse rounded-full bg-amber-500" aria-hidden="true" />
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

const BREAKFAST_PRESETS = [
  'Cereal',
  'Oatmeal',
  'Eggs & Toast',
  'Yogurt & Fruit',
  'Pancakes / Waffles',
  'Smoothies',
  'Bagels',
]
const LUNCH_PRESETS = [
  'Sandwiches',
  'Leftovers',
  'Wraps',
  'Snack Box',
  'Soup & Crackers',
  'Salad',
  'Mac & Cheese',
]

function chipClass(active: boolean) {
  return active
    ? 'inline-flex min-h-10 items-center rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white'
    : 'inline-flex min-h-10 items-center rounded-full bg-stone-200 px-3 py-1 text-xs font-semibold text-stone-600 dark:bg-stone-800 dark:text-stone-300'
}

function QuickOptionChips({
  presets,
  customOptions,
  selected,
  disabled,
  onToggle,
  onForget,
}: {
  presets: string[]
  customOptions: string[]
  selected: string[]
  disabled: boolean
  onToggle: (option: string) => void
  onForget: (option: string) => void
}) {
  const selectedKeys = new Set(selected.map((option) => option.toLowerCase()))
  const presetKeys = new Set(presets.map((option) => option.toLowerCase()))
  const remembered = customOptions.filter((option) => !presetKeys.has(option.toLowerCase()))
  return (
    <div className="flex flex-wrap gap-2">
      {presets.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={selectedKeys.has(option.toLowerCase())}
          className={chipClass(selectedKeys.has(option.toLowerCase()))}
          disabled={disabled}
          onClick={() => onToggle(option)}
        >
          {option}
        </button>
      ))}
      {selected
        .filter(
          (option) =>
            !presetKeys.has(option.toLowerCase()) &&
            !remembered.some((entry) => entry.toLowerCase() === option.toLowerCase()),
        )
        .map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={true}
            className={chipClass(true)}
            disabled={disabled}
            onClick={() => onToggle(option)}
          >
            {option}
          </button>
        ))}
      {remembered.map((option) => (
        <span
          key={option}
          className={`inline-flex items-center overflow-hidden rounded-full text-xs font-semibold ${
            selectedKeys.has(option.toLowerCase())
              ? 'bg-emerald-600 text-white'
              : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
          }`}
        >
          <button
            type="button"
            aria-pressed={selectedKeys.has(option.toLowerCase())}
            className="inline-flex min-h-10 items-center px-3 py-1"
            disabled={disabled}
            onClick={() => onToggle(option)}
          >
            {option}
          </button>
          <button
            type="button"
            aria-label={`Forget ${option}`}
            className="pr-1.5 opacity-60 hover:opacity-100"
            disabled={disabled}
            onClick={() => onForget(option)}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  )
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
  const { session, refreshSession } = useAuth()
  const queryClient = useQueryClient()
  const [breakfastOpen, setBreakfastOpen] = useState(false)
  const [lunchEditor, setLunchEditor] = useState<string | null>(null)
  const [mode, setMode] = useState<BreakfastMode>(slot.breakfast?.mode ?? 'options')
  const [pickedOptions, setPickedOptions] = useState<string[]>([])
  const [customInput, setCustomInput] = useState('')
  const [lunchNotes, setLunchNotes] = useState('')
  const [mealId, setMealId] = useState(slot.breakfast?.meal_id ?? '')
  const breakfastEditorRef = useRef<HTMLDivElement>(null)
  const lunchEditorRef = useRef<HTMLDivElement>(null)

  const scrollEditorIntoView = (ref: RefObject<HTMLDivElement | null>) => {
    window.requestAnimationFrame(() => {
      const element = ref.current
      if (element && typeof element.scrollIntoView === 'function') {
        element.scrollIntoView({ block: 'nearest' })
      }
    })
  }

  const showFooter = session?.household.show_breakfast_lunch_on_week ?? true
  const breakfast = slot.breakfast ?? null
  const lunches = slot.lunches ?? []
  const customBreakfastOptions = session?.household.custom_breakfast_options ?? []
  const customLunchOptions = session?.household.custom_lunch_options ?? []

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
      setBreakfastOpen(false)
      await invalidate()
      await refreshSession()
    },
  })

  const saveLunch = useMutation({
    mutationFn: async (body: Schemas['DayLunchUpdateRequest']) => {
      const { error } = await api.PUT('/api/v1/meal-plans/{plan_id}/days/{day_of_week}/lunch', {
        params: { path: { plan_id: plan.id, day_of_week: slot.day_of_week } },
        body,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await invalidate()
      await refreshSession()
    },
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

  const forgetCustomOption = useMutation({
    mutationFn: async ({ key, value }: { key: 'breakfast' | 'lunch'; value: string }) => {
      // Read the latest household first so options another member just added are kept.
      const { data: fresh, error: loadError } = await api.GET('/api/v1/households/current')
      if (loadError) throw new Error(errorMessage(loadError))
      const current = (key === 'breakfast' ? fresh?.custom_breakfast_options : fresh?.custom_lunch_options) ?? []
      const next = current.filter((option) => option.toLowerCase() !== value.toLowerCase())
      const { error } = await api.PATCH('/api/v1/households/current', {
        body:
          key === 'breakfast'
            ? { custom_breakfast_options: next }
            : { custom_lunch_options: next },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => refreshSession(),
  })

  if (!showFooter) return null

  const openBreakfastEditor = () => {
    const opening = !breakfastOpen
    setMode(breakfast?.mode ?? 'options')
    // Saves join picks with ', ' and custom options never contain commas (the
    // backend comma-splits them), so commas always separate top-level picks.
    // Within each comma chunk, legacy '·'-joined fragments are split and
    // greedily re-merged when they together form a remembered custom option.
    const rawText = breakfast?.options_text ?? ''
    const picks: string[] = []
    const chunks = rawText
      .split(',')
      .map((chunk) => chunk.trim())
      .filter(Boolean)
    for (const chunk of chunks) {
      const atoms = chunk
        .split(/\s*·\s*/)
        .map((option) => option.trim())
        .filter(Boolean)
      let index = 0
      while (index < atoms.length) {
        let merged = false
        for (let len = Math.min(4, atoms.length - index); len > 1; len--) {
          const candidate = atoms.slice(index, index + len).join(' · ')
          if (customBreakfastOptions.some((option) => option.toLowerCase() === candidate.toLowerCase())) {
            picks.push(candidate)
            index += len
            merged = true
            break
          }
        }
        if (!merged) {
          picks.push(atoms[index]!)
          index += 1
        }
      }
    }
    setPickedOptions(picks.filter(Boolean))
    setMealId(breakfast?.meal_id ?? '')
    setCustomInput('')
    setLunchEditor(null)
    setBreakfastOpen((open) => !open)
    if (opening) scrollEditorIntoView(breakfastEditorRef)
  }

  const toggleOption = (option: string) => {
    setMode('options')
    setPickedOptions((current) =>
      current.some((entry) => entry.toLowerCase() === option.toLowerCase())
        ? current.filter((entry) => entry.toLowerCase() !== option.toLowerCase())
        : [...current, option],
    )
  }

  const addCustomBreakfastOption = () => {
    const trimmed = customInput.trim()
    if (!trimmed) return
    setMode('options')
    setPickedOptions((current) =>
      current.some((entry) => entry.toLowerCase() === trimmed.toLowerCase())
        ? current
        : [...current, trimmed],
    )
    setCustomInput('')
  }

  const breakfastLabel =
    breakfast?.mode === 'skip'
      ? 'Skipped'
      : breakfast?.mode === 'prepared_meal'
        ? (breakfast.meal_title ?? 'Prepared meal')
        : (breakfast?.options_text ?? null)

  return (
    <div className="mt-3 border-t border-stone-200/70 pt-2.5 text-xs dark:border-stone-700/80" aria-label="Breakfast and school lunch">
      <div className="flex items-center gap-1.5 text-stone-600 dark:text-stone-400">
        <Sun className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span className="font-semibold">Breakfast</span>
        {breakfast == null ? (
          <button
            type="button"
            className="muted truncate hover:text-emerald-700 dark:hover:text-emerald-400"
            disabled={disabled}
            onClick={openBreakfastEditor}
          >
            Add breakfast…
          </button>
        ) : breakfast.mode === 'prepared_meal' && breakfast.meal_id ? (
          <Link
            to={`/meals/${breakfast.meal_id}`}
            state={{ backTo: '/', backLabel: 'Back to This Week' }}
            className="min-w-0 flex-1 text-emerald-700 [overflow-wrap:anywhere] hover:underline dark:text-emerald-400"
          >
            {breakfastLabel}
          </Link>
        ) : (
          <button
            type="button"
            className="min-w-0 flex-1 text-left [overflow-wrap:anywhere] hover:text-emerald-700 dark:hover:text-emerald-400"
            title={breakfastLabel ?? undefined}
            disabled={disabled}
            onClick={openBreakfastEditor}
          >
            {breakfastLabel}
          </button>
        )}
        <button
          type="button"
          className="ml-auto -my-1 inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:text-emerald-700 dark:text-stone-400 dark:hover:text-emerald-400"
          aria-label={`Edit breakfast for ${DAY_NAMES[slot.day_of_week]}`}
          aria-expanded={breakfastOpen}
          disabled={disabled}
          onClick={openBreakfastEditor}
        >
          <Pencil className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {breakfastOpen && (
        <div ref={breakfastEditorRef} className="mt-2 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2 dark:border-stone-700 dark:bg-stone-900/60">
          <QuickOptionChips
            presets={BREAKFAST_PRESETS}
            customOptions={customBreakfastOptions}
            selected={mode === 'options' ? pickedOptions : []}
            disabled={disabled || saveBreakfast.isPending}
            onToggle={toggleOption}
            onForget={(option) => forgetCustomOption.mutate({ key: 'breakfast', value: option })}
          />
          <div className="flex flex-wrap gap-1">
            <input
              className="input min-w-0 flex-1 basis-40 py-1 text-base sm:text-xs"
              aria-label="Breakfast options"
              placeholder="Add custom option (remembered)…"
              value={customInput}
              onChange={(event) => setCustomInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addCustomBreakfastOption()
                }
              }}
            />
            <button
              type="button"
              className="btn btn-secondary px-3 py-1 text-xs"
              disabled={!customInput.trim()}
              onClick={addCustomBreakfastOption}
            >
              Add
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              aria-pressed={mode === 'skip'}
              className={chipClass(mode === 'skip')}
              disabled={disabled || saveBreakfast.isPending}
              onClick={() => setMode((current) => (current === 'skip' ? 'options' : 'skip'))}
            >
              Skip
            </button>
            <select
              className="input w-auto min-w-0 flex-1 py-1 text-base sm:text-xs"
              aria-label="Prepared breakfast meal"
              value={mode === 'prepared_meal' ? mealId : ''}
              onChange={(event) => {
                const value = event.target.value
                setMealId(value)
                setMode(value ? 'prepared_meal' : 'options')
              }}
            >
              <option value="">Or pick a saved recipe…</option>
              {meals.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-primary min-h-11 px-3 py-1 text-xs"
              disabled={
                saveBreakfast.isPending ||
                (mode === 'prepared_meal' && !mealId) ||
                (mode === 'options' && pickedOptions.length === 0)
              }
              onClick={() =>
                saveBreakfast.mutate({
                  mode,
                  options_text: mode === 'options' ? pickedOptions.join(', ') || null : null,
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
                onClick={() => saveBreakfast.mutate({ mode: 'options', reset_to_default: true })}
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
          <Link
            className="inline-block text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
            to="/staples?tab=routines"
          >
            Manage weekly groceries →
          </Link>
        </div>
      )}
      {lunches.length > 0 && (
        <div className="mt-0.5 flex items-start gap-1.5 text-stone-600 dark:text-stone-400">
          <span className="inline-flex min-h-10 shrink-0 items-center gap-1.5 font-semibold">
            <Backpack className="size-3.5 shrink-0" aria-hidden="true" />
            Lunches
          </span>
          <div className="flex min-w-0 flex-1 flex-wrap items-center">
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
                  className="inline-flex min-h-10 max-w-full min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-medium whitespace-normal text-stone-700 [overflow-wrap:anywhere] hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-700/60"
                  title={hint}
                  disabled={disabled || cycleLunch.isPending}
                  onClick={() => cycleLunch.mutate({ personId: lunch.person_id, next })}
                >
                  <span
                    className={`size-2 shrink-0 rounded-full border ${
                      lunchMode === 'off'
                        ? 'border-stone-400 dark:border-stone-500'
                        : lunchMode === 'school_plus_snacks'
                          ? 'border-sky-500/70 bg-sky-500/50'
                          : 'border-emerald-600/70 bg-emerald-600/50'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    {lunch.person_name}: {LUNCH_LABELS[lunchMode] ?? lunch.mode}
                    {lunch.notes ? ` · ${lunch.notes}` : ''}
                  </span>
                </button>
              )
            })}
          </div>
          <button
            type="button"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:text-emerald-700 dark:text-stone-400 dark:hover:text-emerald-400"
            aria-label={`Edit lunches for ${DAY_NAMES[slot.day_of_week]}`}
            aria-expanded={lunchEditor !== null}
            disabled={disabled}
            onClick={() => {
              const opening = lunchEditor === null
              setBreakfastOpen(false)
              setLunchNotes(lunches[0]?.notes ?? '')
              setLunchEditor((current) =>
                current === null ? (lunches[0]?.person_id ?? 'household') : null,
              )
              if (opening) scrollEditorIntoView(lunchEditorRef)
            }}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      {lunchEditor !== null && (() => {
        const activeLunch =
          lunches.find((lunch) => (lunch.person_id ?? 'household') === lunchEditor) ?? lunches[0]
        const personId = activeLunch?.person_id ?? null
        const personName = activeLunch?.person_name ?? 'Household'
        const selectLunchChip = (option: string) => {
          setLunchNotes((current) => (current.toLowerCase() === option.toLowerCase() ? '' : option))
        }
        return (
          <div ref={lunchEditorRef} className="relative z-10 mt-2 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2 dark:border-stone-700 dark:bg-stone-900/60">
            {lunches.length > 1 && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Choose child">
                {lunches.map((lunch) => (
                  <button
                    key={lunch.person_id ?? 'household'}
                    type="button"
                    role="tab"
                    aria-selected={lunchEditor === (lunch.person_id ?? 'household')}
                    className={`inline-flex min-h-10 items-center rounded-full px-3 py-1 text-sm font-semibold ${
                      lunchEditor === (lunch.person_id ?? 'household')
                        ? 'bg-emerald-600 text-white ring-2 ring-emerald-700/25'
                        : 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                    }`}
                    onClick={() => {
                      setLunchEditor(lunch.person_id ?? 'household')
                      setLunchNotes(lunch.notes ?? '')
                    }}
                  >
                    {lunch.person_name}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1" aria-label={`${personName} lunch mode`}>
              {(['pack', 'school_plus_snacks', 'off'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`inline-flex min-h-10 items-center rounded-full px-3 py-1 text-xs font-semibold ${
                    activeLunch?.mode === value
                      ? 'bg-emerald-700 text-white'
                      : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                  disabled={disabled || cycleLunch.isPending}
                  onClick={() => cycleLunch.mutate({ personId, next: value })}
                >
                  {LUNCH_LABELS[value]}
                </button>
              ))}
            </div>
            <QuickOptionChips
              presets={LUNCH_PRESETS}
              customOptions={customLunchOptions}
              selected={lunchNotes ? [lunchNotes] : []}
              disabled={disabled || saveLunch.isPending}
              onToggle={selectLunchChip}
              onForget={(option) => forgetCustomOption.mutate({ key: 'lunch', value: option })}
            />
            <div className="flex flex-wrap gap-1">
              <input
                className="input min-w-0 flex-1 basis-40 py-1 text-base sm:text-xs"
                aria-label="Lunch option"
                placeholder="Add custom lunch (remembered)…"
                value={lunchNotes}
                onChange={(event) => setLunchNotes(event.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-primary min-h-11 px-3 py-1 text-xs"
                disabled={saveLunch.isPending}
                onClick={() =>
                  saveLunch.mutate({
                    person_id: personId,
                    mode: (activeLunch?.mode as LunchMode) ?? 'pack',
                    notes: lunchNotes.trim() || null,
                  })
                }
              >
                Save {personName}&apos;s lunch
              </button>
            </div>
            {saveLunch.error && (
              <p role="alert" className="error-banner">
                {saveLunch.error.message}
              </p>
            )}
            <Link
              className="inline-block text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
              to="/staples?tab=routines"
            >
              Manage recurring lunch routines →
            </Link>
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
  isTonight = false,
  revealClass = '',
  onPatch,
  onReroll,
  onSkip,
  onFeedbackSaved,
}: {
  plan: Plan
  slot: Slot
  meals: Meal[]
  disabled: boolean
  rerolling: boolean
  compact?: boolean
  isTonight?: boolean
  revealClass?: string
  onPatch: (slot: Slot, body: Schemas['SlotUpdateRequest']) => void
  onReroll: (slot: Slot, mode: RerollMode) => void
  onSkip: (slot: Slot) => void
  onFeedbackSaved: () => void
}) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const kidForksEnabled = session?.household.enable_kid_forks ?? true
  const [openNote, setOpenNote] = useState<'kid' | 'prep' | null>(null)
  const [mealPickerOpen, setMealPickerOpen] = useState(false)
  const mobile = useSyncExternalStore(subscribeToMobile, () => window.matchMedia(MOBILE_QUERY).matches)
  const [dealsOpen, setDealsOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const dishKey = slot.meal_id ?? slot.slot_type
  const [dish, setDish] = useState({ key: dishKey, replaced: false })
  if (dish.key !== dishKey) setDish({ key: dishKey, replaced: true })
  const { dayName } = slotDateParts(slot)
  const total = totalMinutes(slot)
  const meal = slot.meal
  const isEditable = plan.status !== 'completed'
  const planned = slot.slot_type === 'planned_meal'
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
    mutationFn: async (mealId: string) => {
      const { error } = await api.PATCH('/api/v1/meals/{meal_id}', {
        params: { path: { meal_id: mealId } },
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

  const eligibleMeals = meals.filter((item) => item.safety?.status !== 'blocked_allergen')
  const mealPicker = (
    <select
      className="input mt-2"
      aria-label={`Pick a saved meal for ${dayName}`}
      value=""
      onChange={(event) => {
        if (event.target.value) {
          menuButtonRef.current?.focus()
          onPatch(slot, { meal_id: event.target.value })
          setMealPickerOpen(false)
        }
      }}
      disabled={disabled}
    >
      <option value="">Pick a saved meal…</option>
      {eligibleMeals.map((item) => (
        <option key={item.id} value={item.id}>
          {item.title}
        </option>
      ))}
    </select>
  )

  const cardClass = `${planned
    ? 'card-raised flex h-full min-w-0 flex-col p-4'
    : compact
      ? 'flex h-full min-w-0 flex-col rounded-xl border border-dashed border-stone-300 bg-stone-50/80 p-3 dark:border-stone-700 dark:bg-stone-900/50'
      : 'flex h-full min-w-0 flex-col rounded-2xl border border-dashed border-stone-300 bg-stone-50/80 p-4 dark:border-stone-700 dark:bg-stone-900/50'}${
    isTonight ? ' scroll-mt-20 ring-2 ring-emerald-600/35' : ''
  } ${revealClass}`

  return (
    <article tabIndex={-1} id={isTonight ? 'tonight-slot-card' : undefined} className={cardClass} aria-label={`${dayName} dinner`}>
      <div className="flex items-start justify-between gap-3">
        <DayBadge slot={slot} />
        <div className="flex items-center gap-1.5">
          {isTonight && (
            <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
              Tonight
            </span>
          )}
          {total != null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-1 text-xs font-medium tabular-meta text-stone-700 dark:bg-stone-700/60 dark:text-stone-300">
            <Clock className="size-3" aria-hidden="true" />
            {total} min
          </span>
          )}
          {planned && meal?.status === 'candidate' && (
            <button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300" disabled={disabled || saveFavorite.isPending} onClick={() => saveFavorite.mutate(meal.id)}>
              <Heart className="size-3" aria-hidden="true" /> + Favorite
            </button>
          )}
        </div>
      </div>

      {planned && meal ? (
        <div className="mt-3 space-y-3">
          <div>
            <div key={dishKey} className={dish.replaced ? 'sg-reveal-up [--sg-reveal-y:10px]' : undefined}>
              <MealPhoto
                mealId={meal.id}
                tags={meal.tags}
                variant="weekly"
                imageUrl={meal.image_url}
                alt={meal.title}
                imageSource={meal.image_source}
                attributionUrl={meal.image_attribution_url}
                attributionLabel={meal.image_attribution_label}
              />
              <Link
                to={`/meals/${meal.id}`}
                state={{ backTo: '/', backLabel: 'Back to This Week' }}
                className="mt-3 block min-w-0 font-editorial text-[1.3125rem]/6.25 text-stone-900 [overflow-wrap:anywhere] lg:text-2xl/7 hover:text-emerald-700 dark:text-stone-100 dark:hover:text-emerald-400"
              >
                {meal.title}
              </Link>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {meal.status === 'candidate' ? (
                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-300">
                  New Idea
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  <Heart
                    className={`size-3 fill-current ${
                      saveFavorite.isSuccess && saveFavorite.variables === meal.id ? 'sg-icon-pop' : ''
                    }`}
                    aria-hidden="true"
                  />
                  Favorite
                </span>
              )}
              <SafetyBadge safety={slot.safety} />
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
                      <span className="max-w-full shrink truncate rounded-full bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 dark:bg-stone-700/60 dark:text-stone-300">
                        {slot.reasoning_badge}
                      </span>
                    )}
                    {slot.matched_deals[0] && (
                      <span className="badge-deal tabular-meta min-w-0 max-w-44 shrink truncate">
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
                          <li key={deal.id} className="flex items-center gap-1.5 text-xs font-semibold tabular-meta text-emerald-800 dark:text-emerald-300">
                            <Tag className="size-3 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{deal.item_name} {deal.sale_price_text}</span>
                            <span className="muted min-w-0 font-normal [overflow-wrap:anywhere]">{deal.store_name}</span>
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
                        className="inline-flex surface-sage min-h-8 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold hover:border-emerald-500"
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
                    <p className="callout-prep">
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
          {planned || mobile || slot.slot_type === 'skip' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {isEditable && slot.slot_type === 'skip' && (
                  <button
                    type="button"
                    className="btn btn-secondary min-h-11 px-2.5 py-1.5"
                    aria-label={`Plan dinner for ${dayName}`}
                    disabled={disabled}
                    onClick={() => onReroll(slot, 'any')}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Plan dinner
                  </button>
                )}
                {isEditable && (
                  <RerollSplitButton
                    dayName={dayName}
                    mobile={mobile}
                    slot={slot}
                    meals={eligibleMeals}
                    onPick={(id) => onPatch(slot, { meal_id: id })}
                    disabled={disabled}
                    rerolling={rerolling}
                    menuButtonRef={menuButtonRef}
                    onReroll={(mode) => onReroll(slot, mode)}
                    onNightAction={handleNightAction}
                  />
                )}
                {isEditable && planned && meal && (
                  <button
                    type="button"
                    className="btn btn-secondary min-h-11 min-w-11 px-2.5 text-stone-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:text-stone-400 dark:hover:border-red-900 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                    aria-label={`Skip ${dayName} dinner`}
                    title="Skip this night"
                    disabled={disabled}
                    onClick={() => onSkip(slot)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {saveFavorite.error && <p role="alert" className="error-banner mt-2">{saveFavorite.error.message}</p>}
              {isEditable && !mobile && mealPickerOpen && mealPicker}
            </>
          ) : (
            <div className="space-y-2">
              <select
                className="input py-1.5 text-base sm:text-sm"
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
        <div className="mt-auto border-t border-stone-200/70 pt-2.5 dark:border-stone-700/80">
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


const QUICK_LINK =
  'btn min-h-10 gap-1.5 px-2 py-1.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40'
const GENERATED_REVEAL = [
  'sg-reveal-up',
  'sg-reveal-up motion-safe:[animation-delay:60ms]',
  'sg-reveal-up motion-safe:[animation-delay:120ms]',
]

export function WeeklyPlanSection({
  dealCount = 0,
  subtitle,
  children,
}: {
  dealCount?: number
  subtitle?: string
  children?: ReactNode
}) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [activeDay, setActiveDay] = useState(1)
  const [dinnerCount, setDinnerCount] = useState(session?.household.default_dinners_per_week ?? 5)
  const [newMealRatio, setNewMealRatio] = useState(session?.household.default_new_meal_ratio ?? 0.35)
  const [useDeals, setUseDeals] = useState(true)
  const [healthFocus, setHealthFocus] = useState<Schemas['HouseholdOut']['health_focus']>(
    session?.household.health_focus ?? 'balanced',
  )
  const [notes, setNotes] = useState('')
  const [dayTypes, setDayTypes] = useState<Record<number, SlotType>>(() =>
    defaultDayTypes(session?.household.default_dinners_per_week ?? 5),
  )
  const [daysCustomized, setDaysCustomized] = useState(false)
  const [dinnerDraftValid, setDinnerDraftValid] = useState(true)
  const handleDinnerDraftValidChange = useCallback((valid: boolean) => setDinnerDraftValid(valid), [])
  const [trackingGeneration, setTrackingGeneration] = useState(false)
  const [regenerateConfirmOpen, setRegenerateConfirmOpen] = useState(false)
  const [skipUndo, setSkipUndo] = useState<SkipUndoState | null>(null)
  const generationProgressRef = useRef<HTMLHeadingElement>(null)
  const generationProgressWasVisible = useRef(false)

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
      if (!currentPlan?.slots.some((slot) => slot.meal?.enrichment_status === 'pending')) return false
      return trackingGeneration ? 1500 : 2000
    },
  })
  const plan = planQuery.data?.plan ?? null
  const displayedWeekStart = planQuery.data?.week_start_date ?? weekStart ?? toDateInput(currentSunday())

  const navigateWeeks = (weeks: number) => {
    setTrackingGeneration(false)
    setRegenerateConfirmOpen(false)
    setSkipUndo(null)
    const defaultCount = session?.household.default_dinners_per_week ?? 5
    setDinnerCount(defaultCount)
    setNewMealRatio(session?.household.default_new_meal_ratio ?? 0.35)
    setUseDeals(true)
    setHealthFocus(session?.household.health_focus ?? 'balanced')
    setNotes('')
    setDayTypes(defaultDayTypes(defaultCount))
    setDaysCustomized(false)
    setDinnerDraftValid(true)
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
        new_meal_ratio: newMealRatio,
        health_focus: healthFocus,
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

  const triggerGenerate = () => {
    if (plannedDays.length === 0 || !dinnerDraftValid) return
    setRegenerateConfirmOpen(false)
    setSkipUndo(null)
    setTrackingGeneration(true)
    generate.mutate()
  }

  // While the freshly generated plan is still being refetched, fall back to the mutation's
  // own response so progress tracking never depends on background refetch state (isFetching).
  const trackedPlan = generate.data && plan?.id !== generate.data.id ? generate.data : plan
  const generationMeals = [...new Map(
    (trackedPlan?.slots ?? [])
      .filter((slot) => slot.slot_type === 'planned_meal' && slot.meal)
      .map((slot) => [slot.meal!.id, { id: slot.meal!.id, title: slot.meal!.title, status: slot.meal!.enrichment_status }]),
  ).values()]
  const generationPending = generationMeals.filter((meal) => meal.status === 'pending').length
  const generationFailed = generationMeals.filter((meal) => meal.status === 'failed').length

  const showGenerationProgress =
    trackingGeneration &&
    !generate.isError &&
    (generate.isPending || (generationPending > 0 && generationFailed === 0))

  useEffect(() => {
    if (showGenerationProgress && !generationProgressWasVisible.current) {
      const target = generationProgressRef.current
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
      target?.focus()
    }
    generationProgressWasVisible.current = showGenerationProgress
  }, [showGenerationProgress])

  const allergiesConfirmed = Boolean(session?.household.allergies_confirmed_at)
  const busy = generate.isPending || patchSlot.isPending || reroll.isPending
  const plannedDays = DAY_PRIORITY.filter((day) => dayTypes[day] === 'planned_meal')
  const actionError = generate.error ?? patchSlot.error ?? reroll.error
  const canCustomize = plan?.status !== 'completed'
  const healthFocusLabels = { flexible: 'Flexible', balanced: 'Balanced', healthy: 'Healthy' } as const
  const defaultHealthFocus = session?.household.health_focus ?? 'balanced'
  const showHealthFocusSummary = healthFocus !== defaultHealthFocus || healthFocus === 'healthy'

  useEffect(() => {
    if (!skipUndo) return
    const timeout = window.setTimeout(() => setSkipUndo(null), 8000)
    return () => window.clearTimeout(timeout)
  }, [skipUndo])

  const patchSlotFromCard = (target: Slot, body: Schemas['SlotUpdateRequest']) => {
    setTrackingGeneration(false)
    setSkipUndo(null)
    patchSlot.mutate({ slot: target, body })
  }

  const rerollSlotFromCard = (target: Slot, mode: RerollMode) => {
    setTrackingGeneration(false)
    setSkipUndo(null)
    reroll.mutate({ slot: target, mode })
  }

  const skipDinner = (slot: Slot) => {
    if (!slot.meal_id) return
    setTrackingGeneration(false)
    setSkipUndo({
      slotId: slot.id,
      dayName: slotDateParts(slot).dayName,
      restoreBody: {
        slot_type: 'planned_meal',
        meal_id: slot.meal_id,
        custom_kid_notes: slot.custom_kid_notes,
        custom_pre_prep_notes: slot.custom_pre_prep_notes,
        reasoning_badge: slot.reasoning_badge,
        matched_deal_ids: slot.matched_deals.map((deal) => deal.id),
      },
    })
    patchSlot.mutate({ slot, body: { slot_type: 'skip' } })
  }

  const undoSkippedDinner = () => {
    if (!skipUndo || !plan) return
    const target = plan.slots.find((slot) => slot.id === skipUndo.slotId)
    if (!target) return
    setSkipUndo(null)
    setTrackingGeneration(false)
    patchSlot.mutate({
      slot: target,
      body: skipUndo.restoreBody,
    })
  }

  const updateDinnerCount = (count: number) => {
    const clamped = Math.max(1, Math.min(7, count))
    setDinnerCount(clamped)
    setDayTypes((current) => reconcileDayTypesForCount(current, clamped, defaultDayTypes(clamped)))
    setDaysCustomized(true)
  }

  const exceptionCount = DAY_PRIORITY.filter(
    (day) => dayTypes[day] === 'eat_out' || dayTypes[day] === 'leftovers',
  ).length
  const availableDinnerSlots = 7 - exceptionCount
  const dinnerCountConflict =
    exceptionCount > 0 && dinnerCount > availableDinnerSlots
      ? `You have ${exceptionCount} night${exceptionCount === 1 ? '' : 's'} set to Eat Out or Leftovers — change a day below to plan more dinners.`
      : null

  const existingPlannedDinnerCount = (plan?.slots ?? []).filter((slot) => slot.slot_type === 'planned_meal').length
  const sortedSlots = [...(plan?.slots ?? [])].sort((a, b) => a.slot_date.localeCompare(b.slot_date))
  const todayIso = dateInputInTimeZone(new Date(), session?.household.timezone ?? 'America/New_York')
  const tonightSlot = sortedSlots.find((slot) => slot.slot_date === todayIso) ?? null
  const scrollToTonight = () => {
    const element = document.getElementById('tonight-slot-card')
    if (element && typeof element.scrollIntoView === 'function') {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      element.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'start' })
    }
  }
  const skipSlots = sortedSlots.filter((slot) => slot.slot_type === 'skip')
  const allSkipped = sortedSlots.length > 0 && skipSlots.length === sortedSlots.length
  const mainSlots = allSkipped ? sortedSlots : sortedSlots.filter((slot) => slot.slot_type !== 'skip')

  // Slot edits, rerolls and week navigation all clear trackingGeneration, so only a fresh week reveals.
  const justGenerated = trackingGeneration && generate.isSuccess

  return (
    <section aria-label="This Week's Dinners">
      <header className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div>
          <h1 className="font-editorial">This Week</h1>
          {subtitle && <p className="muted mt-1 hidden text-sm sm:block">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-0.5 sm:gap-2">
          <button type="button" aria-label="Prev Week" className="btn btn-secondary min-h-10 min-w-10 px-2 py-1 text-sm" onClick={() => navigateWeeks(-1)} disabled={planQuery.isPending}>
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <span className="min-w-26 text-center text-sm font-medium tabular-meta sm:min-w-28">{formatWeekLabel(displayedWeekStart)}</span>
          <button type="button" aria-label="Next Week" className="btn btn-secondary min-h-10 min-w-10 px-2 py-1 text-sm" onClick={() => navigateWeeks(1)} disabled={planQuery.isPending}>
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {children && <div className="mt-4 space-y-4 empty:hidden">{children}</div>}

      <div className="mt-3 flex flex-wrap items-center gap-1.5 sm:mt-4 sm:gap-2">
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
            <button
              type="button"
              aria-label="Regenerate Week"
              className="btn btn-secondary min-h-10 px-2.5 py-1.5 text-sm"
              onClick={() => setRegenerateConfirmOpen(true)}
              disabled={busy || plannedDays.length === 0 || !dinnerDraftValid}
            >
              <span aria-hidden="true">Regenerate<span className="hidden sm:inline"> Week</span></span>
            </button>
        ) : null}
        <nav aria-label="Quick links" className="flex flex-wrap items-center gap-0.5 sm:ml-auto">
          <Link to="/deals" className={QUICK_LINK}>
            <Tag className="size-3.5" aria-hidden="true" />
            Weekly Deals
            {dealCount > 0 && (
              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-xs font-bold tabular-meta text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                {dealCount}
              </span>
            )}
          </Link>
          <Link to={planQuery.data ? `/shopping?week_start=${displayedWeekStart}` : '/shopping'} className={QUICK_LINK}>
            <ShoppingCart className="size-3.5" aria-hidden="true" />
            Shopping List
          </Link>
          <Link to="/insights" className={`${QUICK_LINK} max-sm:hidden`}>Taste Insights</Link>
        </nav>
      </div>

      {tonightSlot && !showGenerationProgress && (
        <div className="mt-3 sm:mt-4">
          <TonightBand slot={tonightSlot} onJump={scrollToTonight} />
        </div>
      )}

      {plan && regenerateConfirmOpen && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/35 dark:text-amber-100" aria-live="polite">
          <span className="font-medium">
            Replace this week's {existingPlannedDinnerCount} planned {existingPlannedDinnerCount === 1 ? 'dinner' : 'dinners'} with a fresh lineup?
          </span>
          <button
            type="button"
            className="btn btn-primary min-h-11 px-3"
            disabled={busy || plannedDays.length === 0 || !dinnerDraftValid}
            onClick={triggerGenerate}
          >
            Yes, regenerate
          </button>
          <button type="button" className="btn btn-secondary min-h-11 px-3" onClick={() => setRegenerateConfirmOpen(false)}>
            Cancel
          </button>
        </div>
      )}

      {canCustomize && (
        <div className="mt-3 rounded-2xl border border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900 sm:mt-4">
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left sm:gap-3 sm:px-4 sm:py-3"
            aria-label="Customize this week"
            aria-expanded={customizeOpen}
            onClick={() => {
              setCustomizeOpen((value) => !value)
              setDinnerDraftValid(true)
            }}
          >
            <span>
              <span className="text-sm font-semibold">Customize this week</span>
              <span className="muted ml-2 text-xs tabular-meta sm:hidden" aria-hidden="true">
                {plannedDays.length} dinners
              </span>
              <span className="muted ml-2 hidden text-xs tabular-meta sm:inline">
                {plannedDays.length} dinners · {Math.round(newMealRatio * 100)}% new{showHealthFocusSummary ? ` · ${healthFocusLabels[healthFocus]}` : ''} · Deals {useDeals ? 'on' : 'off'}
              </span>
            </span>
            <ChevronDown className={`size-4 transition-transform ${customizeOpen ? 'rotate-180 duration-[var(--sg-duration-base)]' : ''}`} aria-hidden="true" />
          </button>
          <SmoothDisclosure open={customizeOpen}>
            <div className="border-t border-stone-200 p-4 dark:border-stone-800">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <IntegerStepper
                  key={String(customizeOpen)}
                  id="planner-dinner-count"
                  label="Dinners this week"
                  min={1}
                  max={7}
                  compact
                  value={dinnerCount}
                  onChange={updateDinnerCount}
                  onDraftValidChange={handleDinnerDraftValidChange}
                  hint={dinnerCountConflict ?? undefined}
                />
                <NewMealRatioSlider compact value={newMealRatio} onChange={setNewMealRatio} />
                <div role="group" aria-label="Meal style">
                  <span className="label">Meal style</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(['flexible', 'balanced', 'healthy'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`min-h-9 rounded-full border px-3 text-xs font-semibold transition-colors ${
                          healthFocus === value
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'border-stone-300 text-stone-700 hover:border-stone-400 dark:border-stone-700 dark:text-stone-300 dark:hover:border-stone-500'
                        }`}
                        aria-pressed={healthFocus === value}
                        onClick={() => setHealthFocus(value)}
                      >
                        {healthFocusLabels[value]}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center xl:items-start xl:pt-7">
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
                <div className="md:col-span-2 xl:col-span-4">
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
              <DayScheduleStrip
                activeDay={activeDay}
                onSelect={setActiveDay}
                days={DAY_NAMES.map((_, day) => ({ default_slot_type: dayTypes[day]! }))}
                onTypeChange={(type) => {
                  setDaysCustomized(true)
                  setDayTypes((current) => ({ ...current, [activeDay]: type }))
                }}
              />
            </div>
          </SmoothDisclosure>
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

      {showGenerationProgress ? (
        <WeekGenerationProgress ref={generationProgressRef} planning={generate.isPending} meals={generate.isPending ? [] : generationMeals} />
      ) : planQuery.isPending ? (
        <p className="muted mt-5">Loading this week…</p>
      ) : plan ? (
        <>
          <div className="mt-3 empty:hidden sm:mt-4">
            <PrePrepStrip
              key={`${plan.id}:${plan.pre_prep_reminders?.length === 1}`}
              reminders={plan.pre_prep_reminders ?? []}
              todayIso={todayIso}
            />
          </div>
          <div className="mt-4 grid gap-3 sm:mt-5 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
            {mainSlots.map((slot, index) => (
              <DinnerSlotCard
                key={slot.id}
                plan={plan}
                slot={slot}
                meals={mealsQuery.data ?? []}
                disabled={busy}
                rerolling={reroll.isPending && reroll.variables?.slot.id === slot.id}
                isTonight={tonightSlot?.id === slot.id}
                revealClass={justGenerated ? GENERATED_REVEAL[index] : undefined}
                onPatch={patchSlotFromCard}
                onReroll={rerollSlotFromCard}
                onSkip={skipDinner}
                onFeedbackSaved={() => void invalidatePlan()}
              />
            ))}
          </div>
          {!allSkipped && skipSlots.length > 0 && (
            <div className="mt-5">
              <h2 className="text-sm font-semibold text-stone-700 dark:text-stone-300">Unplanned nights</h2>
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
                    isTonight={tonightSlot?.id === slot.id}
                    onPatch={patchSlotFromCard}
                    onReroll={rerollSlotFromCard}
                    onSkip={skipDinner}
                    onFeedbackSaved={() => void invalidatePlan()}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        allergiesConfirmed && (
          <div className="mt-5">
            <EmptyStateCard
              icon={CookingPot}
              title="No dinner plan for this week yet"
              description="Get a week of dinners and a matching shopping list in seconds."
              primaryAction={
                <button
                  type="button"
                  className="btn btn-primary min-h-11"
                  onClick={triggerGenerate}
                  disabled={busy || plannedDays.length === 0 || !dinnerDraftValid}
                >
                  Plan My Week
                </button>
              }
              secondaryAction={<Link to="/meals" className="btn btn-secondary min-h-11">Add Favorite Meals</Link>}
            />
          </div>
        )
      )}
      {skipUndo && (
        <div
          role="status"
          aria-live="polite"
          className="surface-floating fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200 p-3 text-sm shadow-xl md:left-auto md:right-6 md:bottom-6 md:w-96 dark:border-stone-700"
        >
          <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">Skipped {skipUndo.dayName} dinner.</p>
          <button
            type="button"
            className="btn btn-primary min-h-10 px-3 py-1.5 font-semibold"
            disabled={patchSlot.isPending}
            onClick={undoSkippedDinner}
          >
            Undo
          </button>
          <button
            type="button"
            aria-label="Dismiss undo message"
            className="btn min-h-10 px-2.5 py-1.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-white"
            onClick={() => setSkipUndo(null)}
          >
            ×
          </button>
        </div>
      )}
    </section>
  )
}
