/**
 * Validates untrusted/external URLs before binding to `<a :href>` or `window.open`.
 * Prevents `javascript:`, `vbscript:`, `data:`, and protocol-relative `//` injection.
 */
export function toSafeExternalUrl(raw: unknown, allowRelative = false): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Normalizes a same-origin http(s) URL to a relative path (`/path?query`) so
 * callers can skip redundant remote proxy/cache fetches for local assets.
 */
export function normalizeSameOriginUrl(
  raw: string,
  currentOrigin = typeof window !== 'undefined' ? window.location.origin : ''
): { url: string; isSameOrigin: boolean } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { url: '', isSameOrigin: false };
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { url: trimmed, isSameOrigin: true };
  }
  if (currentOrigin) {
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.origin.toLowerCase() === currentOrigin.toLowerCase()
      ) {
        return {
          url: `${parsed.pathname}${parsed.search}`,
          isSameOrigin: true,
        };
      }
    } catch {}
  }
  return { url: trimmed, isSameOrigin: false };
}
