import type { RecipeExtraction } from '../types'

/**
 * Keep this function self-contained: Chrome serializes it into the active tab,
 * so it cannot close over helpers from the extension bundle.
 */
export function extractRecipeFromDocument(doc?: Document): RecipeExtraction {
  const sourceDoc = doc ?? document

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  function recipeTypes(value: unknown): string[] {
    const raw = isRecord(value) ? value['@type'] : undefined
    const values = Array.isArray(raw) ? raw : [raw]
    return values
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.toLowerCase().split('/').pop() ?? item.toLowerCase())
  }

  function findRecipe(value: unknown, depth: number): Record<string, unknown> | null {
    if (depth > 10) return null
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = findRecipe(item, depth + 1)
        if (found) return found
      }
      return null
    }
    if (!isRecord(value)) return null
    if (recipeTypes(value).includes('recipe')) return value
    for (const child of Object.values(value)) {
      if (isRecord(child) || Array.isArray(child)) {
        const found = findRecipe(child, depth + 1)
        if (found) return found
      }
    }
    return null
  }

  let recipe: Record<string, unknown> | null = null
  const scripts = Array.from(sourceDoc.querySelectorAll('script[type="application/ld+json"]'))
  for (const script of scripts) {
    try {
      recipe = findRecipe(JSON.parse(script.textContent ?? ''), 0)
      if (recipe) break
    } catch {
      // Ignore malformed JSON-LD and continue scanning sibling script tags.
    }
  }

  const rawText = sourceDoc.body?.innerText || sourceDoc.body?.textContent || ''
  const cleanedText = rawText.replace(/\s+/g, ' ').trim()
  return {
    page_title: sourceDoc.title || null,
    json_ld_recipe: recipe,
    extracted_text: cleanedText ? cleanedText.slice(0, 12000) : null,
  }
}
