import { useMutation, useQuery } from '@tanstack/react-query'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { useState } from 'react'

import { api, errorMessage, type Schemas } from '../api/client'

type Rating = Schemas['MealFeedbackCreateRequest']['rating']
type PersonReaction = NonNullable<Schemas['MealFeedbackCreateRequest']['person_reactions']>[number]

const PERSON_REACTIONS = [
  { value: 'loved', label: 'Loved' },
  { value: 'ok', label: 'OK' },
  { value: 'skipped', label: 'Skipped' },
] as const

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
  variant = 'full',
}: {
  mealId: string
  slotId?: string
  latestRating?: string | null
  onSaved?: (result: Schemas['MealFeedbackCreateResponse']) => void
  variant?: 'full' | 'compact'
}) {
  const [noteOpen, setNoteOpen] = useState(false)
  const [notes, setNotes] = useState('')
  const [saved, setSaved] = useState<string | null>(latestRating ?? null)
  const [blocked, setBlocked] = useState(false)
  const [reactions, setReactions] = useState<Record<string, PersonReaction['reaction']>>({})

  const people = useQuery({
    queryKey: ['household-people'],
    queryFn: async () => (await api.GET('/api/v1/households/people')).data ?? [],
    enabled: variant === 'full',
  })
  const activePeople = (people.data ?? []).filter((person) => person.is_active)

  const toggleReaction = (personId: string, reaction: PersonReaction['reaction']) =>
    setReactions((current) => {
      const next = { ...current }
      if (next[personId] === reaction) delete next[personId]
      else next[personId] = reaction
      return next
    })

  const submit = useMutation({
    mutationFn: async (rating: Rating) => {
      const body: Schemas['MealFeedbackCreateRequest'] = {
        rating,
        notes: notes.trim() || null,
        meal_plan_slot_id: slotId ?? null,
        person_reactions: Object.entries(reactions).map(([person_id, reaction]) => ({
          person_id,
          reaction,
        })),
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

  const thumbsUp = saved === 'loved'
  const thumbsDown = saved === 'skip_for_now' || saved === 'never_again'
  const pressedIcon = `size-4 fill-current ${submit.isSuccess ? 'sg-icon-pop' : ''}`

  return (
    <div className="space-y-1.5" aria-label="Meal feedback">
      {variant === 'compact' ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-label="Thumbs up"
            title="Loved it"
            aria-pressed={thumbsUp}
            className={`inline-flex min-h-10 min-w-10 items-center justify-center rounded-full transition-colors ${
              thumbsUp
                ? 'bg-emerald-600 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-700/60 dark:text-stone-200 dark:hover:bg-stone-700'
            }`}
            disabled={submit.isPending}
            onClick={() => submit.mutate('loved')}
          >
            <ThumbsUp className={thumbsUp ? pressedIcon : 'size-4'} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Thumbs down"
            title="Skip next time"
            aria-pressed={thumbsDown}
            className={`inline-flex min-h-10 min-w-10 items-center justify-center rounded-full transition-colors ${
              thumbsDown
                ? saved === 'never_again'
                  ? 'bg-red-600 text-white'
                  : 'bg-amber-500 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-700/60 dark:text-stone-200 dark:hover:bg-stone-700'
            }`}
            disabled={submit.isPending}
            onClick={() => submit.mutate('skip_for_now')}
          >
            <ThumbsDown className={thumbsDown ? pressedIcon : 'size-4'} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="muted px-1 text-xs underline"
            aria-expanded={noteOpen}
            onClick={() => setNoteOpen((value) => !value)}
          >
            Add note
          </button>
          {saved === 'skip_for_now' && !blocked && (
            <button
              type="button"
              className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
              disabled={submit.isPending}
              onClick={() => submit.mutate('never_again')}
            >
              Block forever
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {RATINGS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={saved === value}
              className={`min-h-8 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                saved === value
                  ? value === 'never_again'
                    ? 'bg-red-600 text-white'
                    : 'bg-emerald-600 text-white'
                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-700/60 dark:text-stone-200 dark:hover:bg-stone-700'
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
      )}
      {variant === 'full' && activePeople.length > 0 && (
        <div className="space-y-1" aria-label="Per-person reactions (optional)">
          {activePeople.map((person) => (
            <div key={person.id} className="flex flex-wrap items-center gap-1.5">
              <span className="muted w-16 shrink-0 text-xs font-medium">{person.name}</span>
              {PERSON_REACTIONS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={reactions[person.id] === value}
                  className={`min-h-8 rounded-full px-2 py-0.5 text-xs font-medium transition-colors ${
                    reactions[person.id] === value
                      ? 'bg-emerald-600 text-white'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-700/60 dark:text-stone-200 dark:hover:bg-stone-700'
                  }`}
                  disabled={submit.isPending}
                  onClick={() => toggleReaction(person.id, value)}
                >
                  {label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {noteOpen && (
        <input
          className="input w-full text-base sm:text-sm"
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
