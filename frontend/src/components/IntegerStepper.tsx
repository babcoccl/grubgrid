import { useState } from 'react'

export function IntegerStepper({
  id,
  label,
  ariaLabel,
  value,
  min,
  max,
  onChange,
  onDraftValidChange,
  compact = false,
  hint,
}: {
  id: string
  label: string
  ariaLabel?: string
  value: number
  min: number
  max: number
  onChange: (nextValue: number) => void
  onDraftValidChange?: (valid: boolean) => void
  compact?: boolean
  hint?: string
}) {
  const [draft, setDraft] = useState(String(value))
  const [syncedValue, setSyncedValue] = useState(value)
  const [showError, setShowError] = useState(false)
  if (syncedValue !== value) {
    setSyncedValue(value)
    setDraft(String(value))
    setShowError(false)
  }
  const errorId = `${id}-error`
  const accessibleLabel = ariaLabel ?? label

  const parseDraft = (nextDraft: string) => {
    if (!/^\d+$/.test(nextDraft)) return null
    const parsed = Number(nextDraft)
    return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null
  }

  const commitDraft = (nextDraft: string) => {
    setDraft(nextDraft)
    if (!nextDraft.trim()) {
      setShowError(false)
      onDraftValidChange?.(false)
      return
    }
    const parsed = parseDraft(nextDraft)
    if (parsed === null) {
      setShowError(true)
      onDraftValidChange?.(false)
      return
    }
    setShowError(false)
    onDraftValidChange?.(true)
    if (parsed !== value) onChange(parsed)
  }

  const step = (delta: number) => {
    const next = Math.max(min, Math.min(max, value + delta))
    setDraft(String(next))
    setShowError(false)
    onDraftValidChange?.(true)
    if (next !== value) onChange(next)
  }

  const inputSize = compact ? 'h-11 w-16 px-2 text-base sm:text-sm' : 'min-h-11 w-20 px-3'

  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          className="btn btn-secondary min-h-11 min-w-11 px-3 text-lg"
          aria-label={`Decrease ${accessibleLabel}`}
          disabled={value <= min}
          onClick={() => step(-1)}
        >
          −
        </button>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label={accessibleLabel}
          aria-invalid={showError}
          aria-describedby={showError || hint ? errorId : undefined}
          className={`input text-center ${inputSize}`}
          value={draft}
          onChange={(event) => commitDraft(event.target.value)}
          onBlur={() => {
            if (!draft.trim()) {
              setDraft(String(value))
              setShowError(false)
              onDraftValidChange?.(true)
              return
            }
            const parsed = parseDraft(draft)
            if (parsed !== null) {
              setDraft(String(parsed))
              setShowError(false)
              onDraftValidChange?.(true)
              if (parsed !== value) onChange(parsed)
            }
          }}
        />
        <button
          type="button"
          className="btn btn-secondary min-h-11 min-w-11 px-3 text-lg"
          aria-label={`Increase ${accessibleLabel}`}
          disabled={value >= max}
          onClick={() => step(1)}
        >
          +
        </button>
      </div>
      {showError ? (
        <p id={errorId} role="alert" className="mt-1 text-sm text-red-700 dark:text-red-300">
          Enter a whole number from {min} to {max}.
        </p>
      ) : hint ? (
        <p id={errorId} className="muted mt-1 text-xs">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
