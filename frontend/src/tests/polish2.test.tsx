import { fireEvent, render, screen } from '@testing-library/react'

import type { Schemas } from '../api/client'
import { MealPhoto } from '../components/MealPhoto'

const tags = (protein?: string) => ({ proteins: protein ? [protein] : [] }) as unknown as Schemas['MealTags']
const plate = () => screen.getByTestId('meal-plate')

describe('POLISH-2 illustrated plate fallback', () => {
  it.each([
    ['chicken', 'poultry'],
    ['pork', 'beef'],
    ['salmon', 'fish'],
    ['tofu', 'plant'],
    [undefined, 'fallback'],
  ])('maps %s to the %s plate', (protein, kind) => {
    render(<MealPhoto mealId="a0" tags={tags(protein)} variant="weekly" imageUrl={null} alt="Dinner" />)
    expect(plate()).toHaveAttribute('data-plate-kind', kind)
    expect(plate()).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('draws the same plate for a meal in every frame and varies by the last hex digit', () => {
    const artwork = (mealId: string, variant: 'weekly' | 'library' | 'detail') => {
      const { unmount } = render(<MealPhoto mealId={mealId} tags={tags('chicken')} variant={variant} imageUrl={null} alt="" />)
      const html = plate().outerHTML
      unmount()
      return html
    }
    expect(artwork('1b', 'library')).toBe(artwork('1b', 'weekly'))
    expect(artwork('1b', 'detail')).toBe(artwork('1b', 'weekly'))
    expect(artwork('1b', 'weekly')).toContain('data-plate-side="right"')
    expect(artwork('1a', 'weekly')).toContain('data-plate-side="left"')
  })

  it('fades a loaded photo in and keeps the reserved frame when it fails', () => {
    const onImageError = vi.fn()
    render(
      <MealPhoto
        mealId="a1"
        tags={tags('beef')}
        variant="library"
        imageUrl="/broken.jpg"
        alt="Tacos"
        imageSource="recipe_reference"
        attributionUrl="https://example.com"
        attributionLabel="example.com"
        onImageError={onImageError}
      />,
    )
    const photo = screen.getByRole('img', { name: 'Tacos' })
    expect(photo).toHaveClass('opacity-0')
    fireEvent.load(photo)
    expect(photo).toHaveClass('opacity-100')
    expect(screen.getByRole('link', { name: /Similar dish/ })).toBeInTheDocument()

    fireEvent.error(photo)
    expect(onImageError).toHaveBeenCalledOnce()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByTestId('meal-media')).toHaveClass('h-36')
    expect(plate()).toBeInTheDocument()
  })
})
