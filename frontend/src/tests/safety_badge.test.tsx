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

  it('renders nothing when safe with empty person_alerts', () => {
    const { container } = render(<SafetyBadge safety={safety({ status: 'safe', person_alerts: [] })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders a bold named red person allergen pill even when status is safe', async () => {
    const user = userEvent.setup()
    render(
      <SafetyBadge
        safety={safety({
          status: 'safe',
          person_alerts: [
            {
              person_id: 'p1',
              person_name: 'Emma',
              role: 'kid',
              status: 'allergen_alert',
              matched_allergens: ['milk'],
              hits: [
                {
                  allergen: 'milk',
                  ingredient: 'cheddar cheese',
                  reason: 'contains milk or a milk-derived ingredient',
                  severity: 'confirmed',
                },
              ],
              block_household_plan: false,
            },
          ],
        })}
      />,
    )

    const badge = screen.getByRole('button', { name: /Emma: milk allergen/ })
    expect(badge).toHaveClass('bg-red-600')
    expect(badge).toHaveClass('font-bold')
    expect(screen.queryByText(/cheddar cheese/)).not.toBeInTheDocument()
    await user.click(badge)
    expect(screen.getByText(/cheddar cheese/)).toBeInTheDocument()
    expect(screen.getByText(/Verify labels and prep a safe portion for Emma/)).toBeInTheDocument()
  })

  it('renders an amber verify pill for person warnings', () => {
    render(
      <SafetyBadge
        safety={safety({
          status: 'safe',
          person_alerts: [
            {
              person_id: 'p1',
              person_name: 'Emma',
              role: 'kid',
              status: 'warning',
              matched_allergens: ['milk'],
              hits: [
                {
                  allergen: 'ambiguous',
                  ingredient: 'taco seasoning',
                  reason: 'packaged or composite item — verify the label for hidden allergens',
                  severity: 'warning',
                },
              ],
              block_household_plan: false,
            },
          ],
        })}
      />,
    )

    const badge = screen.getByRole('button', { name: /Emma: verify milk/ })
    expect(badge).toHaveClass('bg-amber-100')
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
