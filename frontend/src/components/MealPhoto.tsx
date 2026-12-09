import { useState } from 'react'

const baseUrl =
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')

/**
 * Cached meal photo banner. Falls back to `null` (caller renders the Warm Kitchen
 * icon instead) when no photo is cached or the image fails to load.
 */
export function MealPhoto({
  imageUrl,
  alt,
  className,
}: {
  imageUrl: string | null | undefined
  alt: string
  className: string
}) {
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const failed = failedFor === imageUrl
  if (!imageUrl || failed) return null
  return (
    <img
      src={`${baseUrl}${imageUrl}`}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailedFor(imageUrl)}
    />
  )
}
