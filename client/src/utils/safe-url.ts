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
