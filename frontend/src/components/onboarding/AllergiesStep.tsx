import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { api, errorMessage } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { OnboardingStepFooter } from './OnboardingStepFooter'
import { readWizardDraft, updateWizardDraft } from './wizardDraft'
import { FDA_TOP_9, chipClass, commaList, personFromApi, toggleValue, unique, type WizardPerson } from './wizardUtils'

export function AllergiesStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const { session, refreshSession } = useAuth()
  const queryClient = useQueryClient()
  const householdId = session?.household.id
  const [initialDraft] = useState(() => {
    const draft = readWizardDraft(householdId)?.allergies
    return draft?.members.length ? draft : undefined
  })
  const [members, setMembers] = useState<WizardPerson[]>(initialDraft?.members ?? [])
  const [likesText, setLikesText] = useState<Record<string, string>>(initialDraft?.likesText ?? {})
  const [dislikesText, setDislikesText] = useState<Record<string, string>>(initialDraft?.dislikesText ?? {})
  const [customAllergies, setCustomAllergies] = useState<Record<string, string>>(initialDraft?.customAllergies ?? {})
  const [kitchenAllergies, setKitchenAllergies] = useState(initialDraft?.kitchenAllergies ?? (session?.household.allergies ?? []).join(', '))
  const [notes, setNotes] = useState(initialDraft?.notes ?? session?.household.dietary_notes ?? '')
  const hydrated = useRef(false)
  const latestForm = useRef({ members, likesText, dislikesText, customAllergies, kitchenAllergies, notes })

  useEffect(() => {
    latestForm.current = { members, likesText, dislikesText, customAllergies, kitchenAllergies, notes }
  }, [members, likesText, dislikesText, customAllergies, kitchenAllergies, notes])

  useEffect(() => {
    if (!initialDraft && !hydrated.current) return
    updateWizardDraft(householdId, {
      allergies: { members, likesText, dislikesText, customAllergies, kitchenAllergies, notes },
    })
  }, [householdId, initialDraft, members, likesText, dislikesText, customAllergies, kitchenAllergies, notes])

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
    const serverLikes = Object.fromEntries(active.map((person, index) => [personKey(person, index), person.likes.join(', ')]))
    const serverDislikes = Object.fromEntries(active.map((person, index) => [personKey(person, index), person.dislikes.join(', ')]))
    setMembers((current) => {
      const currentById = new Map(current.flatMap((person) => (person.id ? [[person.id, person] as const] : [])))
      return active.map((person) => {
        const local = person.id ? currentById.get(person.id) : undefined
        return local
          ? {
              ...person,
              allergies: local.allergies,
              block_household_plan: local.block_household_plan,
              likes: local.likes,
              dislikes: local.dislikes,
            }
          : person
      })
    })
    setLikesText((current) => ({ ...serverLikes, ...current }))
    setDislikesText((current) => ({ ...serverDislikes, ...current }))
    hydrated.current = true
  }, [peopleQuery.data, initialDraft])

  function personKey(person: WizardPerson, index = 0) {
    return person.id ?? `new-${index}-${person.name}`
  }

  const updateMember = (key: string, patch: Partial<WizardPerson>) =>
    setMembers((current) => current.map((person, index) => (personKey(person, index) === key ? { ...person, ...patch } : person)))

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
          likes: commaList(likesText[key] ?? person.likes.join(', ')),
          dislikes: commaList(dislikesText[key] ?? person.dislikes.join(', ')),
          clear_linked_user: false,
        },
      })
      if (error) throw new Error(errorMessage(error))
    }
  }

  const save = useMutation({
    mutationFn: async (none: boolean) => {
      const submittedCustomAllergyInputs = Object.fromEntries(members.map((person, index) => [personKey(person, index), customAllergies[personKey(person, index)] ?? '']))
      const submittedKitchenAllergies = kitchenAllergies
      await savePeople(none)
      const { error } = await api.PATCH('/api/v1/households/current', {
        body: {
          allergies: none ? [] : commaList(kitchenAllergies),
          dietary_notes: notes || null,
          confirm_allergies: true,
        },
      })
      if (error) throw new Error(errorMessage(error))
      return { submittedCustomAllergyInputs, submittedKitchenAllergies }
    },
    onSuccess: async (submitted, none) => {
      const current = latestForm.current
      const savedMembers = current.members.map((person, index) => {
        const key = personKey(person, index)
        const pendingCustomAllergies = commaList(submitted.submittedCustomAllergyInputs[key] ?? '')
        return {
          ...person,
          allergies: none ? [] : unique([...person.allergies, ...pendingCustomAllergies]),
          block_household_plan: none ? false : person.block_household_plan,
        }
      })
      const nextCustomAllergies = { ...current.customAllergies }
      for (const [key, submittedValue] of Object.entries(submitted.submittedCustomAllergyInputs)) {
        if ((nextCustomAllergies[key] ?? '') === submittedValue) nextCustomAllergies[key] = ''
      }
      const nextKitchenAllergies = none && current.kitchenAllergies === submitted.submittedKitchenAllergies ? '' : current.kitchenAllergies
      setMembers(savedMembers)
      setCustomAllergies(nextCustomAllergies)
      if (none) setKitchenAllergies(nextKitchenAllergies)
      updateWizardDraft(householdId, {
        allergies: {
          members: savedMembers,
          likesText: current.likesText,
          dislikesText: current.dislikesText,
          customAllergies: nextCustomAllergies,
          kitchenAllergies: nextKitchenAllergies,
          notes: current.notes,
        },
      })
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['household-people'] })])
      onDone()
    },
  })

  return (
    <section className="card space-y-5 pb-2" aria-labelledby="allergies-step-heading">
      <div>
        <div className="mb-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">Required</div>
        <h2 id="allergies-step-heading" className="font-semibold">Allergies and Likes</h2>
        <p className="muted mt-1 text-sm">Allergies are checked on every meal. Likes and dislikes help tailor your week.</p>
        {initialDraft != null && members.length > 0 && (
          <p className="muted mt-1 text-xs">
            {members.filter((member) => member.role === 'adult' && member.name.trim()).length} adults, {members.filter((member) => member.role === 'kid' && member.name.trim()).length} kids saved
          </p>
        )}
      </div>
      {peopleQuery.error && <p role="alert" className="error-banner">Could not load family members: {peopleQuery.error.message}</p>}
      <button type="button" className="btn btn-primary min-h-11 w-full sm:w-auto" disabled={save.isPending || peopleQuery.isPending} onClick={() => save.mutate(true)}>
        <Check className="size-4" aria-hidden="true" />No known allergies
      </button>
      <p className="muted text-xs">No allergies? Tap to skip ahead, or add Likes &amp; Dislikes below and click Save &amp; Confirm Allergies.</p>
      <div className="relative flex items-center gap-3" aria-hidden="true"><span className="h-px flex-1 bg-stone-200 dark:bg-stone-700" /><span className="muted text-xs">or personalize each person</span><span className="h-px flex-1 bg-stone-200 dark:bg-stone-700" /></div>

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
                    <button key={allergen} type="button" aria-label={`${person.name} allergy ${allergen}`} aria-pressed={person.allergies.includes(allergen)} className={chipClass(person.allergies.includes(allergen))} onClick={() => updateMember(key, { allergies: toggleValue(person.allergies, allergen) })}>{allergen}</button>
                  ))}
                  {person.allergies.filter((allergen) => !FDA_TOP_9.includes(allergen)).map((allergen) => (
                    <button key={allergen} type="button" aria-pressed={true} className={chipClass(true)} onClick={() => updateMember(key, { allergies: person.allergies.filter((item) => item !== allergen) })}>{allergen}</button>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input className="input" placeholder="Custom allergen…" aria-label={`Custom allergen for ${person.name}`} value={customAllergies[key] ?? ''} onChange={(event) => setCustomAllergies((current) => ({ ...current, [key]: event.target.value }))} />
                  <button type="button" className="btn btn-secondary shrink-0" onClick={() => { const value = (customAllergies[key] ?? '').trim().toLowerCase(); if (value && !person.allergies.includes(value)) updateMember(key, { allergies: [...person.allergies, value] }); setCustomAllergies((current) => ({ ...current, [key]: '' })) }}>Add</button>
                </div>
                {person.allergies.length > 0 && (
                  <label className="mt-3 flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={person.block_household_plan} onChange={(event) => updateMember(key, { block_household_plan: event.target.checked })} />
                    <span><strong>Keep out of all family meals</strong><span className="muted block text-xs">Off: unsafe meals show a bold named alert and swap note. On: hard-blocks those meals for everyone.</span></span>
                  </label>
                )}
              </div>
              <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50/60 p-3 dark:border-stone-800 dark:bg-stone-950/30">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-600 dark:text-stone-400">Likes &amp; Dislikes <span className="font-normal normal-case">(optional)</span></h4>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium">Likes<input className="input mt-1" placeholder="tacos, salmon" value={likesText[key] ?? ''} onChange={(event) => setLikesText((current) => ({ ...current, [key]: event.target.value }))} /></label>
                  <label className="text-sm font-medium">Dislikes<input className="input mt-1" placeholder="mushrooms, onions" value={dislikesText[key] ?? ''} onChange={(event) => setDislikesText((current) => ({ ...current, [key]: event.target.value }))} /></label>
                </div>
              </div>
            </article>
          )
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Kitchen-wide allergies <span className="muted font-normal">(optional)</span><input className="input mt-1" placeholder="comma-separated" value={kitchenAllergies} onChange={(event) => setKitchenAllergies(event.target.value)} /></label>
        <label className="text-sm font-medium">Kitchen-wide dietary note <span className="muted font-normal">(optional)</span><input className="input mt-1" placeholder="e.g. vegetarian Mondays" value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      </div>

      {save.error && <p role="alert" className="error-banner">{save.error.message}</p>}
      <OnboardingStepFooter>
        <button type="button" className="btn btn-secondary min-h-11" onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={save.isPending || peopleQuery.isPending} onClick={() => save.mutate(false)}>Save & Confirm Allergies<ArrowRight className="size-4" aria-hidden="true" /></button>
      </OnboardingStepFooter>
    </section>
  )
}
