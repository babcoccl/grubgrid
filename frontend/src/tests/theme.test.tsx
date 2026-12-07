import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { THEME_STORAGE_KEY, ThemeProvider } from '../theme/ThemeProvider'
import { ThemeToggle } from '../theme/ThemeToggle'
import { systemTheme } from './setup'

const renderToggle = () =>
  render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  )
const isDark = () => document.documentElement.classList.contains('dark')
const button = (name: string) => screen.getByRole('button', { name: `${name} theme` })

describe('theme switcher', () => {
  it('defaults to system and follows the OS preference live', () => {
    renderToggle()
    expect(button('System')).toHaveAttribute('aria-pressed', 'true')
    expect(isDark()).toBe(false)

    act(() => systemTheme.set(true))
    expect(isDark()).toBe(true)
  })

  it('switches between light and dark and persists the choice', async () => {
    const user = userEvent.setup()
    renderToggle()

    await user.click(button('Dark'))
    expect(isDark()).toBe(true)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(button('Dark')).toHaveAttribute('aria-pressed', 'true')

    await user.click(button('Light'))
    expect(isDark()).toBe(false)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('restores the persisted theme on reload and ignores the OS preference', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    const { unmount } = renderToggle()
    expect(isDark()).toBe(true)
    expect(button('Dark')).toHaveAttribute('aria-pressed', 'true')
    unmount()

    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    systemTheme.dark = true
    renderToggle()
    expect(isDark()).toBe(false)
  })

  it('returns to the OS preference when System is chosen again', async () => {
    const user = userEvent.setup()
    systemTheme.dark = true
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    renderToggle()
    expect(isDark()).toBe(false)

    await user.click(button('System'))
    expect(isDark()).toBe(true)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system')
  })
})
