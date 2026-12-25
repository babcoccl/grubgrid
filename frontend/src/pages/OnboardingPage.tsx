import { useEffect, useMemo, useState } from 'react'

import { useAuth } from '../auth/AuthContext'
import { AllergiesStep } from '../components/onboarding/AllergiesStep'
import { FavoriteMealsStep } from '../components/onboarding/FavoriteMealsStep'
import { HouseholdStep } from '../components/onboarding/HouseholdStep'
import { OnboardingLaunchScreen } from '../components/onboarding/OnboardingLaunchScreen'
import { OnboardingStepper } from '../components/onboarding/OnboardingStepper'
import { StaplesStep } from '../components/onboarding/StaplesStep'
import { StoresStep } from '../components/onboarding/StoresStep'
import { clearWizardDraft, readWizardDraft, updateWizardDraft, type WizardStepNumber } from '../components/onboarding/wizardDraft'

function clampResumeStep(step: unknown, allergiesConfirmed: boolean): WizardStepNumber {
  if (!Number.isInteger(step) || (step as number) < 1 || (step as number) > 5) return 1
  if ((step as number) > 2 && !allergiesConfirmed) return 2
  return step as WizardStepNumber
}

export function OnboardingPage() {
  const { session } = useAuth()
  const householdId = session?.household.id
  const initialDraft = useMemo(() => readWizardDraft(householdId), [householdId])
  const allergiesConfirmed = Boolean(session?.household.allergies_confirmed_at)
  const [step, setStep] = useState<WizardStepNumber>(() => clampResumeStep(initialDraft?.step, allergiesConfirmed))
  const [resumed] = useState(() => Boolean(
    initialDraft && (
      (initialDraft.step ?? 1) > 1 ||
      initialDraft.household ||
      initialDraft.allergies ||
      initialDraft.favoriteMeals ||
      initialDraft.staples ||
      initialDraft.stores
    ),
  ))
  const [launchZip, setLaunchZip] = useState<string | null>(null)

  useEffect(() => {
    if (!launchZip) updateWizardDraft(householdId, { step })
  }, [householdId, step, launchZip])

  if (!session) return null
  if (launchZip !== null) return <OnboardingLaunchScreen zip={launchZip} />

  const launch = (zip: string) => {
    clearWizardDraft(householdId)
    setLaunchZip(zip)
  }

  return (
    <div className="mx-auto max-w-3xl min-w-0">
      <h1 className="mb-1 text-2xl font-semibold">Set up {session.household.name}</h1>
      <p className="muted mb-3 text-sm">Five quick steps now save hours every week.</p>
      {resumed && (
        <p role="status" className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          Picked up where you left off.
        </p>
      )}
      <OnboardingStepper step={step} />
      {step === 1 && <HouseholdStep onDone={() => setStep(2)} />}
      {step === 2 && <AllergiesStep onBack={() => setStep(1)} onDone={() => setStep(3)} />}
      {step === 3 && <FavoriteMealsStep onBack={() => setStep(2)} onDone={() => setStep(4)} />}
      {step === 4 && <StaplesStep onBack={() => setStep(3)} onDone={() => setStep(5)} />}
      {step === 5 && <StoresStep zip={session.household.zip_code ?? ''} onBack={() => setStep(4)} onLaunch={launch} />}
    </div>
  )
}
