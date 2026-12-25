import { useState } from 'react'

const baseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')
).replace(/\/+$/, '')

/**
 * Cached meal photo banner with optional clickable source attribution pill.
 * Returns `null` when no photo is cached or the image fails to load. Callers
 * that need recovery controls can observe `onImageError` and render their own
 * in-flow fallback.
 */
export function MealPhoto({
  imageUrl,
  alt,
  className,
  wrapperClassName,
  imageSource,
  attributionUrl,
  attributionLabel,
  onImageError,
}: {
  imageUrl: string | null | undefined
  alt: string
  className: string
  wrapperClassName?: string
  imageSource?: string | null
  attributionUrl?: string | null
  attributionLabel?: string | null
  onImageError?: () => void
}) {
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const failed = failedFor === imageUrl
  if (!imageUrl || failed) return null

  const showAttribution =
    imageSource !== 'upload' &&
    !!attributionLabel &&
    !!attributionUrl &&
    /^https?:\/\//i.test(attributionUrl)
  const pillText =
    imageSource === 'recipe_reference'
      ? `Similar dish · ${attributionLabel}`
      : `Photo · ${attributionLabel}`

  return (
    <div className={wrapperClassName ?? 'relative'}>
      <img
        src={`${baseUrl}${imageUrl}`}
        alt={alt}
        className={className}
        loading="lazy"
        onError={() => {
          setFailedFor(imageUrl)
          onImageError?.()
        }}
      />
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
