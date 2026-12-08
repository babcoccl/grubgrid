import type { ExtensionSettings } from './types'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
}

export async function apiFetch<T>(
  settings: ExtensionSettings,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const base = settings.apiBaseUrl.trim().replace(/\/+$/, '')
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${settings.token}`,
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (!response.ok) {
    let message = `SupperGrid API error (${response.status})`
    try {
      const payload = (await response.json()) as { detail?: unknown }
      if (typeof payload.detail === 'string') message = payload.detail
      else if (Array.isArray(payload.detail)) {
        const details = payload.detail
          .map((item) =>
            typeof item === 'object' && item !== null && 'msg' in item
              ? String((item as { msg?: unknown }).msg ?? '')
              : '',
          )
          .filter(Boolean)
        if (details.length) message = details.join('; ')
      }
    } catch {
      // Keep the status-based fallback when the error body is not JSON.
    }
    throw new ApiError(message, response.status)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
