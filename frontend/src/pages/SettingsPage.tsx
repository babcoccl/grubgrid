import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Plus, Star, Trash2, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage, type Schemas } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { DAY_NAMES, DayScheduleStrip, RadioPills } from '../components/DayScheduleStrip'
import { GlidingTabs } from '../components/GlidingTabs'
import { IntegerStepper } from '../components/IntegerStepper'
import { NewMealRatioSlider } from '../components/NewMealRatioSlider'
import { useUnsavedChanges } from '../components/UnsavedChangesContext'
import { StoreCapabilityBadge } from '../components/StoreCapabilityBadge'
import { StoreEmblem } from '../components/StoreEmblem'
import { ThemeToggle } from '../theme/ThemeToggle'

type Store = Schemas['StoreOut']
type StorePreset = Schemas['StorePresetOut']
type CompanionToken = Schemas['CompanionTokenOut']
type CreatedCompanionToken = Schemas['CompanionTokenCreatedResponse']
type HealthFocus = NonNullable<Schemas['HouseholdOut']['health_focus']>

const HEALTH_FOCUS_OPTIONS: { value: HealthFocus; label: string; helper: string }[] = [
  {
    value: 'flexible',
    label: 'Flexible / Comfort',
    helper: 'Hearty comfort classics and everyday favorites stay welcome.',
  },
  {
    value: 'balanced',
    label: 'Balanced Everyday',
    helper: 'Real whole-food entrees with vegetables and proteins; skips novelty snacks.',
  },
  {
    value: 'healthy',
    label: 'Healthy & Whole-Food',
    helper: 'Lean proteins, veggie-forward plates, whole grains, and fewer processed shortcuts.',
  },
]

const NUTRITION_GOAL_OPTIONS = [
  ['high_protein', 'High-Protein'],
  ['veggie_forward', 'Veggie-Forward'],
  ['whole_foods', 'Whole / Minimally Processed'],
  ['lower_carb', 'Lighter / Lower-Carb'],
  ['budget_friendly', 'Budget-Friendly'],
] as const

const FDA_TOP_9 = [
  'peanuts',
  'tree nuts',
  'milk',
  'eggs',
  'wheat',
  'soy',
  'fish',
  'shellfish',
  'sesame',
]

function chipClass(selected: boolean) {
  return `rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
    selected
      ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
      : 'border-stone-300 text-stone-700 hover:border-stone-400 dark:border-stone-700 dark:text-stone-300 dark:hover:border-stone-500'
  }`
}

type SettingsDirtyKey = 'defaults' | 'schedule' | 'allergies' | 'blogs' | 'products'
type DirtyChangeHandler = (key: SettingsDirtyKey, dirty: boolean) => void

const DIRTY_SECTION_ORDER: { key: SettingsDirtyKey; label: string; targetId: string; saveTargetId: string }[] = [
  { key: 'defaults', label: 'Defaults', targetId: 'household-settings', saveTargetId: 'household-settings' },
  { key: 'schedule', label: 'Schedule', targetId: 'kitchen-appliances-heading', saveTargetId: 'weekly-schedule-heading' },
  { key: 'allergies', label: 'Family & Allergies', targetId: 'people-settings', saveTargetId: 'allergy-settings' },
  { key: 'blogs', label: 'Taste & Profile', targetId: 'preferred-cuisines-heading', saveTargetId: 'favorite-blogs-settings' },
  { key: 'products', label: 'Stores & Products', targetId: 'store-settings', saveTargetId: 'saved-store-products-heading' },
]

const SETTINGS_SECTIONS = [
  { id: 'defaults', label: 'Defaults', targetId: 'household-settings', dirtyKey: 'defaults' as SettingsDirtyKey },
  { id: 'schedule', label: 'Schedule', targetId: 'kitchen-appliances-heading', dirtyKey: 'schedule' as SettingsDirtyKey },
  { id: 'family', label: 'Family & Allergies', targetId: 'people-settings', dirtyKey: 'allergies' as SettingsDirtyKey },
  { id: 'taste', label: 'Taste & Profile', targetId: 'preferred-cuisines-heading', dirtyKey: 'blogs' as SettingsDirtyKey },
  { id: 'stores', label: 'Stores & Products', targetId: 'store-settings', dirtyKey: 'products' as SettingsDirtyKey },
  { id: 'account', label: 'Account', targetId: 'account-appearance-heading', dirtyKey: null },
]

function sameStringArray(left: string[], right: string[]) {
  if (left.length !== right.length) return false
  const sortedLeft = [...left].sort()
  const sortedRight = [...right].sort()
  return sortedLeft.every((value, index) => value === sortedRight[index])
}

function UnsavedBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
      <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
      Unsaved
    </span>
  )
}

function SavedStatus({ saved }: { saved: boolean }) {
  return <span role="status" aria-live="polite" className="muted text-sm">{saved ? 'Saved' : ''}</span>
}

