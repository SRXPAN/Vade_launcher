/** Derives a sibling `/api/<endpoint>` URL on the configured site origin from its webhook URL. */
export function deriveSiteEndpointUrl(siteStatusUrl: string, apiPath: string): string | null {
  const raw = String(siteStatusUrl ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const normalized = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
    if (/\/api\/[^/]*$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/api\/[^/]*$/i, normalized);
    } else {
      u.pathname = normalized;
    }
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}
