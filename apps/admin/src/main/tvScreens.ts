import {
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  deriveTvHeartbeatUrl,
  isSecureTokenUrl,
  isValidTvScreenId,
  type SiteSettings,
  type TvScreenConfig,
} from '@vade/protocol';
import type { TvScreenStatus } from '../shared/api';

const REMOTE_SCREENS_TIMEOUT_MS = 6_000;

interface RemoteHeartbeatScreen {
  id?: unknown;
  width?: unknown;
  height?: unknown;
  lastSeen?: unknown;
  online?: unknown;
}

/** Fetches registered out-of-LAN kiosk screens from the club website (`GET /api/tv-heartbeat`). */
export async function fetchRemoteTvScreens(
  site: SiteSettings,
  userAgent: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ screens: TvScreenStatus[]; error?: string }> {
  const url = deriveTvHeartbeatUrl(site.url);
  const token = site.token.trim();
  if (!url || !token) {
    return { screens: [] };
  }
  if (!isSecureTokenUrl(url)) {
    return { screens: [], error: 'insecure_url' };
  }

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-cache',
        'User-Agent': userAgent,
      },
      signal: AbortSignal.timeout(REMOTE_SCREENS_TIMEOUT_MS),
    });

    if (!res.ok) {
      await res.arrayBuffer().catch(() => undefined);
      return { screens: [], error: `HTTP ${res.status} ${res.statusText}`.trim() };
    }

    const data = (await res.json()) as { ok?: unknown; screens?: unknown } | null;
    const rawList = Array.isArray(data?.screens) ? (data.screens as RemoteHeartbeatScreen[]) : [];
    const screens: TvScreenStatus[] = [];

    for (const row of rawList) {
      if (!row || typeof row !== 'object' || !isValidTvScreenId(row.id)) continue;
      const id = String(row.id).trim();
      const width = Number.isFinite(Number(row.width)) ? Math.max(0, Math.round(Number(row.width))) : 0;
      const height = Number.isFinite(Number(row.height)) ? Math.max(0, Math.round(Number(row.height))) : 0;
      const lastSeenMs = Number(row.lastSeen);
      const lastSeen = Number.isFinite(lastSeenMs) && lastSeenMs > 0 ? new Date(lastSeenMs).toISOString() : null;
      screens.push({
        id,
        sceneId: DEFAULT_TV_SCENE_ID,
        source: 'site',
        online: Boolean(row.online),
        tabCount: 0,
        width,
        height,
        lastSeen,
      });
    }

    return { screens };
  } catch (e) {
    return {
      screens: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/** Merges live LAN screens, remote site heartbeat screens, and saved `TvDisplayConfig.screens` metadata. */
export function mergeTvScreens(
  lan: TvScreenStatus[],
  remote: TvScreenStatus[],
  configured: TvScreenConfig[],
): TvScreenStatus[] {
  const byId = new Map<string, TvScreenStatus>();
  const cfgMap = new Map<string, TvScreenConfig>();

  for (const sc of configured) {
    if (isValidTvScreenId(sc.id)) {
      cfgMap.set(sc.id, sc);
    }
  }

  for (const s of remote) {
    byId.set(s.id, { ...s });
  }

  for (const s of lan) {
    const prev = byId.get(s.id);
    if (!prev) {
      byId.set(s.id, { ...s });
      continue;
    }
    const lanMs = parseIsoMs(s.lastSeen);
    const prevMs = parseIsoMs(prev.lastSeen);
    const useLanDims = s.online || (lanMs >= prevMs && (s.width > 0 || s.height > 0));
    byId.set(s.id, {
      id: s.id,
      sceneId: s.sceneId || prev.sceneId || DEFAULT_TV_SCENE_ID,
      source: prev.source === 'site' ? 'both' : s.source,
      online: s.online || prev.online,
      tabCount: s.tabCount,
      width: useLanDims && s.width > 0 ? s.width : prev.width || s.width,
      height: useLanDims && s.height > 0 ? s.height : prev.height || s.height,
      ...(s.userAgent ? { userAgent: s.userAgent } : {}),
      ...(s.kioskVersion ? { kioskVersion: s.kioskVersion } : {}),
      ...(s.shown ? { shown: s.shown } : {}),
      lastSeen: lanMs >= prevMs ? s.lastSeen : prev.lastSeen,
    });
  }

  for (const [id, sc] of cfgMap.entries()) {
    const existing = byId.get(id);
    if (existing) {
      existing.name = sc.name;
      existing.sceneId = sc.sceneId || DEFAULT_TV_SCENE_ID;
    } else {
      byId.set(id, {
        id,
        name: sc.name,
        sceneId: sc.sceneId || DEFAULT_TV_SCENE_ID,
        source: 'config',
        online: false,
        tabCount: 0,
        width: 0,
        height: 0,
        lastSeen: null,
      });
    }
  }

  for (const [id, entry] of byId.entries()) {
    const cfg = cfgMap.get(id);
    if (cfg && !entry.name) {
      entry.name = cfg.name;
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (a.id === DEFAULT_TV_SCREEN_ID && b.id !== DEFAULT_TV_SCREEN_ID) return -1;
    if (b.id === DEFAULT_TV_SCREEN_ID && a.id !== DEFAULT_TV_SCREEN_ID) return 1;
    return a.id.localeCompare(b.id);
  });
}
