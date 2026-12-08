import { categoryLabel, getCategoryMeta } from '../lib/categories'

export function CategoryIcon({
  category,
  className = 'size-3.5',
}: {
  category: string
  className?: string
}) {
  const { Icon } = getCategoryMeta(category)
  return <Icon className={className} aria-hidden="true" />
}

export function CategoryBadge({
  category,
  size = 'md',
}: {
  category: string
  size?: 'sm' | 'md'
}) {
  const meta = getCategoryMeta(category)
  const sizing =
    size === 'sm'
      ? 'px-1.5 py-0.5 text-[10px] gap-1'
      : 'px-2 py-0.5 text-xs gap-1.5'
  return (
    <span
      className={`inline-flex items-center rounded-full border font-medium ${meta.badgeClass} ${sizing}`}
    >
      <CategoryIcon category={category} className={size === 'sm' ? 'size-3' : 'size-3.5'} />
      {categoryLabel(category)}
    </span>
  )
}
