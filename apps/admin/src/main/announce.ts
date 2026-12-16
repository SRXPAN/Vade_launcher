import {
  sanitizeAnnouncementOverlay,
  type AuditAction,
  type DiagNotifyArgs,
  type PcRecord,
  type PcRuntime,
  type TvAnnouncementOverlay,
  type TvDisplayConfig,
} from '@vade/protocol';
import type { TvAnnounceRequest, TvAnnounceResult } from '../shared/api';
import { L } from '../shared/l10n';

export interface ExecuteAnnouncementDeps {
  getConfig: () => TvDisplayConfig;
  saveConfig: (cfg: TvDisplayConfig) => TvDisplayConfig;
  getPcs: () => PcRecord[];
  getRuntime: (pcId: number) => PcRuntime;
  notifyPc: (pcId: number, args: DiagNotifyArgs) => Promise<unknown>;
  pushSseAnnouncement: (ann: TvAnnouncementOverlay | null) => void;
  scheduleSitePublish: () => void;
  onAudit: (action: AuditAction, targets: Array<string | number>, details?: string) => void;
  now?: () => number;
}

function flattenAnnouncementMessage(ann: TvAnnouncementOverlay): string {
  if (typeof ann.text === 'string') return ann.text;
  return ann.text.ua || ann.text.pl || ann.text.en || '';
}

/**
 * Validates and dispatches an emergency TV announcement overlay (with optional `diag.notify` to gaming PCs).
 * Refuses to notify occupied PCs unless `req.confirmOccupied === true`, returning `needsConfirmOccupied`.
 */
export async function executeTvAnnouncement(
  req: TvAnnounceRequest,
  d: ExecuteAnnouncementDeps,
): Promise<TvAnnounceResult> {
  const durationMin = Math.min(30, Math.max(1, Math.round(Number(req.durationMin) || 5)));
  const nowMs = (d.now ?? Date.now)();
  const until = new Date(nowMs + durationMin * 60_000).toISOString();

  const clean = sanitizeAnnouncementOverlay({
    text: req.text,
    until,
    screens: req.screens,
    severity: req.severity ?? 'urgent',
  });
  if (!clean) {
    return { ok: false, error: L`Введіть текст оголошення` };
  }

  let onlineTargets: PcRecord[] = [];
  let occupiedPcIds: number[] = [];
  if (req.notifyPcs) {
    onlineTargets = d.getPcs().filter((p) => d.getRuntime(p.id).link === 'online');
    occupiedPcIds = onlineTargets
      .filter((p) => d.getRuntime(p.id).status?.occupancy === 'occupied')
      .map((p) => p.id);
    if (occupiedPcIds.length > 0 && req.confirmOccupied !== true) {
      return { ok: false, needsConfirmOccupied: true, occupiedPcIds };
    }
  }

  const nextCfg = structuredClone(d.getConfig());
  nextCfg.announcement = clean;
  const saved = d.saveConfig(nextCfg);

  d.pushSseAnnouncement(clean);
  d.scheduleSitePublish();

  let notifiedCount = 0;
  if (req.notifyPcs && onlineTargets.length > 0) {
    const msg = flattenAnnouncementMessage(clean);
    const settled = await Promise.allSettled(
      onlineTargets.map((pc) =>
        d.notifyPc(pc.id, {
          title: 'VADE',
          message: msg.slice(0, 300),
          timeoutSec: Math.min(60, Math.max(10, durationMin * 60 > 60 ? 30 : 15)),
        }),
      ),
    );
    notifiedCount = settled.filter((r) => r.status === 'fulfilled').length;
  }

  const targetList = clean.screens?.length ? clean.screens : ['*'];
  const summary = `${durationMin} min${req.notifyPcs ? ` + ${notifiedCount} PC` : ''}`;
  d.onAudit('tv.announce', targetList, summary);

  return {
    ok: true,
    announcement: clean,
    notifiedCount,
    config: saved,
  };
}
