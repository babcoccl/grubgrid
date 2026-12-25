import { extractRecipeFromDocument } from '../extractors/jsonLd'

function documentWithJsonLd(jsonLd: unknown[] | string[], bodyText = 'Page text'): Document {
  const scripts = jsonLd
    .map((value) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      return `<script type="application/ld+json">${text}</script>`
    })
    .join('')
  return new DOMParser().parseFromString(
    `<html><head><title>Test Page</title>${scripts}</head><body>${bodyText}</body></html>`,
    'text/html',
  )
}

describe('JSON-LD recipe extractor', () => {
  it('extracts a top-level Recipe', () => {
    const doc = documentWithJsonLd([{ '@type': 'Recipe', name: 'Chicken Soup' }])
    expect(extractRecipeFromDocument(doc).json_ld_recipe).toMatchObject({ name: 'Chicken Soup' })
  })

  it('extracts a Recipe nested in an @graph array', () => {
    const doc = documentWithJsonLd([
      {
        '@graph': [
          { '@type': 'WebPage', name: 'Not food' },
          { '@type': 'Recipe', name: 'Rice Bowls' },
        ],
      },
    ])
    expect(extractRecipeFromDocument(doc).json_ld_recipe).toMatchObject({ name: 'Rice Bowls' })
  })

  it('extracts multi-type ["Recipe", "Article"] objects', () => {
    const doc = documentWithJsonLd([{ '@type': ['Article', 'Recipe'], name: 'Multi Type Meal' }])
    expect(extractRecipeFromDocument(doc).json_ld_recipe).toMatchObject({ name: 'Multi Type Meal' })
  })

  it('preserves nested HowToSection instructions for the backend parser', () => {
    const doc = documentWithJsonLd([
      {
        '@type': 'Recipe',
        name: 'Layered Lasagna',
        recipeInstructions: [
          {
            '@type': 'HowToSection',
            name: 'Bake',
            itemListElement: [{ '@type': 'HowToStep', text: 'Bake 45 minutes.' }],
          },
        ],
      },
    ])
    const recipe = extractRecipeFromDocument(doc).json_ld_recipe
    expect(recipe?.recipeInstructions).toEqual([
      expect.objectContaining({ '@type': 'HowToSection' }),
    ])
  })

  it('handles malformed JSON-LD gracefully and scans sibling scripts', () => {
    const doc = documentWithJsonLd(['{not-json', { '@type': 'Recipe', name: 'Valid Recipe' }])
    expect(extractRecipeFromDocument(doc).json_ld_recipe).toMatchObject({ name: 'Valid Recipe' })
  })

  it('returns null on non-recipe pages', () => {
    const doc = documentWithJsonLd([{ '@type': 'Article', name: 'News' }])
    expect(extractRecipeFromDocument(doc).json_ld_recipe).toBeNull()
  })

  it('uses clean visible text as fallback when no recipe exists', () => {
    const doc = documentWithJsonLd([], '  Pancakes\n\n  1 cup flour   2 eggs  ')
    const result = extractRecipeFromDocument(doc)
    expect(result.json_ld_recipe).toBeNull()
    expect(result.extracted_text).toBe('Pancakes 1 cup flour 2 eggs')
    expect(result.page_title).toBe('Test Page')
  })

  it('keeps visible text beside sparse recipe metadata', () => {
    const doc = documentWithJsonLd(
      [{ '@type': 'Recipe', name: 'Sparse Soup' }],
      'Sparse Soup 1 onion 2 cups broth Simmer gently.',
    )
    const result = extractRecipeFromDocument(doc)
    expect(result.json_ld_recipe).toMatchObject({ name: 'Sparse Soup' })
    expect(result.extracted_text).toBe('Sparse Soup 1 onion 2 cups broth Simmer gently.')
  })
})
