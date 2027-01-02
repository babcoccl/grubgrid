import type { Schemas } from '../../api/client'
import type { MinutesByDay, WizardPerson } from './wizardUtils'

export type WizardStepNumber = 1 | 2 | 3 | 4 | 5
export type TasteSubStep = 1 | 2 | 3 | 4
export type WizardDraft = {
  step?: WizardStepNumber
  household?: {
    members: WizardPerson[]
    appliances: string[]
    dinnerDays: number[]
  }
  allergies?: {
    members: WizardPerson[]
    customAllergies: Record<string, string>
    kitchenAllergies: string
    allergyChoice?: 'none' | 'yes' | null
    showAllergies?: boolean
  }
  favoriteMeals?: {
    subStep?: TasteSubStep
    furthestSubStep?: TasteSubStep
    recipeUrlList: string[]
    recipeUrlInput: string
    manualMeals: string
    selectedBlogs: string[]
    customBlog: string
    selectedCuisines: string[]
    importedEntries?: string[]
    healthFocus?: Schemas['HouseholdOut']['health_focus']
    nutritionGoals?: string[]
    // null: untouched, so the current schedule / roster decides the default.
    quickWeeknights?: boolean | null
    enableKidForks?: boolean | null
    minutesBeforeQuick?: MinutesByDay
  }
  staples?: {
    customName: string
    tab: 'always_on_hand' | 'buy_regularly'
    selected?: string[]
    customItems: Schemas['StaplePresetOut'][]
  }
  stores?: {
    zip: string
    selectedStoreIds: string[]
    explicitCustomStores: { name: string; slug: string }[]
    customStore: string
    lastDiscoveredZip?: string
    zipHasChanged?: boolean
  }
}

const PREFIX = 'suppergrid:onboarding-draft:'
let writesBlocked = false

export function blockWizardDraftWrites() {
  writesBlocked = true
}

export function allowWizardDraftWrites() {
  writesBlocked = false
}

export function wizardDraftKey(householdId: string) {
  return `${PREFIX}${householdId}`
}

export function readWizardDraft(householdId: string | undefined): WizardDraft | null {
  if (!householdId) return null
  try {
    const raw = window.sessionStorage.getItem(wizardDraftKey(householdId))
    return raw ? (JSON.parse(raw) as WizardDraft) : null
  } catch {
    return null
  }
}

export function writeWizardDraft(householdId: string | undefined, draft: WizardDraft) {
  if (!householdId || writesBlocked) return
  try {
    window.sessionStorage.setItem(wizardDraftKey(householdId), JSON.stringify(draft))
  } catch {
    // Wizard recovery is a convenience; never block setup on storage quota/privacy mode.
  }
}

export function updateWizardDraft(householdId: string | undefined, patch: Partial<WizardDraft>) {
  if (!householdId) return
  writeWizardDraft(householdId, { ...(readWizardDraft(householdId) ?? {}), ...patch })
}

export function clearWizardDraft(householdId: string | undefined) {
  if (!householdId) return
  try {
    window.sessionStorage.removeItem(wizardDraftKey(householdId))
  } catch {
    // ignore storage failures
  }
}

export function clearAllWizardDrafts() {
  try {
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index)
      if (key?.startsWith(PREFIX)) window.sessionStorage.removeItem(key)
    }
  } catch {
    // ignore storage failures
  }
}
