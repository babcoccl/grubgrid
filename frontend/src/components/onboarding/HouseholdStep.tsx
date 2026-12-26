import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronDown, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { api, errorMessage, type Schemas } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { SmoothDisclosure } from '../SmoothDisclosure'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { readWizardDraft, updateWizardDraft } from './wizardDraft'
import { chipClass, newWizardPersonKey, personFromApi, toggleValue, type WizardPerson } from './wizardUtils'

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const STANDARD_APPLIANCES: Record<string, string> = { oven: 'Oven', stovetop: 'Stovetop', sheet_pan: 'Sheet Pan', microwave: 'Microwave' }
const DEFAULT_APPLIANCES = Object.keys(STANDARD_APPLIANCES)
const DEFAULT_DINNER_DAYS = [1, 2, 3, 4, 5]

export function HouseholdStep({ onDone }: { onDone: () => void }) {
  const { session, refreshSession } = useAuth()
  const queryClient = useQueryClient()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => {
    const draft = readWizardDraft(householdId)?.household
    return draft?.members.length ? draft : undefined
  })
  const [members, setMembers] = useState<WizardPerson[]>(initialDraft?.members ?? [])
  const [originalIds, setOriginalIds] = useState<string[]>([])
  const [appliances, setAppliances] = useState<string[]>(initialDraft?.appliances ?? (session?.household.appliances.length ? session.household.appliances : DEFAULT_APPLIANCES))
  const [dinnerDays, setDinnerDays] = useState<number[]>(initialDraft?.dinnerDays ?? DEFAULT_DINNER_DAYS)
  const [showAppliances, setShowAppliances] = useState(false)
  const hydrated = useRef(false)

  useEffect(() => {
    if (!initialDraft && !hydrated.current) return
    updateWizardDraft(householdId, {
      household: { members, appliances, dinnerDays },
    })
  }, [householdId, initialDraft, members, appliances, dinnerDays])

  const peopleQuery = useQuery({
    queryKey: ['household-people'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/people')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const catalogQuery = useQuery({
    queryKey: ['appliance-catalog'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/appliances/catalog')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })
  const scheduleQuery = useQuery({
    queryKey: ['weekly-schedule'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/schedule')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  useEffect(() => {
    if (hydrated.current || !peopleQuery.data || !scheduleQuery.data) return
    const existing = peopleQuery.data.filter((person) => person.is_active).sort((a, b) => a.sort_order - b.sort_order)
    setOriginalIds(existing.map((person) => person.id))
    if (!initialDraft) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- server data hydration is intentionally one-shot
      setMembers(
        existing.length
          ? existing.map(personFromApi)
          : [{ name: session?.user.display_name ?? '', wizard_key: newWizardPersonKey(), role: 'adult', linked_user_id: session?.user.id, allergies: [], block_household_plan: false, likes: [], dislikes: [] }],
      )
      const planned = scheduleQuery.data.filter((day) => day.default_slot_type === 'planned_meal').map((day) => day.day_of_week)
      if (planned.length) setDinnerDays(planned.sort((a, b) => a - b))
    }
    hydrated.current = true
  }, [peopleQuery.data, scheduleQuery.data, session, initialDraft])

  const updateMember = (index: number, patch: Partial<WizardPerson>) =>
    setMembers((current) => current.map((member, memberIndex) => (memberIndex === index ? { ...member, ...patch } : member)))

  const save = useMutation({
    mutationFn: async () => {
      if (members.some((member) => member.id && !member.name.trim())) throw new Error('Name every saved family member, or remove them first.')
      const cleanMembers = members.filter((member) => member.name.trim())
      if (!cleanMembers.length) throw new Error('Add at least one family member.')
      if (cleanMembers.some((member) => member.name.trim().length > 80)) throw new Error('Family member names must be 80 characters or fewer.')
      if (!dinnerDays.length) throw new Error('Pick at least one default dinner night.')
      const savedMembers = cleanMembers.map((member) => ({ ...member }))
      const existingDays = new Map((scheduleQuery.data ?? []).map((day) => [day.day_of_week, day]))
      const days: Schemas['DayScheduleUpsert'][] = Array.from({ length: 7 }, (_, day) => {
        const existing = existingDays.get(day)
        return {
          day_of_week: day,
          default_slot_type: dinnerDays.includes(day)
            ? 'planned_meal'
            : existing && existing.default_slot_type !== 'planned_meal'
              ? existing.default_slot_type
              : 'skip',
          max_active_minutes: existing?.max_active_minutes ?? null,
          preferred_appliances: existing?.preferred_appliances ?? [],
          allow_pre_prep: existing?.allow_pre_prep ?? true,
          schedule_label: existing?.schedule_label ?? null,
        }
      })
      const { error: householdError } = await api.PATCH('/api/v1/households/current', {
        body: { appliances, default_dinners_per_week: dinnerDays.length },
      })
      if (householdError) throw new Error(errorMessage(householdError))
      const { error: scheduleError } = await api.PUT('/api/v1/households/schedule', { body: { days } })
      if (scheduleError) throw new Error(errorMessage(scheduleError))

      const keptIds = new Set(cleanMembers.flatMap((member) => (member.id ? [member.id] : [])))
      for (const id of originalIds.filter((id) => !keptIds.has(id))) {
        const { error } = await api.DELETE('/api/v1/households/people/{person_id}', { params: { path: { person_id: id } } })
        if (error) throw new Error(errorMessage(error))
      }
      for (const [index, member] of savedMembers.entries()) {
        const householdBody = {
          name: member.name.trim(),
          role: member.role,
          sort_order: index,
          clear_linked_user: false,
        }
        const result = member.id
          ? await api.PATCH('/api/v1/households/people/{person_id}', { params: { path: { person_id: member.id } }, body: householdBody })
          : await api.POST('/api/v1/households/people', {
              body: {
                ...householdBody,
                allergies: member.allergies,
                block_household_plan: member.block_household_plan,
                likes: member.likes,
                dislikes: member.dislikes,
                linked_user_id: member.linked_user_id ?? null,
                notes: null,
              },
            })
        if (result.error) throw new Error(errorMessage(result.error))
        if (!member.id && result.data) {
          member.id = result.data.id
          setMembers([...savedMembers])
          setOriginalIds((current) => (current.includes(result.data.id) ? current : [...current, result.data.id]))
          updateWizardDraft(householdId, {
            household: { members: savedMembers, appliances, dinnerDays },
          })
        }
      }
      return savedMembers
    },
    onSuccess: async (savedMembers) => {
      setMembers(savedMembers)
      setOriginalIds(savedMembers.flatMap((member) => (member.id ? [member.id] : [])))
      updateWizardDraft(householdId, {
        household: { members: savedMembers, appliances, dinnerDays },
      })
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['household-people'] }), queryClient.invalidateQueries({ queryKey: ['weekly-schedule'] })])
      onDone()
    },
  })

  const toggleAppliance = (slug: string) => setAppliances((current) => toggleValue(current, slug))
  const standardLabels = DEFAULT_APPLIANCES.filter((slug) => appliances.includes(slug)).map((slug) => STANDARD_APPLIANCES[slug])
  const extraAppliances = appliances
    .filter((slug) => !DEFAULT_APPLIANCES.includes(slug))
    .map((slug) => ({ slug, label: catalogQuery.data?.find((item) => item.slug === slug)?.label ?? slug.replaceAll('_', ' ') }))

  const loading = peopleQuery.isPending || scheduleQuery.isPending || catalogQuery.isPending
  const loadError = peopleQuery.error ?? scheduleQuery.error ?? catalogQuery.error

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="household-step-heading">
      <div>
        <h2 id="household-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">Who's around the dinner table?</h2>
        <p className="muted mt-1 text-sm">Add your family and pick the nights you usually cook.</p>
        {(initialDraft != null || originalIds.length > 0) && members.some((member) => member.name.trim()) && (
          <p className="muted mt-1 text-xs">
            {members.filter((member) => member.role === 'adult' && member.name.trim()).length} adults, {members.filter((member) => member.role === 'kid' && member.name.trim()).length} kids saved
          </p>
        )}
      </div>
      {loadError && <p role="alert" className="error-banner">Could not load household setup: {loadError.message}</p>}
      {loading ? <p className="muted text-sm">Loading household…</p> : (
        <>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Family members</h3>
              <button
                type="button"
                className="btn btn-secondary px-2.5 py-1 text-sm"
                onClick={() => setMembers((current) => [...current, { name: '', wizard_key: newWizardPersonKey(), role: 'kid', allergies: [], block_household_plan: false, likes: [], dislikes: [] }])}
              >
                <Plus className="size-4" aria-hidden="true" />Add family member
              </button>
            </div>
            {members.map((member, index) => (
              <div key={member.wizard_key ?? member.id ?? `new-${index}`} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-stone-200 p-2.5 dark:border-stone-800">
                <label className="min-w-0 flex-1 text-sm font-medium">
                  <span className="sr-only">Name for family member {index + 1}</span>
                  <input className="input mt-1" placeholder={index === 0 ? 'Your name' : `Family member ${index + 1}`} value={member.name} onChange={(event) => updateMember(index, { name: event.target.value })} />
                </label>
                <div className="flex rounded-full border border-stone-300 p-0.5 dark:border-stone-700" aria-label={`Role for family member ${index + 1}`}>
                  {(['adult', 'kid'] as const).map((role) => (
                    <button key={role} type="button" aria-pressed={member.role === role} className={`rounded-full px-3 py-1 text-sm ${member.role === role ? 'bg-emerald-600 text-white' : 'text-stone-600 dark:text-stone-300'}`} onClick={() => updateMember(index, { role })}>{role === 'adult' ? 'Adult' : 'Kid'}</button>
                  ))}
                </div>
                {members.length > 1 && <button type="button" className="btn btn-secondary px-2 py-1" aria-label={`Remove ${member.name || `family member ${index + 1}`}`} onClick={() => setMembers((current) => current.filter((_, memberIndex) => memberIndex !== index))}><X className="size-4" aria-hidden="true" /></button>}
              </div>
            ))}
          </div>

          <div>
            <h3 className="text-sm font-semibold">Which nights do we usually cook?</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              {DAY_NAMES.map((label, day) => (
                <button key={label} type="button" aria-pressed={dinnerDays.includes(day)} className={chipClass(dinnerDays.includes(day))} onClick={() => setDinnerDays((current) => current.includes(day) ? current.filter((item) => item !== day) : [...current, day].sort((a, b) => a - b))}>{label}</button>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold">Kitchen appliances <span className="muted font-normal">(optional)</span></h3>
            <p className="muted mt-1 text-sm">{standardLabels.length ? `Standard kitchen assumed (${standardLabels.join(', ')})` : 'No standard appliances selected'}</p>
            {extraAppliances.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {extraAppliances.map(({ slug, label }) => (
                  <button key={slug} type="button" aria-label={`Remove ${label}`} className={`${chipClass(true)} min-h-11`} onClick={() => toggleAppliance(slug)}>{label}<X className="size-3.5" aria-hidden="true" /></button>
                ))}
              </div>
            )}
            <button type="button" className="btn btn-secondary mt-2 min-h-11 max-w-full text-left" aria-expanded={showAppliances} onClick={() => setShowAppliances((open) => !open)}>
              Add extra appliances (Air Fryer, Instant Pot, Grill…)
              <ChevronDown className={`size-4 shrink-0 transition-transform ${showAppliances ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            <SmoothDisclosure open={showAppliances}>
              <div role="group" aria-label="All appliances" className="flex flex-wrap gap-2 px-1 pt-3 pb-1">
                {(catalogQuery.data ?? []).map((appliance) => (
                  <button key={appliance.slug} type="button" aria-pressed={appliances.includes(appliance.slug)} className={`${chipClass(appliances.includes(appliance.slug))} min-h-11`} onClick={() => toggleAppliance(appliance.slug)}>{appliance.label}</button>
                ))}
              </div>
            </SmoothDisclosure>
          </div>

          {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
          <OnboardingStepFooter>
            <span className="max-sm:hidden" />
            <button type="button" className="btn btn-primary min-h-11" disabled={save.isPending || members.every((member) => !member.name.trim())} onClick={() => save.mutate()}>
              Next: Allergies<ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </OnboardingStepFooter>
        </>
      )}
    </section>
  )
}
