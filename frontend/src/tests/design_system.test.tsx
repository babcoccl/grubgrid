import { fireEvent, render, screen } from '@testing-library/react'

import { CategoryBadge, CategoryIcon } from '../components/CategoryBadge'
import { StoreEmblem } from '../components/StoreEmblem'
import { CATEGORY_ORDER, categoryLabel, getCategoryMeta } from '../lib/categories'

describe('StoreEmblem', () => {
  it('renders a real logo image for safe http(s) logo URLs', () => {
    const { container } = render(
      <StoreEmblem name="Hannaford" logoUrl="https://logos.example.com/hannaford.png" />,
    )
    const img = container.querySelector('img')
    expect(img).toHaveAttribute('src', 'https://logos.example.com/hannaford.png')
    expect(img).toHaveAttribute('referrerPolicy', 'no-referrer')
    expect(img).toHaveAttribute('loading', 'lazy')
  })

  it('falls back to a neutral initial badge on image error', () => {
    const { container } = render(
      <StoreEmblem name="Hannaford" logoUrl="https://logos.example.com/hannaford.png" />,
    )
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    fireEvent.error(img as Element)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[data-store-emblem]')?.textContent).toBe('H')
    expect(container.querySelector('[data-store-emblem]')).toHaveClass('bg-stone-100')
  })

  it('falls back to initials when logoUrl is null or unsafe', () => {
    for (const logoUrl of [null, 'javascript:alert(1)', 'data:image/svg+xml;base64,xx']) {
      const { container, unmount } = render(<StoreEmblem name="Whole Foods" logoUrl={logoUrl} />)
      expect(container.querySelector('img')).toBeNull()
      expect(container.querySelector('[data-store-emblem="custom"]')?.textContent).toBe('WF')
      unmount()
    }
  })

  it('derives two-letter initials for single-word custom stores', () => {
    const { container } = render(<StoreEmblem name="BJs" />)
    expect(container.querySelector('[data-store-emblem]')?.textContent).toBe('BJ')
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
