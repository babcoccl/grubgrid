import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'

import { MobileSheet } from '../components/MobileSheet'
import { SmoothDisclosure } from '../components/SmoothDisclosure'

function SheetExample() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={trigger} onClick={() => setOpen(true)}>Options</button>
      <MobileSheet open={open} title="Dinner" triggerRef={trigger} onClose={() => setOpen(false)}>
        <button>Swap</button>
        <button disabled>Unavailable</button>
      </MobileSheet>
    </>
  )
}

it('traps Tab in MobileSheet and restores scroll and trigger focus on Escape and Close', async () => {
  const user = userEvent.setup()
  render(<SheetExample />)
  const trigger = screen.getByRole('button', { name: 'Options' })
  await user.click(trigger)
  expect(screen.getByRole('dialog', { name: 'Dinner' })).toHaveAttribute('aria-modal', 'true')
  expect(screen.getByRole('heading')).toHaveFocus()
  expect(document.documentElement.style.overflow).toBe('hidden')
  const close = screen.getByRole('button', { name: 'Close Dinner' })
  const swap = screen.getByRole('button', { name: 'Swap' })
  await user.tab({ shift: true })
  expect(swap).toHaveFocus()
  await user.tab()
  expect(close).toHaveFocus()
  await user.tab({ shift: true })
  expect(swap).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
  expect(document.documentElement.style.overflow).toBe('')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(trigger)
  await user.click(screen.getByRole('button', { name: 'Close Dinner' }))
  expect(trigger).toHaveFocus()
  await waitFor(() => expect(screen.queryByText('Swap')).not.toBeInTheDocument())
})

function DisclosureExample() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>Toggle</button>
      <SmoothDisclosure open={open}><input aria-label="Draft" /></SmoothDisclosure>
    </>
  )
}

it('toggles the SmoothDisclosure grid, makes exiting content inert and unmounts on transition end', () => {
  render(<DisclosureExample />)
  const toggle = screen.getByRole('button')
  expect(screen.queryByLabelText('Draft')).not.toBeInTheDocument()
  fireEvent.click(toggle)
  const input = screen.getByLabelText('Draft')
  const grid = input.closest('.sg-accordion')!
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(grid).toHaveAttribute('data-open', 'true')
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(grid).toHaveAttribute('data-open', 'false')
  expect(input.closest('[inert]')).toBeInTheDocument()
  fireEvent.transitionEnd(input)
  expect(input).toBeInTheDocument()
  fireEvent.transitionEnd(grid)
  expect(input).not.toBeInTheDocument()
})

it('unmounts closed disclosures immediately with reduced motion', () => {
  const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
  try {
    render(<DisclosureExample />)
    const toggle = screen.getByRole('button')
    fireEvent.click(toggle)
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.queryByLabelText('Draft')).not.toBeInTheDocument()
  } finally {
    media.mockRestore()
  }
})
