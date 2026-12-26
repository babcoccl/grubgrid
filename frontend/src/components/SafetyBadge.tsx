import { ShieldAlert, AlertTriangle } from 'lucide-react'
import { useState } from 'react'

import type { Schemas } from '../api/client'

type SafetyAssessment = Schemas['AllergenAssessment']
type PersonAlert = NonNullable<SafetyAssessment['person_alerts']>[number]

function PersonAlertPill({ alert }: { alert: PersonAlert }) {
  const [open, setOpen] = useState(false)
  const isAlert = alert.status === 'allergen_alert'
  const matched = alert.matched_allergens.join(', ')
  const label = isAlert
    ? `${alert.person_name}: ${matched} allergen`
    : `${alert.person_name}: verify ${matched === 'ambiguous' ? 'ingredients' : matched}`
  const buttonClass = isAlert
    ? 'border-red-500 bg-red-600 text-white dark:border-red-500 dark:bg-red-700 dark:text-white font-bold'
    : 'border-amber-400 bg-amber-100 text-amber-950 font-semibold dark:border-amber-500/80 dark:bg-amber-900/60 dark:text-amber-100'
  const detailClass = isAlert
    ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
    : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200'

  return (
    <div className="inline-flex max-w-full flex-col items-start gap-1.5">
      <button
        type="button"
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${buttonClass}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <AlertTriangle className="size-3" aria-hidden="true" />
        {label}
      </button>
      {open && alert.hits.length > 0 && (
        <div className={`block max-w-72 rounded-xl border px-2.5 py-2 text-left text-xs shadow-sm ${detailClass}`}>
          <span className="sr-only">Allergen safety details for {alert.person_name}</span>
          <ul className="space-y-1">
            {alert.hits.map((hit, index) => (
              <li key={`${hit.ingredient}-${hit.allergen}-${index}`}>
                <span className="font-medium">{hit.ingredient}</span> — {hit.allergen}: {hit.reason}
              </li>
            ))}
          </ul>
          {isAlert && (
            <p className="mt-1.5 font-semibold">
              Verify labels and prep a safe portion for {alert.person_name}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export function SafetyBadge({
  safety,
}: {
  safety: SafetyAssessment | null | undefined
}) {
  const [open, setOpen] = useState(false)
  const personAlerts = safety?.person_alerts ?? []
  if (!safety) return null
  if (safety.status === 'safe' && personAlerts.length === 0) return null

  const blocked = safety.status === 'blocked_allergen'
  const showHouseholdBadge = safety.status !== 'safe'
  const label = blocked ? 'Allergen conflict' : 'Verify label'
  const Icon = blocked ? AlertTriangle : ShieldAlert
  const buttonClass = blocked
    ? 'border-red-200 bg-red-100 text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
    : 'border-amber-200 bg-amber-100 text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
  const detailClass = blocked
    ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
    : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200'

  return (
    <div className="inline-flex max-w-full flex-wrap items-start gap-1.5">
      {showHouseholdBadge && (
        <button
          type="button"
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${buttonClass}`}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Icon className="size-3" aria-hidden="true" />
          {label}
        </button>
      )}
      {showHouseholdBadge && open && safety.hits.length > 0 && (
        <div className="order-last basis-full">
          <div className={`max-w-72 rounded-xl border px-2.5 py-2 text-left text-xs shadow-sm ${detailClass}`}>
            <span className="sr-only">Allergen safety details</span>
            <ul className="space-y-1">
              {safety.hits.map((hit, index) => (
                <li key={`${hit.ingredient}-${hit.allergen}-${index}`}>
                  <span className="font-medium">{hit.ingredient}</span> — {hit.reason}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {personAlerts.map((alert) => (
        <PersonAlertPill key={`${alert.person_id}-${alert.status}`} alert={alert} />
      ))}
    </div>
  )
}
