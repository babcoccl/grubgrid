import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { Schemas } from '../api/client'
import { SafetyBadge } from '../components/SafetyBadge'

function safety(overrides: Partial<Schemas['AllergenAssessment']>): Schemas['AllergenAssessment'] {
  return { status: 'safe', hits: [], detected_top9: [], ...overrides }
}

describe('SafetyBadge', () => {
  it('renders nothing for safe meals', () => {
    const { container } = render(<SafetyBadge safety={safety({ status: 'safe' })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders an expandable amber Verify label badge for warnings', async () => {
    const user = userEvent.setup()
    render(
      <SafetyBadge
        safety={safety({
          status: 'warning',
          hits: [
            {
              allergen: 'ambiguous',
              ingredient: 'taco seasoning',
              reason: 'packaged or composite item — verify the label for hidden allergens',
              severity: 'warning',
            },
          ],
        })}
      />,
    )

    const badge = screen.getByRole('button', { name: /Verify label/ })
    expect(badge).toHaveClass('bg-amber-100')
    expect(screen.queryByText(/taco seasoning/)).not.toBeInTheDocument()
    await user.click(badge)
    expect(screen.getByText(/taco seasoning/)).toBeInTheDocument()
    expect(screen.getByText(/verify the label for hidden allergens/)).toBeInTheDocument()
  })

  it('renders a red Allergen conflict badge with hidden-source detail', async () => {
    const user = userEvent.setup()
    render(
      <SafetyBadge
        safety={safety({
          status: 'blocked_allergen',
          hits: [
            {
              allergen: 'wheat',
              ingredient: 'soy sauce',
              reason: 'traditional soy sauce is brewed with wheat',
              severity: 'confirmed',
            },
          ],
          detected_top9: ['wheat', 'soy'],
        })}
      />,
    )

    const badge = screen.getByRole('button', { name: /Allergen conflict/ })
    expect(badge).toHaveClass('bg-red-100')
    await user.click(badge)
    expect(screen.getAllByText(/soy sauce/).length).toBeGreaterThan(0)
    expect(screen.getByText(/brewed with wheat/)).toBeInTheDocument()
  })
})
