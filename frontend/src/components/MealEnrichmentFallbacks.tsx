import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api, errorMessage } from '../api/client'

export function MealEnrichmentFallbacks({ mealId }: { mealId: string }) {
  const queryClient = useQueryClient()
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pastedText, setPastedText] = useState('')

  const enrich = useMutation({
    mutationFn: async (body: { pasted_text?: string; title_only: boolean }) => {
      const { error } = await api.POST('/api/v1/meals/{meal_id}/enrich', {
        params: { path: { meal_id: mealId } },
        body,
      })
      if (error) throw new Error(errorMessage(error))
    },
    onSuccess: async () => {
      setPasteOpen(false)
      setPastedText('')
      await queryClient.invalidateQueries({ queryKey: ['meals'] })
      await queryClient.invalidateQueries({ queryKey: ['meal', mealId] })
    },
  })

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setPasteOpen((open) => !open)}
        >
          Paste Recipe Text
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={enrich.isPending}
          onClick={() => enrich.mutate({ title_only: true })}
        >
          Enrich from Title
        </button>
      </div>
      {pasteOpen && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (pastedText.trim()) enrich.mutate({ pasted_text: pastedText.trim(), title_only: false })
          }}
        >
          <textarea
            className="input min-h-28"
            aria-label="Paste recipe text"
            placeholder="Paste the recipe ingredients and instructions here…"
            value={pastedText}
            onChange={(event) => setPastedText(event.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={enrich.isPending || !pastedText.trim()}
          >
            Enrich Pasted Recipe
          </button>
        </form>
      )}
      {enrich.error && (
        <p role="alert" className="error-banner">
          {enrich.error.message}
        </p>
      )}
    </div>
  )
}
