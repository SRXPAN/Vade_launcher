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

/**
 * A Bearer token may travel only over `https:`. Plain `http:` is allowed only for local
 * development (`localhost`, `127.0.0.1`, `[::1]`). Every token-bearing request checks this
 * and fails with `insecure_url` instead of sending the token.
 */
export function isSecureTokenUrl(url: string | URL): boolean {
  try {
    const u = typeof url === 'string' ? new URL(url) : url;
    if (u.protocol === 'https:') return true;
    if (u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}
