import { useState } from 'react'

import { mealVisual, type MealTags } from '../lib/mealVisuals'

const baseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')
).replace(/\/+$/, '')

const FRAMES = {
  weekly: 'h-24 w-full rounded-xl',
  library: 'h-36 rounded-t-2xl',
  detail: 'aspect-[4/3] w-full max-w-[320px] rounded-2xl',
  thumb: 'size-18 shrink-0 rounded-xl',
}

/** Decorative plate; the rim side comes from the meal ID so a dish looks the same on every screen. */
function MealPlateArtwork({ mealId, tags }: { mealId: string; tags: MealTags | undefined }) {
  const { kind, Icon, plateClass } = mealVisual(tags)
  const side = parseInt(mealId.slice(-1), 16) % 2 === 1 ? 'right' : 'left'
  return (
    <div
      aria-hidden="true"
      data-testid="meal-plate"
      data-plate-kind={kind}
      data-plate-side={side}
      className={`meal-plate absolute inset-0 grid place-items-center ${plateClass}`}
    >
      <svg viewBox="0 0 160 120" className="absolute inset-0 size-full overflow-visible" fill="none">
        <g transform={side === 'right' ? 'matrix(-1 0 0 1 160 0)' : undefined}>
          <circle cx="62" cy="64" r="66" fill="currentColor" fillOpacity="0.08" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" />
          <circle cx="62" cy="64" r="50" stroke="currentColor" strokeOpacity="0.28" />
          <g fill="currentColor" fillOpacity="0.55">
            <ellipse cx="138" cy="34" rx="4" ry="1.8" transform="rotate(-35 138 34)" />
            <ellipse cx="149" cy="48" rx="4" ry="1.8" transform="rotate(20 149 48)" />
            <ellipse cx="136" cy="57" rx="4" ry="1.8" transform="rotate(70 136 57)" />
          </g>
        </g>
      </svg>
      <Icon className="relative size-9" strokeWidth={1.75} />
    </div>
  )
}

/**
 * Meal artwork in a reserved frame. The illustrated plate shows until a cached photo loads, and
 * stays when there is no photo or it fails. Callers can observe `onImageError` to offer recovery.
 */
export function MealPhoto({
  mealId,
  tags,
  variant,
  imageUrl,
  alt,
  className = '',
  imageSource,
  attributionUrl,
  attributionLabel,
  onImageError,
}: {
  mealId: string
  tags: MealTags | undefined
  variant: keyof typeof FRAMES
  imageUrl: string | null | undefined
  alt: string
  className?: string
  imageSource?: string | null
  attributionUrl?: string | null
  attributionLabel?: string | null
  onImageError?: () => void
}) {
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const showImage = !!imageUrl && failedFor !== imageUrl

  const showAttribution =
    showImage &&
    imageSource !== 'upload' &&
    !!attributionLabel &&
    !!attributionUrl &&
    /^https?:\/\//i.test(attributionUrl)
  const pillText =
    imageSource === 'recipe_reference'
      ? `Similar dish · ${attributionLabel}`
      : `Photo · ${attributionLabel}`

  return (
    <div data-testid="meal-media" className={`relative overflow-hidden ${FRAMES[variant]} ${className}`}>
      <MealPlateArtwork mealId={mealId} tags={tags} />
      {showImage && (
        <img
          key={imageUrl}
          src={`${baseUrl}${imageUrl}`}
          alt={alt}
          className={`absolute inset-0 size-full object-cover transition-opacity duration-[var(--sg-duration-base)] ${
            loadedFor === imageUrl ? 'opacity-100' : 'opacity-0'
          }`}
          loading="lazy"
          onLoad={() => setLoadedFor(imageUrl)}
          onError={() => {
            setFailedFor(imageUrl)
            onImageError?.()
          }}
        />
      )}
      {showAttribution && (
        <a
          href={attributionUrl!}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-1.5 right-1.5 z-10 max-w-[calc(100%-0.75rem)] truncate rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium leading-tight text-white backdrop-blur-sm hover:bg-black/75"
        >
          {pillText}
        </a>
      )}
    </div>
  )
}
