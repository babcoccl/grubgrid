import type { ReactNode } from 'react'

type EmblemSize = 'xs' | 'sm' | 'md' | 'lg'

const SIZE_CLASSES: Record<EmblemSize, string> = {
  xs: 'size-5 text-[8px]',
  sm: 'size-6 text-[9px]',
  md: 'size-9 text-[13px]',
  lg: 'size-11 text-[15px]',
}

function normalizeSlug(slug?: string | null): string {
  return (slug ?? 'custom').trim().toLowerCase().replace(/[\s-]+/g, '_') || 'custom'
}

/* Locally authored geometric emblems in brand-inspired palettes.
   100% inline SVG — no external images, no trademarked artwork. */
const EMBLEM_ART: Record<string, ReactNode> = {
  hannaford: (
    <>
      <rect width="36" height="36" rx="8" fill="#B91C1C" />
      <path d="M36 36 L36 22 Q22 36 8 36 Z" fill="#15803D" />
      <text x="18" y="20" textAnchor="middle" fill="#fff" fontWeight="700" fontSize="15" fontFamily="inherit" dominantBaseline="middle">H</text>
    </>
  ),
  aldi: (
    <>
      <rect width="36" height="36" rx="8" fill="#1D4ED8" />
      <rect x="3.5" y="3.5" width="29" height="29" rx="5.5" fill="none" stroke="#F59E0B" strokeWidth="2" />
      <rect x="6.5" y="6.5" width="23" height="23" rx="4" fill="none" stroke="#EA580C" strokeWidth="1" />
      <text x="18" y="20" textAnchor="middle" fill="#fff" fontWeight="700" fontSize="15" fontFamily="inherit" dominantBaseline="middle">A</text>
    </>
  ),
  trader_joes: (
    <>
      <rect width="36" height="36" rx="8" fill="#991B1B" />
      <rect x="4" y="4" width="28" height="28" rx="5" fill="none" stroke="#FDE8C4" strokeWidth="1.2" strokeDasharray="2.5 2" />
      <text x="18" y="20" textAnchor="middle" fill="#FDE8C4" fontWeight="700" fontSize="11" fontFamily="inherit" dominantBaseline="middle">TJ</text>
    </>
  ),
  costco: (
    <>
      <rect width="36" height="36" rx="8" fill="#fff" />
      <path d="M8 0 H28 A8 8 0 0 1 36 8 V12 H0 V8 A8 8 0 0 1 8 0 Z" fill="#DC2626" />
      <path d="M0 28 H36 V28 A8 8 0 0 1 28 36 H8 A8 8 0 0 1 0 28 Z" fill="#1E3A8A" />
      <text x="18" y="21" textAnchor="middle" fill="#1E3A8A" fontWeight="700" fontSize="14" fontFamily="inherit" dominantBaseline="middle">C</text>
    </>
  ),
  market_basket: (
    <>
      <rect width="36" height="36" rx="8" fill="#1E3A8A" />
      <path d="M0 6 L36 0 L36 7 L0 13 Z" fill="#DC2626" />
      <text x="18" y="23" textAnchor="middle" fill="#fff" fontWeight="700" fontSize="11" fontFamily="inherit" dominantBaseline="middle">MB</text>
    </>
  ),
  shaws: (
    <>
      <rect width="36" height="36" rx="8" fill="#DC2626" />
      <path d="M4 28 A26 26 0 0 1 32 8" fill="none" stroke="#FACC15" strokeWidth="2.5" />
      <text x="18" y="21" textAnchor="middle" fill="#fff" fontWeight="700" fontSize="15" fontFamily="inherit" dominantBaseline="middle">S</text>
    </>
  ),
  target: (
    <>
      <rect width="36" height="36" rx="8" fill="#DC2626" />
      <circle cx="18" cy="18" r="11" fill="#fff" />
      <circle cx="18" cy="18" r="7.5" fill="#DC2626" />
      <circle cx="18" cy="18" r="4" fill="#fff" />
      <circle cx="18" cy="18" r="1.8" fill="#DC2626" />
    </>
  ),
  walmart: (
    <>
      <rect width="36" height="36" rx="8" fill="#2563EB" />
      <g fill="#FACC15">
        <rect x="16.9" y="6" width="2.2" height="7.5" rx="1.1" />
        <rect x="16.9" y="22.5" width="2.2" height="7.5" rx="1.1" />
        <rect x="16.9" y="6" width="2.2" height="7.5" rx="1.1" transform="rotate(60 18 18)" />
        <rect x="16.9" y="22.5" width="2.2" height="7.5" rx="1.1" transform="rotate(60 18 18)" />
        <rect x="16.9" y="6" width="2.2" height="7.5" rx="1.1" transform="rotate(120 18 18)" />
        <rect x="16.9" y="22.5" width="2.2" height="7.5" rx="1.1" transform="rotate(120 18 18)" />
      </g>
      <circle cx="18" cy="18" r="2.4" fill="#FACC15" />
    </>
  ),
}

const FALLBACK_COLORS = ['#047857', '#0F766E', '#B45309', '#4338CA', '#BE123C', '#57534E']

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return (words[0] ?? '').slice(0, 2).toUpperCase()
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase()
}

function hashName(name: string): number {
  let h = 0
  const lower = name.toLowerCase()
  for (let i = 0; i < lower.length; i++) {
    h = (h * 31 + lower.charCodeAt(i)) >>> 0
  }
  return h
}

export function StoreEmblem({
  slug,
  name,
  size = 'sm',
  className = '',
}: {
  slug?: string | null
  name: string
  size?: EmblemSize
  className?: string
}) {
  const normalized = normalizeSlug(slug)
  const art = EMBLEM_ART[normalized]
  return (
    <svg
      viewBox="0 0 36 36"
      aria-hidden="true"
      data-store-emblem={normalized}
      className={`${SIZE_CLASSES[size]} shrink-0 select-none ${className}`}
    >
      {art ?? (
        <>
          <rect width="36" height="36" rx="8" fill={FALLBACK_COLORS[hashName(name) % FALLBACK_COLORS.length] ?? FALLBACK_COLORS[0]} />
          <text x="18" y="19.5" textAnchor="middle" fill="#fff" fontWeight="700" fontSize="12" fontFamily="inherit" dominantBaseline="middle">
            {initialsOf(name)}
          </text>
        </>
      )}
    </svg>
  )
}

export function StoreBadge({
  slug,
  name,
  size = 'md',
  className = '',
}: {
  slug?: string | null
  name: string
  size?: 'sm' | 'md'
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 font-medium text-stone-700 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-200 ${
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm'
      } ${className}`}
    >
      <StoreEmblem slug={slug} name={name} size="xs" />
      {name}
    </span>
  )
}
