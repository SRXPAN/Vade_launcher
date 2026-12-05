/** Derives a sibling `/api/<endpoint>` URL on the configured site origin from its webhook URL. */
export function deriveSiteEndpointUrl(siteStatusUrl: string, apiPath: string): string | null {
  const raw = String(siteStatusUrl ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const normalized = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
    const trimmedPath = u.pathname.replace(/\/+$/, '');
    if (/\/api(?:\/.*)?$/i.test(trimmedPath)) {
      u.pathname = trimmedPath.replace(/\/api(?:\/.*)?$/i, normalized);
    } else {
      u.pathname = trimmedPath ? `${trimmedPath}${normalized}` : normalized;
    }
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}
