import { render, screen } from '@testing-library/react'

import { CategoryBadge, CategoryIcon } from '../components/CategoryBadge'
import { StoreEmblem } from '../components/StoreEmblem'
import { CATEGORY_ORDER, categoryLabel, getCategoryMeta } from '../lib/categories'

describe('StoreEmblem', () => {
  const slugs = ['hannaford', 'aldi', 'trader_joes', 'costco', 'market_basket', 'shaws', 'target', 'walmart']

  it('renders inline svg (never img) for all 8 known chain slugs', () => {
    for (const slug of slugs) {
      const { container, unmount } = render(<StoreEmblem slug={slug} name={slug} />)
      const svg = container.querySelector('svg')
      expect(svg).not.toBeNull()
      expect(svg).toHaveAttribute('data-store-emblem', slug)
      expect(svg).toHaveAttribute('aria-hidden', 'true')
      expect(container.querySelector('img')).toBeNull()
      unmount()
    }
  })

  it('renders a deterministic initials fallback for custom stores', () => {
    const { container } = render(<StoreEmblem name="Whole Foods" />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('data-store-emblem', 'custom')
    expect(svg?.textContent).toBe('WF')
  })

  it('derives two-letter initials for single-word custom stores', () => {
    const { container } = render(<StoreEmblem name="BJs" />)
    expect(container.querySelector('svg')?.textContent).toBe('BJ')
  })
})

describe('categories', () => {
  it('provides Title Case labels for all 8 canonical keys', () => {
    const expected: Record<string, string> = {
      produce: 'Produce',
      meat: 'Meat & Seafood',
      dairy: 'Dairy & Eggs',
      bakery: 'Bakery',
      frozen: 'Frozen',
      pantry: 'Pantry',
      household: 'Household',
      other: 'Other',
    }
    expect(CATEGORY_ORDER).toHaveLength(8)
    for (const key of CATEGORY_ORDER) {
      expect(categoryLabel(key)).toBe(expected[key])
    }
  })

  it('falls back safely for unknown categories', () => {
    expect(categoryLabel('')).toBe('Other')
    expect(getCategoryMeta('nope').label).toBe('Other')
  })

  it('CategoryBadge and CategoryIcon render without crashing', () => {
    render(
      <>
        <CategoryBadge category="produce" size="sm" />
        <CategoryIcon category="meat" />
      </>,
    )
    expect(screen.getByText('Produce')).toBeInTheDocument()
  })
})
