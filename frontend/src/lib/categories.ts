import type { LucideIcon } from 'lucide-react'
import {
  Carrot,
  Beef,
  Milk,
  Wheat,
  Snowflake,
  Package,
  Home,
  ShoppingBasket,
} from 'lucide-react'

export const CATEGORY_ORDER = [
  'produce',
  'meat',
  'dairy',
  'bakery',
  'frozen',
  'pantry',
  'household',
  'other',
] as const

export type CategoryKey = (typeof CATEGORY_ORDER)[number]

export interface CategoryMeta {
  label: string
  Icon: LucideIcon
  badgeClass: string
  tileClass: string
}

export const CATEGORY_META: Record<CategoryKey, CategoryMeta> = {
  produce: {
    label: 'Produce',
    Icon: Carrot,
    badgeClass:
      'bg-emerald-50 text-emerald-800 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60',
    tileClass: 'bg-emerald-50 dark:bg-emerald-950/40',
  },
  meat: {
    label: 'Meat & Seafood',
    Icon: Beef,
    badgeClass:
      'bg-rose-50 text-rose-800 border-rose-200/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/60',
    tileClass: 'bg-rose-50 dark:bg-rose-950/40',
  },
  dairy: {
    label: 'Dairy & Eggs',
    Icon: Milk,
    badgeClass:
      'bg-sky-50 text-sky-800 border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/60',
    tileClass: 'bg-sky-50 dark:bg-sky-950/40',
  },
  bakery: {
    label: 'Bakery',
    Icon: Wheat,
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60',
    tileClass: 'bg-amber-50 dark:bg-amber-950/40',
  },
  frozen: {
    label: 'Frozen',
    Icon: Snowflake,
    badgeClass:
      'bg-cyan-50 text-cyan-800 border-cyan-200/80 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-900/60',
    tileClass: 'bg-cyan-50 dark:bg-cyan-950/40',
  },
  pantry: {
    label: 'Pantry',
    Icon: Package,
    badgeClass:
      'bg-orange-50 text-orange-800 border-orange-200/80 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900/60',
    tileClass: 'bg-orange-50 dark:bg-orange-950/40',
  },
  household: {
    label: 'Household',
    Icon: Home,
    badgeClass:
      'bg-violet-50 text-violet-800 border-violet-200/80 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900/60',
    tileClass: 'bg-violet-50 dark:bg-violet-950/40',
  },
  other: {
    label: 'Other',
    Icon: ShoppingBasket,
    badgeClass:
      'bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700',
    tileClass: 'bg-stone-100 dark:bg-stone-800',
  },
}

function titleCase(input: string): string {
  return input
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

export function categoryLabel(category: string): string {
  const key = category?.toLowerCase() as CategoryKey
  if (key in CATEGORY_META) return CATEGORY_META[key].label
  return category ? titleCase(category) : 'Other'
}

export function getCategoryMeta(category: string): CategoryMeta {
  const key = category?.toLowerCase() as CategoryKey
  return CATEGORY_META[key] ?? CATEGORY_META.other
}
