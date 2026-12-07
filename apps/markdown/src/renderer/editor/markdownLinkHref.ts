export function webHref(raw: string): string | null {
  if (!/^https?:\/\//i.test(raw) || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) return null
  try {
    return new URL(raw).hostname ? raw : null
  } catch {
    return null
  }
}

export function markdownLinkHref(raw: string): string | null {
  if (/[\u0000-\u001f\u007f\\]/u.test(raw)) return null
  const href = raw.trim()
  if (!href || href.startsWith('//')) return null
  if (/^(mailto|tel):[^\s]+$/i.test(href)) return href
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return webHref(href)
  if (/^[^/?#]*:/.test(href)) return null
  return href
}
