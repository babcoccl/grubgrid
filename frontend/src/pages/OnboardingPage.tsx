import { useState } from 'react'

import { useAuth } from '../auth/AuthContext'
import { AllergiesStep } from '../components/onboarding/AllergiesStep'
import { FavoriteMealsStep } from '../components/onboarding/FavoriteMealsStep'
import { HouseholdStep } from '../components/onboarding/HouseholdStep'
import { OnboardingLaunchScreen } from '../components/onboarding/OnboardingLaunchScreen'
import { OnboardingStepper } from '../components/onboarding/OnboardingStepper'
import { StaplesStep } from '../components/onboarding/StaplesStep'
import { StoresStep } from '../components/onboarding/StoresStep'

export function OnboardingPage() {
  const { session } = useAuth()
  const [step, setStep] = useState(1)
  const [launchZip, setLaunchZip] = useState<string | null>(null)

  if (!session) return null
  if (launchZip !== null) return <OnboardingLaunchScreen zip={launchZip} />

  return (
    <div className="mx-auto max-w-3xl min-w-0">
      <h1 className="mb-1 text-2xl font-semibold">Set up {session.household.name}</h1>
      <p className="muted mb-6 text-sm">Five quick steps now save hours every week.</p>
      <OnboardingStepper step={step} />
      {step === 1 && <HouseholdStep onDone={() => setStep(2)} />}
      {step === 2 && <AllergiesStep onBack={() => setStep(1)} onDone={() => setStep(3)} />}
      {step === 3 && <FavoriteMealsStep onBack={() => setStep(2)} onDone={() => setStep(4)} />}
      {step === 4 && <StaplesStep onBack={() => setStep(3)} onDone={() => setStep(5)} />}
      {step === 5 && <StoresStep zip={session.household.zip_code ?? ''} onBack={() => setStep(4)} onLaunch={setLaunchZip} />}
    </div>
  )
}
