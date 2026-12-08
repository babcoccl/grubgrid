export function isHannafordProductUrl(value: string | null | undefined): boolean {
  if (!value) return false
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    const isHannaford = host === 'hannaford.com' || host.endsWith('.hannaford.com')
    return isHannaford && /^\/product\/[^/]+/i.test(url.pathname)
  } catch {
    return false
  }
}

export function hannafordSearchUrl(query: string): string {
  const url = new URL('https://www.hannaford.com/search')
  url.searchParams.set('keyword', query.trim())
  return url.toString()
}
