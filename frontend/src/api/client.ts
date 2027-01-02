import createClient from 'openapi-fetch'

import type { components, paths } from './schema'

export type Schemas = components['schemas']

const baseUrl =
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')

export const api = createClient<paths>({ baseUrl, credentials: 'include' })

// These endpoints answer 401 as part of normal signed-out and wrong-password flows.
const AUTH_PATHS = ['/api/v1/auth/me', '/api/v1/auth/login', '/api/v1/auth/register', '/api/v1/auth/logout']
let onUnauthorized: (() => void) | null = null

/** Registers what to do when a protected endpoint reports that the session is no longer valid. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

api.use({
  onResponse({ response, schemaPath }) {
    if (response.status === 401 && !AUTH_PATHS.includes(schemaPath)) onUnauthorized?.()
  },
})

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
