import type { LucideIcon } from 'lucide-react'
import { Beef, Drumstick, Fish, Leaf, UtensilsCrossed } from 'lucide-react'

import type { Schemas } from '../api/client'

export type MealTags = Schemas['MealTags']

export interface MealVisual {
  kind: 'poultry' | 'beef' | 'fish' | 'plant' | 'fallback'
  Icon: LucideIcon
  plateClass: string
}

const VISUALS = {
  poultry: { kind: 'poultry', Icon: Drumstick, plateClass: 'meal-plate-saffron' },
  beef: { kind: 'beef', Icon: Beef, plateClass: 'meal-plate-paprika' },
  fish: { kind: 'fish', Icon: Fish, plateClass: 'meal-plate-sea-glass' },
  plant: { kind: 'plant', Icon: Leaf, plateClass: 'meal-plate-sage' },
  fallback: { kind: 'fallback', Icon: UtensilsCrossed, plateClass: 'meal-plate-oat' },
} satisfies Record<MealVisual['kind'], MealVisual>

function tagValues(tags: MealTags | undefined, key: 'proteins' | 'cuisines' | 'cooking_methods'): string[] {
  const value = tags?.[key]
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function mealVisual(tags: MealTags | undefined): MealVisual {
  const values = [...tagValues(tags, 'proteins'), ...tagValues(tags, 'cuisines')].map((value) => value.toLowerCase())
  const has = (...needles: string[]) => values.some((value) => needles.some((needle) => value.includes(needle)))

  if (has('chicken', 'turkey')) return VISUALS.poultry
  if (has('beef', 'pork', 'steak', 'bacon', 'ham')) return VISUALS.beef
  if (has('fish', 'salmon', 'shrimp', 'cod', 'tuna')) return VISUALS.fish
  if (has('vegetarian', 'tofu', 'bean', 'lentil', 'veggie')) return VISUALS.plant
  return VISUALS.fallback
}

export function mealTagValues(tags: MealTags | undefined): string[] {
  return [...tagValues(tags, 'proteins'), ...tagValues(tags, 'cuisines'), ...tagValues(tags, 'cooking_methods')]
}

export function titleCase(value: string): string {
  return value
    .replace(/_/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}