function AccountAppearanceCard() {
  const { session, logout } = useAuth()
  const [confirmingSignOut, setConfirmingSignOut] = useState(false)

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="account-appearance-heading">
      <h2 id="account-appearance-heading" className="font-semibold scroll-mt-36 md:scroll-mt-24">Account &amp; Appearance</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">Appearance</h3>
          <div className="mt-2">
            <ThemeToggle showLabels />
          </div>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Signed-in account</h3>
          {session?.user && (
            <p className="muted mt-1 text-sm">
              {session.user.display_name} · {session.user.email}
            </p>
          )}
          {confirmingSignOut ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Sign out of SupperGrid?</span>
              <button
                type="button"
                className="btn btn-primary min-h-11 px-3"
                onClick={() => void logout()}
              >
                Confirm sign out
              </button>
              <button
                type="button"
                className="btn btn-secondary min-h-10 px-3"
                onClick={() => setConfirmingSignOut(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-secondary mt-3 min-h-10 px-3"
              onClick={() => setConfirmingSignOut(true)}
            >
              Sign out
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

function HouseholdCard({ onDirtyChange }: { onDirtyChange?: DirtyChangeHandler }) {
  const { session, refreshSession } = useAuth()
  const household = session?.household
  const [form, setForm] = useState({
    name: household?.name ?? '',
    zip_code: household?.zip_code ?? '',
    timezone: household?.timezone ?? 'America/New_York',
    default_dinners_per_week: household?.default_dinners_per_week ?? 5,
    default_new_meal_ratio: household?.default_new_meal_ratio ?? 0.35,
    enable_kid_forks: household?.enable_kid_forks ?? true,
    health_focus: household?.health_focus ?? 'balanced',
    nutrition_goals: household?.nutrition_goals ?? [],
    complete_meals_with_sides: household?.complete_meals_with_sides ?? true,
    show_breakfast_lunch_on_week: household?.show_breakfast_lunch_on_week ?? true,
  })
  const [baseline, setBaseline] = useState(form)
  const [saved, setSaved] = useState(false)
  const [zipError, setZipError] = useState<string | null>(null)
  const [dinnerDraftValid, setDinnerDraftValid] = useState(true)
  const handleDinnerDraftValidChange = useCallback((valid: boolean) => setDinnerDraftValid(valid), [])
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline)

  useEffect(() => {
    onDirtyChange?.('defaults', dirty)
  }, [dirty, onDirtyChange])

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await api.PATCH('/api/v1/households/current', {
        body: {
          name: form.name,
          zip_code: form.zip_code.trim() || null,
          timezone: form.timezone,
          default_dinners_per_week: form.default_dinners_per_week,
          default_new_meal_ratio: form.default_new_meal_ratio,
          enable_kid_forks: form.enable_kid_forks,
          health_focus: form.health_focus,
          nutrition_goals: form.nutrition_goals,
          complete_meals_with_sides: form.complete_meals_with_sides,
          show_breakfast_lunch_on_week: form.show_breakfast_lunch_on_week,
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setBaseline(form)
      setSaved(true)
      await refreshSession()
    },
  })

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="household-settings">
      <h2 id="household-settings" className="font-semibold scroll-mt-36 md:scroll-mt-24">
        Household & Planning Defaults
      </h2>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          setSaved(false)
          const zip = form.zip_code.trim()
          if (zip && !/^\d{5}$/.test(zip)) {
            setZipError('Enter a 5-digit US ZIP code (or leave blank).')
            return
          }
          if (!dinnerDraftValid) return
          setZipError(null)
          save.mutate()
        }}
      >
        <label className="text-sm font-medium">
          Household name
          <input
            className="input mt-1"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="text-sm font-medium">
          ZIP code
          <input
            className="input mt-1"
            inputMode="numeric"
            autoComplete="postal-code"
            aria-invalid={Boolean(zipError)}
            aria-describedby={zipError ? 'settings-zip-error' : undefined}
            value={form.zip_code}
            onChange={(e) => {
              setForm({ ...form, zip_code: e.target.value })
              setZipError(null)
            }}
          />
          {zipError && (
            <p id="settings-zip-error" role="alert" className="mt-1 text-sm text-red-700 dark:text-red-300">
              {zipError}
            </p>
          )}
        </label>
        <label className="text-sm font-medium">
          Timezone
          <input
            className="input mt-1"
            value={form.timezone}
            onChange={(e) => setForm({ ...form, timezone: e.target.value })}
          />
        </label>
        <div className="text-sm font-medium">
          <IntegerStepper
            id="settings-dinners-per-week"
            label="Dinners per week (1–7)"
            min={1}
            max={7}
            value={form.default_dinners_per_week}
            onChange={(value) => setForm({ ...form, default_dinners_per_week: value })}
            onDraftValidChange={handleDinnerDraftValidChange}
          />
        </div>
        <div className="sm:col-span-2">
          <NewMealRatioSlider
            value={form.default_new_meal_ratio}
            onChange={(value) => setForm({ ...form, default_new_meal_ratio: value })}
          />
        </div>
        <div className="sm:col-span-2" role="group" aria-label="Health & meal style">
          <span className="text-sm font-medium">Health &amp; meal style</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {HEALTH_FOCUS_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={chipClass(form.health_focus === option.value)}
                aria-pressed={form.health_focus === option.value}
                onClick={() => setForm({ ...form, health_focus: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="muted mt-1 text-xs">
            {HEALTH_FOCUS_OPTIONS.find((option) => option.value === form.health_focus)?.helper}
          </p>
        </div>
        <div className="sm:col-span-2" role="group" aria-label="Nutrition focus">
          <span className="text-sm font-medium">Nutrition focus <span className="muted font-normal">(optional)</span></span>
          <div className="mt-2 flex flex-wrap gap-2">
            {NUTRITION_GOAL_OPTIONS.map(([value, label]) => {
              const selected = form.nutrition_goals.includes(value)
              return (
                <button
                  key={value}
                  type="button"
                  className={chipClass(selected)}
                  aria-pressed={selected}
                  onClick={() =>
                    setForm({
                      ...form,
                      nutrition_goals: selected
                        ? form.nutrition_goals.filter((goal) => goal !== value)
                        : [...form.nutrition_goals, value],
                    })
                  }
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>
        <div className="sm:col-span-2">
          <label className="flex items-start gap-2.5 text-sm font-medium">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-emerald-600"
              checked={form.complete_meals_with_sides}
              onChange={(e) => setForm({ ...form, complete_meals_with_sides: e.target.checked })}
            />
            <span>
              Include veggie &amp; starch sides with standalone entrees
              <span className="muted mt-0.5 block text-xs font-normal">
                Automatically adds 1–2 quick complementary sides (and their shopping list ingredients) whenever a dinner recipe is just a main dish.
              </span>
            </span>
          </label>
        </div>
        <div className="sm:col-span-2">
          <label className="flex items-start gap-2.5 text-sm font-medium">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-emerald-600"
              checked={form.enable_kid_forks}
              onChange={(e) => setForm({ ...form, enable_kid_forks: e.target.checked })}
            />
            <span>
              Enable Kid Fork notes
              <span className="muted mt-0.5 block text-xs font-normal">
                Show parallel kid-friendly meal variations on recipes and weekly plans. Turn off if your household doesn't use kid forks.
              </span>
            </span>
          </label>
        </div>
        <div className="sm:col-span-2">
          <label className="flex items-start gap-2.5 text-sm font-medium">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-emerald-600"
              checked={form.show_breakfast_lunch_on_week}
              onChange={(e) => setForm({ ...form, show_breakfast_lunch_on_week: e.target.checked })}
            />
            <span>
              Show Breakfast & School Lunch on This Week
              <span className="muted mt-0.5 block text-xs font-normal">
                Display the quiet breakfast and kids' school-lunch footer at the bottom of each day's dinner card. Turn off for dinner-only planning.
              </span>
            </span>
          </label>
        </div>
        {save.error && (
          <p role="alert" className="error-banner sm:col-span-2">
            {save.error.message}
          </p>
        )}
        <div className="flex items-center gap-3 sm:col-span-2">
          <button type="submit" data-settings-save className="btn btn-primary min-h-11" disabled={save.isPending || !dinnerDraftValid}>
            Save defaults
          </button>
          {dirty && <UnsavedBadge />}
          <SavedStatus saved={saved && !save.isPending && !dirty} />
        </div>
      </form>
    </section>
  )
}

type AppliancePreset = Schemas['AppliancePresetOut']
type DayScheduleOut = Schemas['DayScheduleOut']
type DayScheduleUpsert = Schemas['DayScheduleUpsert']
const DEFAULT_APPLIANCES = ['oven', 'stovetop', 'sheet_pan', 'microwave']
const ACTIVE_MINUTES = [20, 30, 45, 60, 90]

function defaultScheduleDay(day: number): DayScheduleUpsert {
  return {
    day_of_week: day,
    default_slot_type: day >= 1 && day <= 5 ? 'planned_meal' : 'skip',
    max_active_minutes: null,
    preferred_appliances: [],
    allow_pre_prep: true,
    schedule_label: null,
  }
}

function applianceDisplayLabel(slug: string, catalog: AppliancePreset[]) {
  return catalog.find((item) => item.slug === slug)?.label ?? slug.replaceAll('_', ' ')
}

function scheduleUpsertFromOut(row: DayScheduleOut): DayScheduleUpsert {
  return {
    day_of_week: row.day_of_week,
    default_slot_type: row.default_slot_type,
    max_active_minutes: row.max_active_minutes,
    preferred_appliances: row.preferred_appliances,
    allow_pre_prep: row.allow_pre_prep,
    schedule_label: row.schedule_label,
  }
}

function KitchenAppliancesCard() {
  const { session, refreshSession } = useAuth()
  const [selected, setSelected] = useState<string[]>(
    session?.household.appliances ?? DEFAULT_APPLIANCES,
  )
  const saving = useRef(false)
  const catalogQuery = useQuery({
    queryKey: ['appliance-catalog'],
    queryFn: async () => (await api.GET('/api/v1/households/appliances/catalog')).data ?? [],
    retry: false,
  })

  const save = useMutation({
    mutationFn: async (appliances: string[]) => {
      const { error } = await api.PATCH('/api/v1/households/current', {
        body: { appliances },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: refreshSession,
  })

  const toggle = (slug: string) => {
    if (saving.current) return
    saving.current = true
    const next = selected.includes(slug)
      ? selected.filter((item) => item !== slug)
      : [...selected, slug]
    setSelected(next)
    save.mutate(next, {
      onSettled: () => {
        saving.current = false
      },
    })
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="kitchen-appliances-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="kitchen-appliances-heading" className="font-semibold scroll-mt-36 md:scroll-mt-24">
            Kitchen Appliances
          </h2>
          <p className="muted mt-1 text-sm">
            Choose the equipment your kitchen actually has so weeknight ideas fit your reality.
          </p>
        </div>
        {save.isPending && <span className="muted text-xs">Saving…</span>}
        {save.isSuccess && !save.isPending && <span role="status" aria-live="polite" className="muted text-xs">Saved</span>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {(catalogQuery.data ?? []).map((appliance) => (
          <button
            key={appliance.slug}
            type="button"
            aria-pressed={selected.includes(appliance.slug)}
            className={chipClass(selected.includes(appliance.slug))}
            disabled={save.isPending}
            onClick={() => toggle(appliance.slug)}
          >
            {appliance.label}
          </button>
        ))}
      </div>
      {catalogQuery.isError && (
        <p role="alert" className="error-banner mt-3">
          Unable to load the appliance catalog.
        </p>
      )}
      {save.error && (
        <p role="alert" className="error-banner mt-3">
          {save.error.message}
        </p>
      )}
    </section>
  )
}

function WeeklyScheduleCard({ onDirtyChange }: { onDirtyChange?: DirtyChangeHandler }) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [edits, setEdits] = useState<Record<number, Partial<DayScheduleUpsert>>>({})
  const [activeDay, setActiveDay] = useState(1)
  const [dayErrors, setDayErrors] = useState<Record<number, string>>({})
  const [saved, setSaved] = useState(false)
  const scheduleQuery = useQuery({
    queryKey: ['weekly-schedule'],
    queryFn: async () => (await api.GET('/api/v1/households/schedule')).data ?? [],
    retry: false,
  })
  const catalogQuery = useQuery({
    queryKey: ['appliance-catalog'],
    queryFn: async () => (await api.GET('/api/v1/households/appliances/catalog')).data ?? [],
    retry: false,
  })

  const owned = session?.household.appliances ?? DEFAULT_APPLIANCES
  const storedByDay = new Map((scheduleQuery.data ?? []).map((row) => [row.day_of_week, row]))
  const dirty = Array.from({ length: 7 }, (_, day) => day).some((day) => {
    const stored = storedByDay.get(day)
    const baseline = {
      ...defaultScheduleDay(day),
      ...(stored ? scheduleUpsertFromOut(stored) : {}),
      day_of_week: day,
    }
    const draft = { ...baseline, ...edits[day], day_of_week: day }
    return JSON.stringify(draft) !== JSON.stringify(baseline)
  })

  useEffect(() => {
    onDirtyChange?.('schedule', dirty)
  }, [dirty, onDirtyChange])
  const draftForDay = (day: number): DayScheduleUpsert => {
    const stored = storedByDay.get(day)
    return {
      ...defaultScheduleDay(day),
      ...(stored ? scheduleUpsertFromOut(stored) : {}),
      ...edits[day],
      day_of_week: day,
    }
  }

  const days = DAY_NAMES.map((_, day) => draftForDay(day))
  const save = useMutation({
    mutationFn: async () => {
      setDayErrors({})
      const { error } = await api.PUT('/api/v1/households/schedule', { body: { days } })
      if (error) {
        // FastAPI indexes days in request order (Sunday first), not strip order.
        const errors: Record<number, string> = {}
        if (Array.isArray(error.detail)) {
          for (const { loc, msg } of error.detail) {
            const day = loc?.[2]
            if (loc?.[1] === 'days' && typeof day === 'number' && days[day]) errors[day] = msg
          }
        }
        setDayErrors(errors)
        throw new Error(errorMessage(error))
      }
    },
    onSuccess: async () => {
      setEdits({})
      setSaved(true)
      await queryClient.invalidateQueries({ queryKey: ['weekly-schedule'] })
    },
  })

  const updateDay = (patch: Partial<DayScheduleUpsert>) => {
    setSaved(false)
    if (save.isError) save.reset()
    if (dayErrors[activeDay]) {
      const remaining = { ...dayErrors }
      delete remaining[activeDay]
      setDayErrors(remaining)
    }
    setEdits((current) => ({
      ...current,
      [activeDay]: { ...current[activeDay], ...patch },
    }))
  }

  const catalog = catalogQuery.data ?? []
  const row = days[activeDay]!
  const name = DAY_NAMES[activeDay]
  const preferred = row.preferred_appliances?.[0] ?? ''
  const minutes = row.max_active_minutes
  const times = minutes && !ACTIVE_MINUTES.includes(minutes) ? [...ACTIVE_MINUTES, minutes] : ACTIVE_MINUTES

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="weekly-schedule-heading">
      <h2 id="weekly-schedule-heading" className="font-semibold">
        Weekly Cooking Schedule
      </h2>
      <p className="muted mt-1 text-sm">
        Set each night&apos;s rhythm, realistic active cooking time, and preferred equipment.
      </p>
      {scheduleQuery.isError && <p role="alert" className="error-banner mt-3">Unable to load the weekly schedule.</p>}
      {save.error && !Object.keys(dayErrors).length && (
        <p role="alert" className="error-banner mt-3">{save.error.message}</p>
      )}
      {Object.entries(dayErrors).map(([index, message]) => (
        <div key={index} role="alert" className="error-banner mt-3">
          <button type="button" className="min-h-11 font-semibold underline" onClick={() => setActiveDay(Number(index))}>
            Edit {DAY_NAMES[Number(index)]}
          </button>{' '}
          {message}
        </div>
      ))}
      <fieldset disabled={save.isPending} className="min-w-0 space-y-3">
        <DayScheduleStrip
          days={days}
          activeDay={activeDay}
          onSelect={setActiveDay}
          onTypeChange={(type) => updateDay({ default_slot_type: type })}
        />
        <div>
          <span className="label">Max active time</span>
          <RadioPills
            label={`${name} max active time`}
            value={String(minutes ?? '')}
            options={[{ label: 'Any', value: '' }, ...times.map((time) => ({ label: `${time}m`, value: String(time) }))]}
            onChange={(value) => updateDay({ max_active_minutes: value ? Number(value) : null })}
          />
        </div>
        <div>
          <span className="label">Preferred appliance</span>
          <RadioPills
            label={`${name} preferred appliance`}
            value={owned.includes(preferred) ? preferred : ''}
            options={[
              { label: 'No preference', value: '' },
              ...owned.map((slug) => ({ label: applianceDisplayLabel(slug, catalog), value: slug })),
            ]}
            onChange={(value) => updateDay({ preferred_appliances: value ? [value] : [] })}
          />
        </div>
        <label className="block">
          <span className="label">Day label</span>
          <input
            className="input min-h-11"
            aria-label={`${name} schedule label`}
            placeholder='Label (e.g. "Soccer night")'
            value={row.schedule_label ?? ''}
            onChange={(event) => updateDay({ schedule_label: event.target.value || null })}
          />
        </label>
      </fieldset>
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          data-settings-save
          className="btn btn-primary min-h-11"
          disabled={save.isPending || scheduleQuery.data === undefined || scheduleQuery.isError}
          onClick={() => save.mutate()}
        >
          Save Schedule
        </button>
        {dirty && <UnsavedBadge />}
        <SavedStatus saved={saved && !save.isPending && !dirty} />
      </div>
    </section>
  )
}

function PeopleCard() {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [role, setRole] = useState<'adult' | 'kid'>('kid')
  const [allergies, setAllergies] = useState<string[]>([])
  const [customAllergy, setCustomAllergy] = useState('')
  const [likes, setLikes] = useState('')
  const [dislikes, setDislikes] = useState('')
  const [notes, setNotes] = useState('')
  const [block, setBlock] = useState(false)
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null)
  const people = useQuery({
    queryKey: ['household-people'],
    queryFn: async () => (await api.GET('/api/v1/households/people')).data ?? [],
  })
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name,
        role,
        allergies,
        likes: likes.split(',').map((item) => item.trim()).filter(Boolean),
        dislikes: dislikes.split(',').map((item) => item.trim()).filter(Boolean),
        notes: notes || null,
        block_household_plan: block,
        clear_linked_user: false,
        sort_order: 0,
      }
      const result = editing
        ? await api.PATCH('/api/v1/households/people/{person_id}', {
            params: { path: { person_id: editing } }, body,
          })
        : await api.POST('/api/v1/households/people', { body })
      if (result.error) throw new Error(errorMessage(result.error))
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['household-people'] })
      reset()
    },
  })
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await api.DELETE('/api/v1/households/people/{person_id}', {
        params: { path: { person_id: id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: () => {
      setConfirmingDeleteId(null)
      void queryClient.invalidateQueries({ queryKey: ['household-people'] })
    },
  })
  const reset = () => {
    setEditing(null); setName(''); setRole('kid'); setAllergies([]); setCustomAllergy(''); setLikes('');
    setDislikes(''); setNotes(''); setBlock(false); setConfirmingDeleteId(null)
  }
  const edit = (person: Schemas['HouseholdPersonOut']) => {
    setConfirmingDeleteId(null)
    setEditing(person.id); setName(person.name); setRole(person.role as 'adult' | 'kid')
    setAllergies(person.allergies); setCustomAllergy(''); setLikes(person.likes.join(', ')); setDislikes(person.dislikes.join(', '))
    setNotes(person.notes ?? ''); setBlock(person.block_household_plan)
  }
  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="people-settings">
      <h2 id="people-settings" className="font-semibold scroll-mt-36 md:scroll-mt-24">Family & Household Profiles</h2>
      <p className="muted mt-1 text-xs">Add adults and kids without requiring login accounts.</p>
      <div className="mt-2 divide-y divide-stone-200/70 dark:divide-stone-800/80">
        {(people.data ?? []).map((person) => (
          <div key={person.id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="min-w-0 [overflow-wrap:anywhere]">{person.name}</strong>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs dark:bg-stone-800">{person.role === 'adult' ? 'Adult' : 'Kid'}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {person.allergies.map((item) => <span key={item} className="rounded-full bg-red-100 px-2 py-0.5 text-red-800 dark:bg-red-950 dark:text-red-300">{item}</span>)}
              {person.likes.map((item) => <span key={`like-${item}`} className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Likes {item}</span>)}
              {person.dislikes.map((item) => <span key={`dislike-${item}`} className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Avoids {item}</span>)}
            </div>
            <p className="mt-2 text-xs font-semibold">{person.block_household_plan ? 'Blocks meals' : 'Flags meals'}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-secondary min-h-10 px-3" onClick={() => edit(person)}>Edit</button>
              {confirmingDeleteId === person.id ? (
                <>
                  <span className="text-sm font-medium">Remove {person.name}?</span>
                  <button
                    type="button"
                    className="btn min-h-10 bg-red-700 px-3 text-white hover:bg-red-800"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(person.id)}
                  >
                    Confirm
                  </button>
                  <button type="button" className="btn btn-secondary min-h-10 px-3" onClick={() => setConfirmingDeleteId(null)}>Cancel</button>
                </>
              ) : (
                <button type="button" className="btn btn-secondary min-h-10 px-3" onClick={() => setConfirmingDeleteId(person.id)}>Delete</button>
              )}
            </div>
          </div>
        ))}
      </div>
      <form className="mt-4 space-y-3" onSubmit={(event) => { event.preventDefault(); save.mutate() }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Name<input className="input mt-1" required value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="text-sm">Role<select className="input mt-1" value={role} onChange={(event) => setRole(event.target.value as 'adult' | 'kid')}><option value="kid">Kid</option><option value="adult">Adult</option></select></label>
        </div>
        <div className="flex flex-wrap gap-2">{FDA_TOP_9.map((item) => <button key={item} type="button" aria-label={`Person allergy ${item}`} aria-pressed={allergies.includes(item)} className={chipClass(allergies.includes(item))} onClick={() => setAllergies((current) => current.includes(item) ? current.filter((value) => value !== item) : [...current, item])}>{item}</button>)}
          {allergies.filter((item) => !FDA_TOP_9.includes(item)).map((item) => <button key={item} type="button" aria-pressed={true} className={chipClass(true)} onClick={() => setAllergies((current) => current.filter((value) => value !== item))}>{item} <X className="inline size-3" aria-hidden="true" /></button>)}
        </div>
        <div className="flex gap-2"><input className="input" placeholder="Custom allergy (e.g. mustard)" aria-label="Custom person allergy" value={customAllergy} onChange={(event) => setCustomAllergy(event.target.value)} /><button type="button" className="btn btn-secondary shrink-0" onClick={() => { const value = customAllergy.trim().toLowerCase(); if (value && !allergies.includes(value)) setAllergies((current) => [...current, value]); setCustomAllergy('') }}>Add</button></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={block} onChange={(event) => setBlock(event.target.checked)} /><span><strong>Hard-block meals from weekly plans</strong><span className="muted block text-xs">Off (default): meals still appear with a bold alert naming this person so you can fork or substitute.</span></span></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Likes<input className="input mt-1" placeholder="comma-separated" value={likes} onChange={(event) => setLikes(event.target.value)} /></label><label className="text-sm">Dislikes<input className="input mt-1" placeholder="comma-separated" value={dislikes} onChange={(event) => setDislikes(event.target.value)} /></label></div>
        <label className="text-sm">Notes<textarea className="input mt-1" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
        <div className="flex gap-2"><button type="submit" className="btn btn-primary min-h-11" disabled={save.isPending}>{editing ? 'Save Person' : 'Add Person'}</button>{editing && <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>}</div>
        {(save.error || remove.error) && <p role="alert" className="error-banner">{(save.error ?? remove.error)?.message}</p>}
      </form>
    </section>
  )
}

function AllergiesCard({ onDirtyChange }: { onDirtyChange?: DirtyChangeHandler }) {
  const { session, refreshSession } = useAuth()
  const household = session?.household
  const [allergies, setAllergies] = useState<string[]>(household?.allergies ?? [])
  const [dislikes, setDislikes] = useState<string[]>(household?.dislikes ?? [])
  const [notes, setNotes] = useState(household?.dietary_notes ?? '')
  const [customAllergen, setCustomAllergen] = useState('')
  const [dislikeInput, setDislikeInput] = useState('')
  const [baseline, setBaseline] = useState({
    allergies: household?.allergies ?? [],
    dislikes: household?.dislikes ?? [],
    notes: household?.dietary_notes ?? '',
  })
  const [saved, setSaved] = useState(false)
  const dirty =
    !sameStringArray(allergies, baseline.allergies) ||
    !sameStringArray(dislikes, baseline.dislikes) ||
    notes !== baseline.notes ||
    customAllergen.trim() !== '' ||
    dislikeInput.trim() !== ''

  useEffect(() => {
    onDirtyChange?.('allergies', dirty)
  }, [dirty, onDirtyChange])

  const confirmed = household?.allergies_confirmed_at != null

  const save = useMutation({
    mutationFn: async (none: boolean) => {
      const { error } = await api.PATCH('/api/v1/households/current', {
        body: {
          allergies: none ? [] : allergies,
          dislikes,
          dietary_notes: notes || null,
          confirm_allergies: true,
        },
      })
      if (error) throw new Error(errorMessage(error))
      if (none) setAllergies([])
    },
    onSuccess: async (_data, none) => {
      setBaseline({ allergies: none ? [] : allergies, dislikes, notes })
      setSaved(true)
      await refreshSession()
    },
  })

  const toggleAllergen = (allergen: string) =>
    setAllergies((prev) =>
      prev.includes(allergen) ? prev.filter((a) => a !== allergen) : [...prev, allergen],
    )

  const addCustomAllergen = (event: FormEvent) => {
    event.preventDefault()
    const value = customAllergen.trim().toLowerCase()
    if (value && !allergies.includes(value)) setAllergies((prev) => [...prev, value])
    setCustomAllergen('')
  }

  const addDislike = (event: FormEvent) => {
    event.preventDefault()
    const value = dislikeInput.trim().toLowerCase()
    if (value && !dislikes.includes(value)) setDislikes((prev) => [...prev, value])
    setDislikeInput('')
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="allergy-settings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="allergy-settings" className="font-semibold">
          Allergies & Food Preferences
        </h2>
        {confirmed ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            <Check className="size-3" aria-hidden="true" />
            {allergies.length ? 'Allergies confirmed' : 'Confirmed: No allergies'}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            <TriangleAlert className="size-3" aria-hidden="true" />
            Not yet confirmed
          </span>
        )}
      </div>

      {confirmed && allergies.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {allergies.map((a) => (
            <span
              key={a}
              className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-300"
            >
              {a}
            </span>
          ))}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {FDA_TOP_9.map((allergen) => (
          <button
            key={allergen}
            type="button"
            aria-pressed={allergies.includes(allergen)}
            className={chipClass(allergies.includes(allergen))}
            onClick={() => toggleAllergen(allergen)}
          >
            {allergen}
          </button>
        ))}
        {allergies
          .filter((a) => !FDA_TOP_9.includes(a))
          .map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={true}
              className={chipClass(true)}
              onClick={() => toggleAllergen(a)}
            >
              {a} <X className="inline size-3" aria-hidden="true" />
            </button>
          ))}
      </div>
      <form onSubmit={addCustomAllergen} className="mt-3 flex gap-2">
        <input
          className="input"
          placeholder="Add custom allergen…"
          aria-label="Custom allergen"
          value={customAllergen}
          onChange={(e) => setCustomAllergen(e.target.value)}
        />
        <button type="submit" className="btn btn-secondary shrink-0">
          <Plus className="size-4" aria-hidden="true" />
          Add
        </button>
      </form>
      <p className="muted mt-3 text-xs">
        SupperGrid automatically checks meals for FDA Top 9 and hidden allergen sources (like soy sauce → wheat/soy), plus flags packaged items to verify. Always verify packaged food labels for hidden allergens and cross-contamination.
      </p>

      <div className="mt-5">
        <span className="text-sm font-medium">Dislikes</span>
        <div className="mt-2 flex flex-wrap gap-2">
          {dislikes.map((item) => (
            <span
              key={item}
              className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-3 py-1 text-sm dark:bg-stone-800"
            >
              {item}
              <button
                type="button"
                aria-label={`Remove ${item}`}
                onClick={() => setDislikes((prev) => prev.filter((d) => d !== item))}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
        <form onSubmit={addDislike} className="mt-2 flex gap-2">
          <input
            className="input"
            placeholder='e.g. "onions"'
            aria-label="Add a dislike"
            value={dislikeInput}
            onChange={(e) => setDislikeInput(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary shrink-0">
            <Plus className="size-4" aria-hidden="true" />
            Add
          </button>
        </form>
      </div>

      <label className="mt-4 block text-sm font-medium">
        Dietary notes
        <textarea
          className="input mt-1"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>

      {save.error && (
        <p role="alert" className="error-banner mt-3">
          {save.error.message}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-settings-save
          className="btn btn-primary min-h-11"
          disabled={save.isPending}
          onClick={() => {
            setSaved(false)
            save.mutate(false)
          }}
        >
          Save & Confirm Allergies
        </button>
        <button
          type="button"
          className="btn btn-secondary min-h-11"
          disabled={save.isPending}
          onClick={() => {
            setSaved(false)
            save.mutate(true)
          }}
        >
          No known allergies
        </button>
        {dirty && <UnsavedBadge />}
        <SavedStatus saved={saved && !save.isPending && !dirty} />
      </div>
    </section>
  )
}


function PreferredCuisinesCard() {
  const { session, refreshSession } = useAuth()
  const [selected, setSelected] = useState<string[]>(session?.household.preferred_cuisines ?? [])
  const saving = useRef(false)
  const catalogQuery = useQuery({
    queryKey: ['cuisine-catalog'],
    queryFn: async () => (await api.GET('/api/v1/households/cuisines')).data ?? [],
    retry: false,
  })

  const save = useMutation({
    mutationFn: async (preferred_cuisines: string[]) => {
      const { error } = await api.PATCH('/api/v1/households/current', {
        body: { preferred_cuisines },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: refreshSession,
  })

  const toggle = (slug: string) => {
    if (saving.current) return
    saving.current = true
    const next = selected.includes(slug)
      ? selected.filter((item) => item !== slug)
      : [...selected, slug]
    setSelected(next)
    save.mutate(next, {
      onSettled: () => {
        saving.current = false
      },
    })
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="preferred-cuisines-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="preferred-cuisines-heading" className="font-semibold scroll-mt-36 md:scroll-mt-24">
            Preferred Cuisines
          </h2>
          <p className="muted mt-1 text-sm">
            Pick the flavors your household loves so recipe discovery can lean into them.
          </p>
        </div>
        {save.isPending && <span className="muted text-xs">Saving…</span>}
        {save.isSuccess && !save.isPending && <span role="status" aria-live="polite" className="muted text-xs">Saved</span>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {(catalogQuery.data ?? []).map((cuisine) => (
          <button
            key={cuisine.slug}
            type="button"
            aria-pressed={selected.includes(cuisine.slug)}
            className={chipClass(selected.includes(cuisine.slug))}
            disabled={save.isPending}
            onClick={() => toggle(cuisine.slug)}
          >
            {cuisine.label}
          </button>
        ))}
      </div>
      {catalogQuery.isError && (
        <p role="alert" className="error-banner mt-3">
          Unable to load the cuisine catalog.
        </p>
      )}
      {save.error && (
        <p role="alert" className="error-banner mt-3">
          {save.error.message}
        </p>
      )}
    </section>
  )
}

function HouseholdProfileCard() {
  const queryClient = useQueryClient()
  const profileQuery = useQuery({
    queryKey: ['household-profile'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/profile')
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    retry: false,
  })
  const rebuild = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/households/profile/generate')
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['household-profile'] })
    },
  })

  const profile = profileQuery.data
  const brief = profile?.llm_brief

  return (
    <section className="card min-w-0 scroll-mt-36 md:scroll-mt-24" aria-labelledby="household-profile-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="household-profile-heading" className="font-semibold">
            Household Profile
          </h2>
          <p className="muted mt-1 text-sm">
            The inspectable planning contract built from your household settings and canonical data.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary shrink-0"
          disabled={rebuild.isPending}
          onClick={() => rebuild.mutate()}
        >
          {rebuild.isPending ? 'Refreshing…' : 'Refresh profile'}
        </button>
      </div>

      {profileQuery.isPending && <p className="muted mt-4 text-sm">Loading profile…</p>}
      {profileQuery.isError && (
        <p role="alert" className="error-banner mt-4">
          Unable to load the household profile.
        </p>
      )}
      {rebuild.error && (
        <p role="alert" className="error-banner mt-4">
          {rebuild.error.message}
        </p>
      )}
      {profile && brief && (
        <div className="mt-4 min-w-0 space-y-4">
          <div>
            <h3 className="text-sm font-semibold">Cooking persona</h3>
            <p className="mt-1 text-sm text-stone-700 dark:text-stone-300">{brief.cooking_persona}</p>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Weeknight strategy</h3>
            <p className="mt-1 text-sm text-stone-700 dark:text-stone-300">{brief.weeknight_strategy}</p>
          </div>
          {(brief.flavor_directions ?? []).length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">Flavor directions</h3>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(brief.flavor_directions ?? []).map((flavor) => (
                  <span key={flavor} className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                    {flavor.replaceAll('_', ' ')}
                  </span>
                ))}
              </div>
            </div>
          )}
          {brief.kid_friendly_strategy && (
            <div>
              <h3 className="text-sm font-semibold">Kid-friendly strategy</h3>
              <p className="mt-1 text-sm text-stone-700 dark:text-stone-300">{brief.kid_friendly_strategy}</p>
            </div>
          )}
          {(brief.search_query_themes ?? []).length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">Recipe discovery themes</h3>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(brief.search_query_themes ?? []).map((theme) => (
                  <span key={theme} className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    {theme}
                  </span>
                ))}
              </div>
            </div>
          )}
          <p className="muted text-xs">
            Last updated: {profile.updated_at ? new Date(profile.updated_at).toLocaleString() : 'Not generated yet'}
            {profile.brief_source === 'fallback' ? ' · deterministic fallback brief' : ''}
          </p>
          <details className="max-w-full border-t border-stone-200/70 pt-3 dark:border-stone-800/80">
            <summary className="cursor-pointer text-sm font-semibold">View profile details (advanced)</summary>
            <pre className="mt-3 max-w-full overflow-x-auto rounded-lg bg-stone-950 p-3 text-xs text-stone-100">
              {JSON.stringify(profile, null, 2)}
            </pre>
          </details>
        </div>
      )}
    </section>
  )
}

function FavoriteBlogsCard({ onDirtyChange }: { onDirtyChange?: DirtyChangeHandler }) {
  const { session, refreshSession } = useAuth()
  const [sites, setSites] = useState<string[]>(session?.household.preferred_recipe_sites ?? [])
  const [input, setInput] = useState('')
  const [baseline, setBaseline] = useState(session?.household.preferred_recipe_sites ?? [])
  const [saved, setSaved] = useState(false)
  const dirty = input.trim() !== '' || !sameStringArray(sites, baseline)

  useEffect(() => {
    onDirtyChange?.('blogs', dirty)
  }, [dirty, onDirtyChange])

  const save = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.PATCH('/api/v1/households/current', {
        body: { preferred_recipe_sites: sites },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async (data) => {
      setSites(data.preferred_recipe_sites ?? [])
      setBaseline(data.preferred_recipe_sites ?? [])
      setSaved(true)
      await refreshSession()
    },
  })

  const addSite = (event: FormEvent) => {
    event.preventDefault()
    const value = input.trim().toLowerCase()
    if (value && !sites.includes(value)) setSites((prev) => [...prev, value])
    setInput('')
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="favorite-blogs-settings">
      <h2 id="favorite-blogs-settings" className="font-semibold">
        Favorite Food Blogs
      </h2>
      <p className="muted mt-1 text-sm">
        Recipe discovery checks these trusted sites first when planning new dinners.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {sites.map((site) => (
          <span
            key={site}
            className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-3 py-1 text-sm dark:bg-stone-800"
          >
            {site}
            <button
              type="button"
              aria-label={`Remove ${site}`}
              onClick={() => setSites((prev) => prev.filter((item) => item !== site))}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        {sites.length === 0 && <span className="muted text-sm">No favorite blogs yet.</span>}
      </div>
      <form onSubmit={addSite} className="mt-3 flex gap-2">
        <input
          className="input"
          placeholder="budgetbytes.com"
          aria-label="Favorite food blog domain"
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
        <button type="submit" className="btn btn-secondary shrink-0">
          <Plus className="size-4" aria-hidden="true" />
          Add Blog
        </button>
      </form>
      {save.error && (
        <p role="alert" className="error-banner mt-3">
          {save.error.message}
        </p>
      )}
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          data-settings-save
          className="btn btn-primary min-h-11"
          disabled={save.isPending}
          onClick={() => {
            setSaved(false)
            save.mutate()
          }}
        >
          Save Favorite Blogs
        </button>
        {dirty && <UnsavedBadge />}
        <SavedStatus saved={saved && !save.isPending && !dirty} />
      </div>
    </section>
  )
}

function chainComparisonKey(value: string): string {
  return value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '')
}

function StoresCard() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const zipCode = session?.household.zip_code?.trim() ?? ''
  const [customName, setCustomName] = useState('')
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
  const presets = useQuery({
    queryKey: ['store-presets', zipCode],
    queryFn: async () => {
      if (zipCode) {
        try {
          const discovered = await api.GET('/api/v1/households/stores/discover', {
            params: { query: { zip_code: zipCode } },
          })
          if (discovered.data) return discovered.data
        } catch {
          // Curated presets remain a safe offline/failure baseline.
        }
      }
      return (await api.GET('/api/v1/households/store-presets')).data ?? []
    },
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['stores'] })

  const patchStore = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, unknown> }) => {
      const { error } = await api.PATCH('/api/v1/households/stores/{store_id}', {
        params: { path: { store_id: id } },
        body: body as never,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: refresh,
  })
  const deleteStore = useMutation({
    mutationFn: (id: string) =>
      api.DELETE('/api/v1/households/stores/{store_id}', { params: { path: { store_id: id } } }),
    onSuccess: refresh,
  })
  const addPreset = useMutation({
    mutationFn: async (preset: StorePreset) => {
      const { error } = await api.POST('/api/v1/households/stores', {
        body: {
          name: preset.name,
          chain_slug: preset.chain_slug,
          is_primary_curbside: false,
          supports_flyers: preset.supports_flyers,
          search_url_template: preset.search_url_template,
          logo_url: preset.logo_url,
          sort_order: 0,
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: refresh,
  })
  const addCustom = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST('/api/v1/households/stores', {
        body: { name: customName.trim(), is_primary_curbside: false, supports_flyers: true, sort_order: 0 },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setCustomName('')
      await refresh()
    },
  })

  const existingChainKeys = new Set(
    (stores.data ?? []).flatMap((store) => [
      chainComparisonKey(store.chain_slug),
      chainComparisonKey(store.name),
    ]),
  )
  const remainingPresets = (presets.data ?? []).filter(
    (preset) =>
      !existingChainKeys.has(chainComparisonKey(preset.chain_slug)) &&
      !existingChainKeys.has(chainComparisonKey(preset.name)),
  )

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="store-settings">
      <h2 id="store-settings" className="font-semibold scroll-mt-36 md:scroll-mt-24">
        Grocery Stores
      </h2>
      <ul className="mt-3 divide-y divide-stone-200 dark:divide-stone-800">
        {(stores.data ?? []).map((store) => (
          <StoreRow
            key={store.id}
            store={store}
            onPatch={async (body) => {
              await patchStore.mutateAsync({ id: store.id, body })
            }}
            onDelete={() => deleteStore.mutate(store.id)}
          />
        ))}
      </ul>
      {!(stores.data ?? []).length && (
        <p className="muted mt-2 text-sm">No stores configured yet.</p>
      )}

      {remainingPresets.length > 0 && (
        <div className="mt-4">
          <span className="text-sm font-medium">Quick-add regional stores</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {remainingPresets.map((preset) => (
              <button
                key={preset.chain_slug}
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-700 hover:border-emerald-500 dark:border-stone-700 dark:text-stone-300"
                disabled={addPreset.isPending}
                onClick={() => addPreset.mutate(preset)}
              >
                <StoreEmblem slug={preset.chain_slug} name={preset.name} logoUrl={preset.logo_url} size="xs" />
                {preset.name}
                <StoreCapabilityBadge integrationType={preset.cart_integration_type} />
              </button>
            ))}
          </div>
        </div>
      )}

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (customName.trim()) addCustom.mutate()
        }}
      >
        <input
          className="input"
          placeholder="Add custom store…"
          aria-label="Custom store name"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
        />
        <button type="submit" className="btn btn-secondary shrink-0" disabled={addCustom.isPending}>
          <Plus className="size-4" aria-hidden="true" />
          Add Custom Store
        </button>
      </form>
      {(addPreset.error ?? addCustom.error ?? patchStore.error) && (
        <p role="alert" className="error-banner mt-3">
          {(addPreset.error ?? addCustom.error ?? patchStore.error)?.message}
        </p>
      )}
    </section>
  )
}

function StoreRow({
  store,
  onPatch,
  onDelete,
}: {
  store: Store
  onPatch: (body: Record<string, unknown>) => Promise<void>
  onDelete: () => void
}) {
  const [url, setUrl] = useState(store.search_url_template ?? '')
  const [editingUrl, setEditingUrl] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <StoreEmblem slug={store.chain_slug} name={store.name} logoUrl={store.logo_url} size="sm" />
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{store.name}</span>
        {store.is_primary_curbside && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            <Star className="size-3" aria-hidden="true" />
            Primary curbside
          </span>
        )}
        <StoreCapabilityBadge integrationType={store.cart_integration_type} />
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full sm:ml-auto">
          {!store.is_primary_curbside && (
            <button
              type="button"
              className="btn btn-secondary px-2.5 py-1 text-xs"
              onClick={() => onPatch({ is_primary_curbside: true })}
            >
              Make primary curbside
            </button>
          )}
          <label className="flex items-center gap-1.5 text-xs font-medium">
            <input
              type="checkbox"
              checked={store.supports_flyers}
              onChange={(e) => onPatch({ supports_flyers: e.target.checked })}
            />
            Weekly flyer
          </label>
          {store.cart_integration_type === 'instacart_idp' && (
            <label className="flex items-center gap-1.5 text-xs font-medium">
              <input
                type="checkbox"
                aria-label={`Digital Cart for ${store.name}`}
                checked={store.cart_integration_enabled}
                onChange={(e) => onPatch({ cart_integration_enabled: e.target.checked })}
              />
              Digital Cart
            </label>
          )}
          <button
            type="button"
            className="btn btn-secondary px-2.5 py-1 text-xs"
            onClick={() => setEditingUrl((prev) => !prev)}
          >
            {editingUrl ? 'Close URL' : 'Search URL'}
          </button>
          <button
            type="button"
            className="btn btn-secondary px-2.5 py-1 text-xs"
            aria-label={`Delete ${store.name}`}
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
      {store.cart_integration_type === 'instacart_idp' && !store.digital_cart_server_configured && (
        <p className="muted mt-1 text-xs">Requires INSTACART_API_KEY on server to send lists.</p>
      )}
      {editingUrl && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              await onPatch(
                url.trim()
                  ? { search_url_template: url.trim() }
                  : { clear_search_url_template: true },
              )
              setEditingUrl(false)
              setSaveError(null)
            } catch (err) {
              setSaveError(err instanceof Error ? err.message : 'Could not save URL')
            }
          }}
        >
          <input
            className="input font-mono text-base sm:text-xs"
            placeholder="https://example.com/search?q={query}"
            aria-label={`${store.name} search URL template`}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary shrink-0 px-2.5 py-1 text-xs">
            Save
          </button>
          {saveError && (
            <p role="alert" className="error-banner mt-2 w-full">
              {saveError}
            </p>
          )}
        </form>
      )}
    </li>
  )
}


