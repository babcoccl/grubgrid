type Props = {
  integrationType?: 'none' | 'instacart_idp'
  short?: boolean
}

export function StoreCapabilityBadge({ integrationType = 'none', short = false }: Props) {
  if (integrationType === 'instacart_idp') {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
        {short ? 'Digital Cart' : 'Digital Cart Supported'}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">
      {short ? 'Manual & Saved Links' : 'Manual List + Saved Links'}
    </span>
  )
}
