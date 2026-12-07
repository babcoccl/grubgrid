import createClient from 'openapi-fetch'

import type { components, paths } from './schema'

export type Schemas = components['schemas']

const baseUrl =
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')

export const api = createClient<paths>({ baseUrl, credentials: 'include' })

/** Turns a FastAPI error body ({detail: string | [{msg}]}) into a readable message. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.') {
  const detail = (error as { detail?: unknown } | undefined)?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const messages = detail.map((item: { msg?: string }) => item.msg).filter(Boolean)
    if (messages.length) return messages.join('; ')
  }
  return fallback
}
