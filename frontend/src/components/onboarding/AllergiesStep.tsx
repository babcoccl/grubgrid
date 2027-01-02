import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { api, errorMessage } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { SmoothDisclosure } from '../SmoothDisclosure'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { readWizardDraft, updateWizardDraft } from './wizardDraft'
import { FDA_TOP_9, chipClass, commaList, personFromApi, toggleValue, unique, type WizardPerson } from './wizardUtils'

type AllergyChoice = 'none' | 'yes' | null

function allergyChoiceClass(selected: boolean) {
  return `btn min-h-14 border px-3 text-sm font-semibold sm:text-base ${
    selected
      ? 'border-emerald-600 bg-emerald-50 text-emerald-900 shadow-sm dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200'
      : 'border-stone-300 bg-white text-stone-700 hover:border-stone-400 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:border-stone-500 dark:hover:bg-stone-800'
  }`
}

export function AllergiesStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const { session, refreshSession } = useAuth()
  const queryClient = useQueryClient()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => {
    const draft = readWizardDraft(householdId)?.allergies
    return draft && (draft.members.length || draft.allergyChoice != null || draft.showAllergies !== undefined) ? draft : undefined
  })
  const [members, setMembers] = useState<WizardPerson[]>(initialDraft?.members ?? [])
  const [customAllergies, setCustomAllergies] = useState<Record<string, string>>(initialDraft?.customAllergies ?? {})
  const [kitchenAllergies, setKitchenAllergies] = useState(initialDraft?.kitchenAllergies ?? (session?.household.allergies ?? []).join(', '))
  const [selectedChoice, setSelectedChoice] = useState<AllergyChoice>(() => {
    if (initialDraft?.allergyChoice === 'none' || initialDraft?.allergyChoice === 'yes') return initialDraft.allergyChoice
    if (initialDraft?.showAllergies) return 'yes'
    return null
  })
  const [choiceTouched, setChoiceTouched] = useState(initialDraft?.allergyChoice != null || initialDraft?.showAllergies === true)
  const hydrated = useRef(false)

  const peopleQuery = useQuery({
    queryKey: ['household-people'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/v1/households/people')
      if (error) throw new Error(errorMessage(error))
      return data ?? []
    },
  })

  useEffect(() => {
    if (hydrated.current || !peopleQuery.data) return
    const active = peopleQuery.data.filter((person) => person.is_active).map(personFromApi)
    const preserveDraftAllergies = choiceTouched
    setMembers((current) => {
      const currentById = new Map(current.flatMap((person) => (person.id ? [[person.id, person] as const] : [])))
      return active.map((person) => {
        const local = person.id ? currentById.get(person.id) : undefined
        return local && preserveDraftAllergies
          ? {
              ...person,
              allergies: local.allergies,
              block_household_plan: local.block_household_plan,
            }
          : person
      })
    })
    hydrated.current = true
  }, [peopleQuery.data, initialDraft, choiceTouched])

  const hydratedChoice: AllergyChoice =
    session?.household.allergies.length || peopleQuery.data?.some((person) => person.is_active && person.allergies.length)
      ? 'yes'
      : session?.household.allergies_confirmed_at
        ? 'none'
        : null
  const allergyChoice = selectedChoice ?? (choiceTouched ? null : hydratedChoice)
  const showAllergies = allergyChoice === 'yes'
  const chooseAllergy = (choice: Exclude<AllergyChoice, null>) => {
    setChoiceTouched(true)
    setSelectedChoice(allergyChoice === choice ? null : choice)
  }

  useEffect(() => {
    if (!initialDraft && !hydrated.current && !choiceTouched) return
    updateWizardDraft(householdId, {
      allergies: { members, customAllergies, kitchenAllergies, ...(choiceTouched ? { allergyChoice } : {}) },
    })
  }, [householdId, initialDraft, members, customAllergies, kitchenAllergies, allergyChoice, choiceTouched])

  function personKey(person: WizardPerson, index = 0) {
    return person.id ?? `new-${index}-${person.name}`
  }

  const markAllergyChoiceTouched = () => {
    setChoiceTouched(true)
    setSelectedChoice(allergyChoice)
  }

  const updateMember = (key: string, patch: Partial<WizardPerson>) => {
    markAllergyChoiceTouched()
    setMembers((current) => current.map((person, index) => (personKey(person, index) === key ? { ...person, ...patch } : person)))
  }

  const savePeople = async (clearAllergies: boolean) => {
    for (const [index, person] of members.entries()) {
      if (!person.id) continue
      const key = personKey(person, index)
      const pendingCustomAllergies = commaList(customAllergies[key] ?? '')
      const { error } = await api.PATCH('/api/v1/households/people/{person_id}', {
        params: { path: { person_id: person.id } },
        body: {
          allergies: clearAllergies ? [] : unique([...person.allergies, ...pendingCustomAllergies]),
          block_household_plan: clearAllergies ? false : person.block_household_plan,
          likes: person.likes,
          dislikes: person.dislikes,
          clear_linked_user: false,
        },
      })
      if (error) throw new Error(errorMessage(error))
    }
  }

  const save = useMutation({
    mutationFn: async (none: boolean) => {
      await savePeople(none)
      const { error } = await api.PATCH('/api/v1/households/current', {
        body: {
          allergies: none ? [] : commaList(kitchenAllergies),
          confirm_allergies: true,
        },
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['household-people'] })])
      // Everything is saved now, so Back should reload it instead of replaying a stale draft over later Settings edits.
      updateWizardDraft(householdId, { allergies: undefined })
      onDone()
    },
  })

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="allergies-step-heading">
      <div>
        <div className="mb-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">Required</div>
        <h2 id="allergies-step-heading" tabIndex={-1} className="scroll-mt-20 font-semibold outline-none">Any food allergies we should watch out for?</h2>
        <p className="muted mt-1 text-sm">We'll flag or block unsafe ingredients automatically across every recipe and shopping list.</p>
        {initialDraft != null && members.length > 0 && (
          <p className="muted mt-1 text-xs">
            {members.filter((member) => member.role === 'adult' && member.name.trim()).length} adults, {members.filter((member) => member.role === 'kid' && member.name.trim()).length} kids saved
          </p>
        )}
      </div>
      {peopleQuery.error && <p role="alert" className="error-banner">Could not load family members: {peopleQuery.error.message}</p>}
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <button type="button" className={allergyChoiceClass(allergyChoice === 'none')} aria-pressed={allergyChoice === 'none'} disabled={save.isPending} onClick={() => chooseAllergy('none')}>
          {allergyChoice === 'none' && <Check className="size-5 shrink-0" aria-hidden="true" />}
          <span>No known food allergies</span>
        </button>
        <button type="button" className={allergyChoiceClass(allergyChoice === 'yes')} aria-pressed={allergyChoice === 'yes'} aria-expanded={showAllergies} disabled={save.isPending} onClick={() => chooseAllergy('yes')}>
          {allergyChoice === 'yes' && <Check className="size-5 shrink-0" aria-hidden="true" />}
          <span>Yes — let's set allergies</span>
        </button>
      </div>

      <SmoothDisclosure open={showAllergies}>
        <div className="space-y-5 p-1">
          <div className="space-y-3">
            {members.map((person, index) => {
              const key = personKey(person, index)
              return (
                <article key={key} className="min-w-0 rounded-xl border border-stone-200 p-3 dark:border-stone-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">{person.name}</h3>
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs dark:bg-stone-800">{person.role === 'adult' ? 'Adult' : 'Kid'}</span>
                  </div>
                  <div className="mt-3 rounded-lg border border-amber-200/80 bg-amber-50/40 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-300">Allergies</h4>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {FDA_TOP_9.map((allergen) => (
                        <button key={allergen} type="button" aria-label={`${person.name} allergy ${allergen}`} aria-pressed={person.allergies.includes(allergen)} disabled={save.isPending} className={chipClass(person.allergies.includes(allergen))} onClick={() => updateMember(key, { allergies: toggleValue(person.allergies, allergen) })}>{allergen}</button>
                      ))}
                      {person.allergies.filter((allergen) => !FDA_TOP_9.includes(allergen)).map((allergen) => (
                        <button key={allergen} type="button" aria-pressed={true} disabled={save.isPending} className={chipClass(true)} onClick={() => updateMember(key, { allergies: person.allergies.filter((item) => item !== allergen) })}>{allergen}</button>
                      ))}
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input className="input" placeholder="Custom allergen…" aria-label={`Custom allergen for ${person.name}`} value={customAllergies[key] ?? ''} disabled={save.isPending} onChange={(event) => { markAllergyChoiceTouched(); setCustomAllergies((current) => ({ ...current, [key]: event.target.value })) }} />
                      <button type="button" className="btn btn-secondary shrink-0" disabled={save.isPending} onClick={() => { const value = (customAllergies[key] ?? '').trim().toLowerCase(); if (value && !person.allergies.includes(value)) updateMember(key, { allergies: [...person.allergies, value] }); setCustomAllergies((current) => ({ ...current, [key]: '' })) }}>Add</button>
                    </div>
                    {person.allergies.length > 0 && (
                      <label className="mt-3 flex items-start gap-2 text-sm">
                        <input type="checkbox" checked={person.block_household_plan} disabled={save.isPending} onChange={(event) => updateMember(key, { block_household_plan: event.target.checked })} />
                        <span><strong>Keep out of all family meals</strong><span className="muted block text-xs">Off: unsafe meals show a bold named alert and swap note. On: hard-blocks those meals for everyone.</span></span>
                      </label>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
          <label className="block text-sm font-medium">Kitchen-wide allergies <span className="muted font-normal">(optional)</span><input className="input mt-1" placeholder="comma-separated" value={kitchenAllergies} disabled={save.isPending} onChange={(event) => { markAllergyChoiceTouched(); setKitchenAllergies(event.target.value) }} /></label>
        </div>
      </SmoothDisclosure>

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" disabled={save.isPending} onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={allergyChoice === null || save.isPending || peopleQuery.isPending} onClick={() => { if (allergyChoice !== null) save.mutate(allergyChoice === 'none') }}>
          Next: Dinner Tastes<ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </OnboardingStepFooter>
    </section>
  )
}
