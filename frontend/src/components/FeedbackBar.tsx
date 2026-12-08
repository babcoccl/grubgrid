import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'

import { api, errorMessage, type Schemas } from '../api/client'

type Rating = Schemas['MealFeedbackCreateRequest']['rating']

const RATINGS: { value: Rating; label: string }[] = [
  { value: 'loved', label: 'Loved' },
  { value: 'ok', label: 'OK' },
  { value: 'skip_for_now', label: 'Skip' },
  { value: 'never_again', label: 'Never Again' },
]

export function FeedbackBar({
  mealId,
  slotId,
  latestRating,
  onSaved,
}: {
  mealId: string
  slotId?: string
  latestRating?: string | null
  onSaved?: (result: Schemas['MealFeedbackCreateResponse']) => void
}) {
  const [noteOpen, setNoteOpen] = useState(false)
  const [notes, setNotes] = useState('')
  const [saved, setSaved] = useState<string | null>(latestRating ?? null)
  const [blocked, setBlocked] = useState(false)

  const submit = useMutation({
    mutationFn: async (rating: Rating) => {
      const body: Schemas['MealFeedbackCreateRequest'] = {
        rating,
        notes: notes.trim() || null,
        meal_plan_slot_id: slotId ?? null,
      }
      const { data, error } = await api.POST('/api/v1/meals/{meal_id}/feedback', {
        params: { path: { meal_id: mealId } },
        body,
      })
      if (!data) throw new Error(errorMessage(error))
      return data
    },
    onSuccess: async (result) => {
      setSaved(result.feedback.rating)
      setBlocked(result.meal_status === 'blocked')
      setNotes('')
      setNoteOpen(false)
      onSaved?.(result)
    },
  })

  return (
    <div className="space-y-1.5" aria-label="Meal feedback">
      <div className="flex flex-wrap items-center gap-1.5">
        {RATINGS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={saved === value}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
              saved === value
                ? value === 'never_again'
                  ? 'bg-red-600 text-white'
                  : 'bg-emerald-600 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700'
            }`}
            disabled={submit.isPending}
            onClick={() => submit.mutate(value)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="muted px-1 text-xs underline"
          aria-expanded={noteOpen}
          onClick={() => setNoteOpen((value) => !value)}
        >
          Add note
        </button>
      </div>
      {noteOpen && (
        <input
          className="input w-full text-sm"
          placeholder="e.g., kids ate plain beef"
          aria-label="Feedback note"
          value={notes}
          maxLength={1000}
          onChange={(event) => setNotes(event.target.value)}
        />
      )}
      {blocked && <p className="text-xs font-medium text-red-600 dark:text-red-400">Blocked from future plans</p>}
      {submit.error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {submit.error.message}
        </p>
      )}
    </div>
  )
}
