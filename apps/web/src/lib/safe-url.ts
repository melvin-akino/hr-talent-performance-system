/**
 * Restricts external/document href values to safe HTTP(S) or same-origin relative
 * paths so stored `javascript:`, `data:`, or `vbscript:` URIs can never execute.
 */
export function safeHref(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (trimmed.startsWith('#')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // Reject malformed URLs
  }
  return undefined;
}
