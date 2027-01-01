/** Pure logic of the simple "Media library" tab: where a file is seen, which files are spare, and why a file was refused. */
import { MEDIA_MAX_IMAGE_BYTES, MEDIA_MAX_VIDEO_BYTES, type MediaItem } from '@vade/protocol';
import type { MediaListResult, MediaUploadResult } from '../../shared/api';
import { MESSAGES } from '../../shared/l10n';
import type { MediaScreenRef, MediaUseRow, MediaUseStatus } from '../viz/mediaPlan';

const MB = 1024 * 1024;
export const IMAGE_MB = MEDIA_MAX_IMAGE_BYTES / MB;
export const VIDEO_MB = MEDIA_MAX_VIDEO_BYTES / MB;

/* ---------- the wall ---------- */

export interface MediaFile {
  item: MediaItem;
  status: MediaUseStatus;
  rows: MediaUseRow[];
}

export type MediaPlace = { at: 'tv'; screen: MediaScreenRef } | { at: 'site' } | { at: 'idle' } | { at: 'published' } | { at: 'unknown' } | { at: 'nowhere' };

/** Every place once: a file in two banners of one TV is still "on that TV". */
export function placesOf({ status, rows }: Pick<MediaFile, 'status' | 'rows'>): MediaPlace[] {
  if (status === 'published' || status === 'unknown') return [{ at: status }];
  if (status === 'unused') return [{ at: 'nowhere' }];
  const screens = new Map<string, MediaScreenRef>();
  for (const r of rows) if (r.live && r.screen) screens.set(r.screen.id, r.screen);
  const places: MediaPlace[] = [...screens.values()].map((screen) => ({ at: 'tv', screen }));
  if (rows.some((r) => r.kind === 'gallery')) places.push({ at: 'site' });
  if (places.length === 0) places.push({ at: 'idle' });
  return places;
}

/** The title the club gave the banner, the QR card or the gallery picture. Files themselves have no names, only codes. */
export const givenName = (rows: readonly MediaUseRow[]): string | null => rows.find((r) => r.label)?.label ?? null;

/** Where to go to put another file in place of this one. */
export function replaceIn({ status, rows }: Pick<MediaFile, 'status' | 'rows'>): { banner: boolean; qr: boolean; site: boolean } {
  if (status !== 'shown') return { banner: false, qr: false, site: false };
  return { banner: rows.some((r) => r.kind === 'slide'), qr: rows.some((r) => r.kind === 'qr' || r.kind === 'qr-bg'), site: rows.some((r) => r.kind === 'gallery') };
}

export interface MediaWall {
  used: MediaFile[];
  /** Nobody could check these: they are neither "used" nor safe to delete */
  unknown: MediaFile[];
  unused: MediaFile[];
}

export function wallOf(items: readonly MediaItem[], statusOf: (key: string) => MediaUseStatus, rowsOf: (key: string) => MediaUseRow[]): MediaWall {
  const time = (item: MediaItem) => Date.parse(item.uploadedAt) || 0;
  const files = [...items].sort((a, b) => time(b) - time(a)).map((item): MediaFile => {
    const status = statusOf(item.key);
    return { item, status, rows: status === 'shown' ? rowsOf(item.key) : [] };
  });
  return {
    used: files.filter((f) => f.status === 'shown' || f.status === 'published'),
    unknown: files.filter((f) => f.status === 'unknown'),
    unused: files.filter((f) => f.status === 'unused'),
  };
}

/** The same rule as in the detailed view and in the main process: only a file known to be shown nowhere. */
export const canDelete = (file: Pick<MediaFile, 'status'>): boolean => file.status === 'unused';

/* ---------- troubles ---------- */

/** Values of a message of the main process in any language, found by its English text; null when it is another message. */
function readMessage(text: string, english: string): string[] | null {
  const row = Object.entries(MESSAGES).find(([, translations]) => translations[1] === english);
  if (!row) return null;
  for (const template of [row[0], ...row[1]]) {
    const parts = template.split('{}').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const m = new RegExp(`^${parts.join('(.*)')}$`).exec(text);
    if (m) return m.slice(1);
  }
  return null;
}

export type MediaProblem = 'address' | 'insecure' | 'access' | 'notReady' | 'offline';

/** Why the list of files did not come. */
export function listProblem(res: Pick<MediaListResult, 'code' | 'status' | 'error'>): MediaProblem {
  if (res.code === 'insecure_url') return 'insecure';
  if (res.status === 401 || res.status === 403 || res.status === 404) return 'access';
  if (res.status === 503) return 'notReady';
  return 'offline';
}

export type RefusalKind = 'imageBig' | 'videoBig' | 'badFile' | Exclude<MediaProblem, 'address'>;

export interface Refusal {
  kind: RefusalKind;
  count: number;
  /** Known only for files that could not be read */
  names: string[];
  /** The raw message, for the troubles that the worker cannot fix alone */
  detail: string;
}

function refusalOf(res: MediaUploadResult): { kind: RefusalKind; name?: string } {
  const error = res.error ?? '';
  const limit = readMessage(error, 'The file is over the {} MB limit');
  if (limit) return { kind: Number(limit[0]) === IMAGE_MB ? 'imageBig' : 'videoBig' };
  if (readMessage(error, 'The file is over the 30 MB limit')) return { kind: 'videoBig' };
  const bad = readMessage(error, 'Unsupported or broken file{}');
  if (bad) return { kind: 'badFile', name: bad[0].replace(/^:\s*/, '') };
  if (readMessage(error, 'Not a file')) return { kind: 'badFile' };
  const problem = listProblem(res);
  return { kind: problem === 'address' ? 'access' : problem };
}

/** What was added, and the refused files grouped by reason: one explanation per reason, not per file. */
export function readUpload(results: readonly MediaUploadResult[]): { added: Array<{ item: MediaItem; again: boolean }>; refused: Refusal[] } {
  const added = new Map<string, { item: MediaItem; again: boolean }>();
  const refused = new Map<RefusalKind, Refusal>();
  for (const res of results) {
    if (res.ok) {
      if (res.item && !added.has(res.item.key)) added.set(res.item.key, { item: res.item, again: res.deduplicated === true });
      continue;
    }
    const { kind, name } = refusalOf(res);
    const known = refused.get(kind) ?? { kind, count: 0, names: [], detail: res.error ?? '' };
    refused.set(kind, { ...known, count: known.count + 1, names: name ? [...known.names, name] : known.names });
  }
  return { added: [...added.values()], refused: [...refused.values()] };
}
