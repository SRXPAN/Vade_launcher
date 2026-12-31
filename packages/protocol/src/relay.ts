/**
 * Cloud relay ("хмарний міст"): envelopes between the admin app, the Cloudflare relay and the agents.
 * Browser-safe and used by the Worker, so no node imports here. The payload `d` is end-to-end
 * encrypted (see node.ts): the relay only sees hashed ids, channel ids and ciphertext.
 */

/**
 * Empty on purpose: the workers.dev address names the owner's Cloudflare account and this repo is public.
 * The owner enters the address of the deployed Worker (apps/relay) once in the settings; the agents get it with
 * their config or from the exported installer. Without an address the relay is off.
 */
export const DEFAULT_RELAY_URL = '';

/** The relay refuses new connections: the daily budget is spent (or Cloudflare is overloaded). */
export const RELAY_CLOSE_LIMIT = 1013;
/** Another agent connected with the same id. */
export const RELAY_CLOSE_REPLACED = 4009;
/** Malformed envelopes. */
export const RELAY_CLOSE_PROTOCOL = 4003;

export const RELAY_DEFAULT_DAILY_LIMIT = 9000;
/** Agent ids of one PC (one per network adapter); Cloudflare allows 10 tags per socket. */
export const RELAY_MAX_IDS = 8;
/** One WebSocket message in Workers is at most 1 MiB. */
export const RELAY_MAX_MESSAGE = 1024 * 1024;

export interface RelaySettings {
  enabled: boolean;
  /** https:// address of the relay Worker; empty = not set up */
  url: string;
}

export interface RelayAgentInfo {
  /** relayAgentId(): a keyed hash of the MAC, never the MAC itself */
  id: string;
  v: string;
  /** epoch ms of the connection */
  since: number;
}

/** 1 unit = 1 connection or 20 incoming messages, the way Cloudflare counts requests. */
export interface RelayUsage {
  /** UTC day, YYYY-MM-DD */
  day: string;
  units: number;
  limit: number;
}

export type AdminToRelay = { t: 'open' | 'data' | 'close'; a: string; ch: string; d?: string };
/** ch = "<admin sid>/<admin's ch>"; a close of "<admin sid>/*" ends every channel of that admin. */
export type RelayToAgent = { t: 'open' | 'data' | 'close'; ch: string; d?: string };
/** p: 1 = low priority (status / log), dropped first when the daily budget runs out. */
export type AgentToRelay = { t: 'data' | 'close'; ch: string; d?: string; p?: 1 };
export type RelayToAdmin =
  | { t: 'data' | 'close'; a: string; ch: string; d?: string }
  | { t: 'agents'; list: RelayAgentInfo[]; usage: RelayUsage }
  | { t: 'join'; agent: RelayAgentInfo }
  | { t: 'leave'; id: string }
  /** The 75 % or the 100 % threshold was crossed (compare units with limit). */
  | { t: 'limit'; usage: RelayUsage }
  | { t: 'usage'; usage: RelayUsage };

const ROOM_RE = /^[a-f0-9]{64}$/;
const ID_RE = /^[a-f0-9]{24}$/;
const CH_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FULL_CH_RE = /^[A-Za-z0-9_-]{1,64}\/(?:[A-Za-z0-9_-]{1,64}|\*)$/;

export const isRelayRoom = (v: unknown): v is string => typeof v === 'string' && ROOM_RE.test(v);
export const isRelayAgentId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

export function sanitizeRelayVersion(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[^\w.+-]/g, '').slice(0, 24) : '';
}

/** `ids` query parameter -> valid unique ids. */
export function parseRelayIds(raw: string | null | undefined): string[] {
  return [...new Set((raw ?? '').split(','))].filter(isRelayAgentId).slice(0, RELAY_MAX_IDS);
}

/** https:// only, at most 300 characters, no credentials / query. Null = not usable. */
export function sanitizeRelayUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 300) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export type RelaySocketParams = { role: 'agent'; ids: string[]; v: string } | { role: 'admin'; v: string };

