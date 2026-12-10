import { useState } from 'react'

import { useOptionalAuth } from '../auth/AuthContext'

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

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) {
    const word = words[0] ?? ''
    const abbreviation = word.length <= 4 || /^[A-Z]{2}/.test(word)
    return (abbreviation ? word.slice(0, 2) : word.slice(0, 1)).toUpperCase()
  }
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase()
}

export function StoreEmblem({
  slug,
  name,
  logoUrl,
  size = 'sm',
  className = '',
  showLogo = true,
}: {
  slug?: string | null
  name: string
  logoUrl?: string | null
  size?: EmblemSize
  className?: string
  showLogo?: boolean
}) {
  const auth = useOptionalAuth()
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const normalized = normalizeSlug(slug)
  const allowLogos = auth?.session?.allow_third_party_store_logos ?? true
  const canRenderLogo =
    showLogo && allowLogos && !!logoUrl && /^https?:\/\//i.test(logoUrl) && failedUrl !== logoUrl

  if (canRenderLogo && logoUrl) {
    return (
      <img
        src={logoUrl}
        alt=""
        aria-hidden="true"
        data-store-emblem={normalized}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailedUrl(logoUrl)}
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-lg border border-stone-200 bg-white object-contain p-0.5 select-none dark:border-stone-700 ${className}`}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      data-store-emblem={normalized}
      className={`${SIZE_CLASSES[size]} inline-flex shrink-0 items-center justify-center rounded-lg bg-stone-100 font-bold text-stone-700 select-none dark:bg-stone-800 dark:text-stone-200 ${className}`}
    >
      {initialsOf(name)}
    </span>
  )
}

export function StoreBadge({
  slug,
  name,
  logoUrl,
  size = 'md',
  className = '',
}: {
  slug?: string | null
  name: string
  logoUrl?: string | null
  size?: 'sm' | 'md'
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 font-medium text-stone-700 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-200 ${
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm'
      } ${className}`}
    >
      <StoreEmblem slug={slug} name={name} logoUrl={logoUrl} size="xs" />
      {name}
    </span>
  )
}