const INVITE_EXPIRY_HOURS = 168

function HealthBadge() {
  const { data: ready, isPending } = useQuery({
    queryKey: ['health-ready'],
    queryFn: async () => (await api.GET('/api/v1/health/ready')).response.ok,
    refetchInterval: 30_000,
    retry: false,
  })
  const [dot, text] = isPending
    ? ['bg-stone-400', 'Checking API\u2026']
    : ready
      ? ['bg-emerald-500', 'API online']
      : ['bg-red-500', 'API unavailable']
  return (
    <span
      role="status"
      className="inline-flex items-center gap-2 rounded-full border border-stone-200 px-3 py-1 text-xs font-medium dark:border-stone-800"
    >
      <span className={`size-2 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </span>
  )
}

function BrowserCompanionCard() {
  const queryClient = useQueryClient()
  const [label, setLabel] = useState('')
  const [created, setCreated] = useState<CreatedCompanionToken | null>(null)
  const [copied, setCopied] = useState(false)
  const tokensKey = ['companion-tokens']

  const tokens = useQuery({
    queryKey: tokensKey,
    queryFn: async () => (await api.GET('/api/v1/households/companion-tokens')).data ?? [],
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: tokensKey })

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/households/companion-tokens', {
        body: { label: label.trim() || 'Windows Chrome' },
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: (data) => {
      setCreated(data)
      setCopied(false)
      setLabel('')
      return refresh()
    },
  })
  const revoke = useMutation({
    mutationFn: async (token_id: string) => {
      const { error } = await api.DELETE('/api/v1/households/companion-tokens/{token_id}', {
        params: { path: { token_id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: refresh,
  })

  const copyToken = async () => {
    if (!created) return
    await navigator.clipboard.writeText(created.token)
    setCopied(true)
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="browser-companion-heading">
      <h2 id="browser-companion-heading" className="font-semibold">
        Browser Companion (Chrome &amp; Edge)
      </h2>
      <p className="muted mt-1 text-sm">
        Generates a revocable token for the SupperGrid Companion extension. It never stores your
        Hannaford password.
      </p>
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault()
          create.mutate()
        }}
      >
        <label htmlFor="companion-token-label" className="sr-only">
          Companion token label
        </label>
        <input
          id="companion-token-label"
          className="input"
          placeholder="Windows Chrome"
          value={label}
          maxLength={120}
          onChange={(event) => setLabel(event.target.value)}
        />
        <button type="submit" className="btn btn-primary shrink-0" disabled={create.isPending}>
          Generate Companion Token
        </button>
      </form>
      {create.error && (
        <p role="alert" className="error-banner mt-3">
          {create.error.message}
        </p>
      )}
      {created && (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
          <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
            Copy this token now—you won't be able to view it again.
          </p>
          <div className="mt-2 flex gap-2">
            <label htmlFor="companion-token-copy" className="sr-only">
              New companion token
            </label>
            <input
              id="companion-token-copy"
              readOnly
              className="input font-mono text-base sm:text-xs"
              value={created.token}
              onFocus={(event) => event.target.select()}
            />
            <button type="button" onClick={copyToken} className="btn btn-secondary shrink-0">
              {copied ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      <h3 className="mt-5 text-sm font-medium">Active companion tokens</h3>
      {tokens.data?.length ? (
        <ul className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
          {tokens.data.map((token: CompanionToken) => (
            <li key={token.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                {token.label}
                <span className="muted block text-xs">
                  {token.token_prefix}… · {token.user_display_name} ·{' '}
                  {token.last_used_at
                    ? `Last used ${new Date(token.last_used_at).toLocaleString()}`
                    : 'Never used'}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Revoke ${token.label}`}
                onClick={() => revoke.mutate(token.id)}
                disabled={revoke.isPending}
                className="btn btn-secondary px-2.5 py-1.5"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Revoke
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted mt-2 text-sm">No active companion tokens.</p>
      )}
      {revoke.error && (
        <p role="alert" className="error-banner mt-3">
          {revoke.error.message}
        </p>
      )}

      <details className="mt-4 border-t border-stone-200/70 pt-3 text-sm dark:border-stone-800/80">
        <summary className="cursor-pointer font-medium">How to install in Chrome / Edge</summary>
        <ol className="muted mt-2 list-decimal space-y-1 pl-5">
          <li>Build the extension with npm run build inside the extension folder.</li>
          <li>Open chrome://extensions or edge://extensions and enable Developer Mode.</li>
          <li>Choose Load unpacked and select this repository's extension/dist folder.</li>
          <li>Open the SupperGrid Companion side panel and paste your token in Setup.</li>
        </ol>
      </details>
    </section>
  )
}