/** https://host -> wss://host/r/<room>?role=… (http -> ws is only for local tests: settings accept https alone). */
export function relaySocketUrl(base: string, room: string, params: RelaySocketParams): string {
  const u = new URL(base);
  u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/r/${room}`;
  u.search = '';
  u.searchParams.set('role', params.role);
  if (params.role === 'agent') u.searchParams.set('ids', params.ids.join(','));
  u.searchParams.set('v', params.v);
  return u.toString();
}

function parseObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || raw.length > RELAY_MAX_MESSAGE) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const payload = (d: unknown): { d?: string } => (typeof d === 'string' ? { d } : {});

export function parseAdminToRelay(raw: unknown): AdminToRelay | null {
  const o = parseObject(raw);
  if (!o || (o.t !== 'open' && o.t !== 'data' && o.t !== 'close')) return null;
  if (!isRelayAgentId(o.a) || typeof o.ch !== 'string' || !CH_RE.test(o.ch)) return null;
  return { t: o.t, a: o.a, ch: o.ch, ...payload(o.d) };
}

export function parseRelayToAgent(raw: unknown): RelayToAgent | null {
  const o = parseObject(raw);
  if (!o || (o.t !== 'open' && o.t !== 'data' && o.t !== 'close')) return null;
  if (typeof o.ch !== 'string' || !FULL_CH_RE.test(o.ch) || (o.t !== 'close' && o.ch.endsWith('/*'))) return null;
  return { t: o.t, ch: o.ch, ...payload(o.d) };
}

export function parseAgentToRelay(raw: unknown): AgentToRelay | null {
  const o = parseObject(raw);
  if (!o || (o.t !== 'data' && o.t !== 'close')) return null;
  if (typeof o.ch !== 'string' || !FULL_CH_RE.test(o.ch) || o.ch.endsWith('/*')) return null;
  return { t: o.t, ch: o.ch, ...payload(o.d), ...(o.p === 1 ? { p: 1 as const } : {}) };
}

export function sanitizeRelayUsage(raw: unknown): RelayUsage | null {
  const u = raw as Partial<RelayUsage> | null;
  if (!u || typeof u !== 'object' || typeof u.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(u.day)) return null;
  if (!Number.isFinite(u.units) || !Number.isFinite(u.limit)) return null;
  return { day: u.day, units: Math.max(0, Number(u.units)), limit: Math.max(0, Number(u.limit)) };
}

function agentInfo(raw: unknown): RelayAgentInfo | null {
  const a = raw as Partial<RelayAgentInfo> | null;
  if (!a || typeof a !== 'object' || !isRelayAgentId(a.id)) return null;
  return { id: a.id, v: sanitizeRelayVersion(a.v), since: Number.isFinite(a.since) ? Number(a.since) : 0 };
}

export function parseRelayToAdmin(raw: unknown): RelayToAdmin | null {
  const o = parseObject(raw);
  if (!o) return null;
  switch (o.t) {
    case 'data':
    case 'close':
      if (!isRelayAgentId(o.a) || typeof o.ch !== 'string' || !CH_RE.test(o.ch)) return null;
      return { t: o.t, a: o.a, ch: o.ch, ...payload(o.d) };
    case 'agents': {
      const usage = sanitizeRelayUsage(o.usage);
      if (!usage || !Array.isArray(o.list)) return null;
      return { t: 'agents', list: o.list.map(agentInfo).filter((a): a is RelayAgentInfo => a !== null), usage };
    }
    case 'join': {
      const agent = agentInfo(o.agent);
      return agent ? { t: 'join', agent } : null;
    }
    case 'leave':
      return isRelayAgentId(o.id) ? { t: 'leave', id: o.id } : null;
    case 'limit':
    case 'usage': {
      const usage = sanitizeRelayUsage(o.usage);
      return usage ? { t: o.t, usage } : null;
    }
    default:
      return null;
  }
}
