import type { ExtensionSettings } from './types'

export const DEFAULT_API_BASE_URL = 'https://api.suppergrid.com'

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(['apiBaseUrl', 'token'])
  return {
    apiBaseUrl:
      typeof stored.apiBaseUrl === 'string' && stored.apiBaseUrl.trim()
        ? stored.apiBaseUrl
        : DEFAULT_API_BASE_URL,
    token: typeof stored.token === 'string' ? stored.token : '',
  }
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({
    apiBaseUrl: settings.apiBaseUrl.trim() || DEFAULT_API_BASE_URL,
    token: settings.token.trim(),
  })
}
