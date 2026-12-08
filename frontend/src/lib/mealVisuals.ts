import type { LucideIcon } from 'lucide-react'
import { Beef, Drumstick, Fish, Leaf, UtensilsCrossed } from 'lucide-react'

import type { Schemas } from '../api/client'

type MealTags = Schemas['MealTags']

export interface MealVisual {
  Icon: LucideIcon
  badgeClass: string
}

const VISUALS = {
  poultry: {
    Icon: Drumstick,
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  beef: {
    Icon: Beef,
    badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  },
  fish: {
    Icon: Fish,
    badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
  },
  plant: {
    Icon: Leaf,
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  fallback: {
    Icon: UtensilsCrossed,
    badgeClass: 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  },
} satisfies Record<string, MealVisual>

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
