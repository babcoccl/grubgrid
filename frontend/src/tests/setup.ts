import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'

import { allowWizardDraftWrites } from '../components/onboarding/wizardDraft'

// Tests are offline: every fetch must be answered by a per-test mock.
vi.stubGlobal(
  'fetch',
  vi.fn(() => Promise.reject(new Error('Unmocked fetch call'))),
)
vi.stubGlobal('scrollTo', vi.fn())

/** jsdom has no matchMedia; this one lets tests flip the OS dark-mode preference. */
export const systemTheme = {
  dark: false,
  listeners: new Set<() => void>(),
  set(dark: boolean) {
    this.dark = dark
    this.listeners.forEach((listener) => listener())
  },
}

vi.stubGlobal('matchMedia', (query: string) => ({
  media: query,
  get matches() {
    return systemTheme.dark
  },
  addEventListener: (_: string, listener: () => void) => systemTheme.listeners.add(listener),
  removeEventListener: (_: string, listener: () => void) => systemTheme.listeners.delete(listener),
}))

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  allowWizardDraftWrites()
  document.documentElement.classList.remove('dark')
  systemTheme.dark = false
  systemTheme.listeners.clear()
  vi.mocked(fetch).mockReset()
  vi.mocked(scrollTo).mockClear()
})