function MembersCard() {
  const { session } = useAuth()
  const members = session?.members ?? []
  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="members-heading">
      <h2 id="members-heading" className="font-semibold">
        Household Members
      </h2>
      <ul className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
        {members.map((member) => (
          <li key={member.user_id} className="flex items-center justify-between py-2 text-sm">
            <span className="min-w-0">
              <span className="block [overflow-wrap:anywhere]">{member.display_name}</span>
              <span className="muted block text-xs [overflow-wrap:anywhere]">{member.email}</span>
            </span>
            <span className="muted text-xs capitalize">{member.role}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function InviteCard() {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [copied, setCopied] = useState(false)
  const invitesKey = ['invites']

  const invites = useQuery({
    queryKey: invitesKey,
    queryFn: async () => (await api.GET('/api/v1/households/invites')).data ?? [],
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: invitesKey })

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/households/invites', {
        body: { invited_email: email.trim() || null, expires_in_hours: INVITE_EXPIRY_HOURS },
      })
      if (!data) throw new Error(errorMessage(error))
      return `${window.location.origin}/register?invite=${encodeURIComponent(data.invite_token)}`
    },
    onSuccess: () => {
      setEmail('')
      setCopied(false)
      return refresh()
    },
  })
  const revoke = useMutation({
    mutationFn: (invite_id: string) =>
      api.DELETE('/api/v1/households/invites/{invite_id}', { params: { path: { invite_id } } }),
    onSuccess: () => {
      // The displayed link may be the one just revoked; never leave a dead link copyable.
      create.reset()
      return refresh()
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    create.mutate()
  }
  const copy = async () => {
    if (!create.data) return
    await navigator.clipboard.writeText(create.data)
    setCopied(true)
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="invite-heading">
      <h2 id="invite-heading" className="font-semibold">
        Invite Household Member
      </h2>
      <p className="muted mt-1 text-sm">
        Generate a one-time link for another adult. Links expire after {INVITE_EXPIRY_HOURS / 24}{' '}
        days.
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="invite-email" className="sr-only">
          Restrict invite to email (optional)
        </label>
        <input
          id="invite-email"
          type="email"
          className="input"
          placeholder="Restrict to email (optional)"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <button type="submit" disabled={create.isPending} className="btn btn-primary shrink-0">
          Generate Invite Link
        </button>
      </form>
      {create.error && (
        <p role="alert" className="error-banner mt-3">
          {create.error.message}
        </p>
      )}
      {create.data && (
        <div className="mt-3 flex gap-2">
          <label htmlFor="invite-link" className="sr-only">
            Invite link
          </label>
          <input
            id="invite-link"
            readOnly
            className="input font-mono text-base sm:text-xs"
            value={create.data}
            onFocus={(event) => event.target.select()}
          />
          <button type="button" onClick={copy} className="btn btn-secondary shrink-0">
            {copied ? (
              <Check className="size-4" aria-hidden="true" />
            ) : (
              <Copy className="size-4" aria-hidden="true" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}

      <h3 className="mt-5 text-sm font-medium">Active invites</h3>
      {invites.data?.length ? (
        <ul className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
          {invites.data.map((invite) => (
            <li key={invite.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                {invite.invited_email ?? 'Anyone with the link'}
                <span className="muted block text-xs">
                  Expires {new Date(invite.expires_at).toLocaleDateString()}
                </span>
              </span>
              <button
                type="button"
                onClick={() => revoke.mutate(invite.id)}
                disabled={revoke.isPending}
                className="btn btn-secondary px-2.5 py-1.5"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Revoke
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted mt-2 text-sm">No active invites.</p>
      )}
    </section>
  )
}


function SavedStoreProductsCard({ onDirtyChange }: { onDirtyChange?: DirtyChangeHandler }) {
  const queryClient = useQueryClient()
  const [itemName, setItemName] = useState('')
  const [storeId, setStoreId] = useState('')
  const [productUrl, setProductUrl] = useState('')
  const [productLabel, setProductLabel] = useState('')
  const [saved, setSaved] = useState(false)
  const dirty = Boolean(itemName.trim() || storeId || productUrl.trim() || productLabel.trim())

  useEffect(() => {
    onDirtyChange?.('products', dirty)
  }, [dirty, onDirtyChange])

  const linksQuery = useQuery({
    queryKey: ['product-links'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/product-links')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const storesQuery = useQuery({
    queryKey: ['stores'],
    queryFn: async () => (await api.GET('/api/v1/households/stores')).data ?? [],
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['product-links'] })

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await api.PUT('/api/v1/product-links', {
        body: {
          item_name: itemName.trim(),
          store_id: storeId || null,
          product_url: productUrl.trim(),
          product_label: productLabel.trim() || null,
          sync_staples: true,
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setItemName('')
      setStoreId('')
      setProductUrl('')
      setProductLabel('')
      setSaved(true)
      await refresh()
    },
  })
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await api.DELETE('/api/v1/product-links/{link_id}', {
        params: { path: { link_id: id } },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: refresh,
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (itemName.trim() && productUrl.trim()) save.mutate()
  }

  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="saved-store-products-heading">
      <h2 id="saved-store-products-heading" className="text-lg font-semibold">
        Saved Store Products
      </h2>
      <p className="muted mt-1 text-sm">
        Save exact product pages for items you buy regularly (like peanut butter or baby
        potatoes) so future shopping lists link straight to them—especially helpful for
        Hannaford To Go.
      </p>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={submit}>
        <input
          className="input min-w-36 flex-1"
          placeholder="Item name (e.g. Peanut butter)"
          aria-label="Item name"
          value={itemName}
          onChange={(event) => setItemName(event.target.value)}
        />
        <select
          className="input w-auto"
          aria-label="Store"
          value={storeId}
          onChange={(event) => setStoreId(event.target.value)}
        >
          <option value="">Any store</option>
          {(storesQuery.data ?? []).map((store) => (
            <option key={store.id} value={store.id}>
              {store.name} products
            </option>
          ))}
        </select>
        <input
          className="input min-w-52 flex-1"
          placeholder="Product URL (https://...)"
          aria-label="Product URL"
          value={productUrl}
          onChange={(event) => setProductUrl(event.target.value)}
        />
        <input
          className="input min-w-36 flex-1"
          placeholder="Product label (optional)"
          aria-label="Product label"
          value={productLabel}
          onChange={(event) => setProductLabel(event.target.value)}
        />
        <button
          type="submit"
          data-settings-save
          className="btn btn-primary min-h-11"
          disabled={save.isPending || !itemName.trim() || !productUrl.trim()}
        >
          Save Product
        </button>
        {dirty && <UnsavedBadge />}
        <SavedStatus saved={saved && !save.isPending && !dirty} />
      </form>
      {save.error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {save.error.message}
        </p>
      )}
      <ul className="mt-3 divide-y divide-stone-100 dark:divide-stone-800">
        {(linksQuery.data ?? []).map((link) => (
          <li key={link.id} className="flex flex-wrap items-center gap-2 py-2">
            {link.store_slug ? (
              <StoreEmblem slug={link.store_slug} name={link.store_name ?? ''} logoUrl={(storesQuery.data ?? []).find((store) => store.id === link.store_id)?.logo_url} size="xs" />
            ) : (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                Any store
              </span>
            )}
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{link.canonical_name}</span>
            {link.product_label && <span className="muted min-w-0 text-sm [overflow-wrap:anywhere]">{link.product_label}</span>}
            <a
              href={link.product_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
            >
              Open
            </a>
            <button
              type="button"
              aria-label={`Delete saved product for ${link.canonical_name}`}
              className="btn btn-secondary ml-auto px-2 py-1 text-xs text-red-600 dark:text-red-400"
              disabled={remove.isPending}
              onClick={() => remove.mutate(link.id)}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {linksQuery.isSuccess && (linksQuery.data ?? []).length === 0 && (
        <p className="muted mt-2 text-sm">No saved products yet.</p>
      )}
    </section>
  )
}

function SystemStatusCard() {
  return (
    <section className="card scroll-mt-36 md:scroll-mt-24" aria-labelledby="system-status-heading">
      <div className="flex items-center justify-between gap-3">
        <h2 id="system-status-heading" className="font-semibold">
          System Status
        </h2>
        <HealthBadge />
      </div>
    </section>
  )
}

export function SettingsPage() {
  const { session } = useAuth()
  const { setDirtySections } = useUnsavedChanges()
  const [activeSection, setActiveSection] = useState('defaults')
  const [dirtyForms, setDirtyForms] = useState<Record<SettingsDirtyKey, boolean>>({
    defaults: false,
    schedule: false,
    allergies: false,
    blogs: false,
    products: false,
  })

  const handleDirtyChange = useCallback((key: SettingsDirtyKey, dirty: boolean) => {
    setDirtyForms((current) => current[key] === dirty ? current : { ...current, [key]: dirty })
  }, [])

  const dirtyEntries = useMemo(
    () => DIRTY_SECTION_ORDER.filter((entry) => dirtyForms[entry.key]),
    [dirtyForms],
  )
  const dirtyLabels = useMemo(() => dirtyEntries.map((entry) => entry.label), [dirtyEntries])

  useEffect(() => {
    setDirtySections(dirtyLabels)
    return () => setDirtySections([])
  }, [dirtyLabels, setDirtySections])

  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const sectionByTarget = new Map(SETTINGS_SECTIONS.map((section) => [section.targetId, section.id]))
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.find((entry) => entry.isIntersecting)
      const section = visible ? sectionByTarget.get((visible.target as HTMLElement).id) : undefined
      if (section) setActiveSection(section)
    }, { rootMargin: '-25% 0px -65% 0px', threshold: 0 })
    for (const section of SETTINGS_SECTIONS) {
      const target = document.getElementById(section.targetId)
      if (target) observer.observe(target)
    }
    return () => observer.disconnect()
  }, [])

  const scrollToSection = (targetId: string, saveControl = false) => {
    const anchor = document.getElementById(targetId)
    const section = anchor?.closest('section') ?? anchor
    const target = saveControl
      ? section?.querySelector<HTMLElement>('[data-settings-save]') ?? anchor
      : anchor
    target?.scrollIntoView?.({ behavior: 'smooth', block: saveControl ? 'center' : 'start' })
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-editorial">Settings</h1>
        <Link
          to="/insights"
          className="btn btn-secondary px-3 py-1.5 text-xs font-semibold"
        >
          View Kitchen Insights
        </Link>
      </div>
      <nav
        aria-label="Settings sections"
        data-horizontal-scroll
        className="surface-floating sticky top-[57px] z-20 -mx-4 mb-4 overflow-x-auto border-b border-stone-200 px-4 py-2 md:top-0 md:mx-0 md:rounded-2xl md:border md:px-3 dark:border-stone-800"
      >
        <GlidingTabs activeKey={activeSection} className="flex w-max gap-2">
          {SETTINGS_SECTIONS.map((section) => {
            const active = activeSection === section.id
            const dirty = section.dirtyKey ? dirtyForms[section.dirtyKey] : false
            return (
              <span key={section.id} data-active={active} className="relative shrink-0">
                <a
                  href={`#${section.targetId}`}
                  aria-current={active ? 'location' : undefined}
                  className={`inline-flex min-h-10 items-center rounded-full border px-3 py-1.5 text-sm font-medium ${
                    active
                      ? 'border-transparent text-emerald-800 dark:text-emerald-300'
                      : 'border-stone-300 text-stone-700 hover:border-stone-400 dark:border-stone-700 dark:text-stone-300 dark:hover:border-stone-500'
                  }`}
                  onClick={(event) => {
                    event.preventDefault()
                    setActiveSection(section.id)
                    scrollToSection(section.targetId)
                  }}
                >
                  {section.label}
                </a>
                {dirty && (
                  <span
                    role="img"
                    aria-label="Unsaved changes"
                    className="absolute top-0 right-0.5 size-2 rounded-full bg-amber-500"
                  />
                )}
              </span>
            )
          })}
        </GlidingTabs>
      </nav>
      <div className="space-y-6">
        <HouseholdCard onDirtyChange={handleDirtyChange} />
        <KitchenAppliancesCard />
        <WeeklyScheduleCard onDirtyChange={handleDirtyChange} />
        <PeopleCard />
        <AllergiesCard onDirtyChange={handleDirtyChange} />
        <PreferredCuisinesCard />
        <FavoriteBlogsCard onDirtyChange={handleDirtyChange} />
        <HouseholdProfileCard />
        <StoresCard />
        <SavedStoreProductsCard onDirtyChange={handleDirtyChange} />
        <AccountAppearanceCard />
        <BrowserCompanionCard />
        <MembersCard />
        {session?.role === 'owner' && <InviteCard />}
        <SystemStatusCard />
      </div>
      {dirtyEntries.length > 0 && (
        <div className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 rounded-2xl border border-amber-300 bg-amber-50/95 p-3 shadow-lg backdrop-blur md:left-auto md:right-6 md:bottom-6 md:max-w-md dark:border-amber-800 dark:bg-amber-950/90">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-sm font-medium text-amber-950 dark:text-amber-100">
              Unsaved changes in {dirtyLabels.join(', ')}
            </p>
            <button
              type="button"
              className="btn btn-primary min-h-11 px-3 py-1.5 text-sm"
              onClick={() => {
                const firstDirty = dirtyEntries[0]
                if (firstDirty) scrollToSection(firstDirty.saveTargetId, true)
              }}
            >
              Jump to first unsaved
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
