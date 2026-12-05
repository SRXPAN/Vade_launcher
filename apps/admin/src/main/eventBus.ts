/**
 * Lightweight club event bus observing PC runtimes and TV screen availability.
 * Emits typed ClubEventPayloads for the Rules Engine and RuleAlertEvents for UI/notification channels.
 */
import { EventEmitter } from 'node:events';
import {
  computeOccupancyPct,
  deriveDisplayStatus,
  isDisplayPc,
  worstDiskLevel,
  type AlertSettings,
  type DisplayStatus,
  type PcRecord,
  type PcRuntime,
  type RuleEventType,
} from '@vade/protocol';
import type { TvScreenStatus } from '../shared/api';

export interface ClubEventPayload {
  type: RuleEventType;
  ts: string;
  pcId?: number;
  zone?: string;
  screenId?: string;
  offlineMin?: number;
  occupancyPct?: number;
  detail?: string;
}

export interface RuleAlertEvent {
  id: string;
  ts: string;
  level: 'info' | 'warn' | 'crit';
  title: string;
  message: string;
  ruleId?: string;
}

interface PcSnapshot {
  link: PcRuntime['link'];
  sleeping: boolean;
  displayStatus: DisplayStatus;
  occupied: boolean;
  diskCrit: boolean;
}

interface OfflineScreenTracker {
  firstOfflineAt: number;
  lastEmittedMin: number;
}

export class ClubEventBus extends EventEmitter<{
  event: [ClubEventPayload];
  alert: [RuleAlertEvent];
}> {
  private readonly pcSnapshots = new Map<number, PcSnapshot>();
  private readonly offlineScreens = new Map<string, OfflineScreenTracker>();
  private lastOccupancyPct: number | null = null;
  private alertSeq = 1;

  emitClubEvent(ev: ClubEventPayload): void {
    this.emit('event', ev);
  }

  emitAlert(alert: Omit<RuleAlertEvent, 'id' | 'ts'> & { id?: string; ts?: string }): RuleAlertEvent {
    const full: RuleAlertEvent = {
      id: alert.id ?? `alert-${Date.now()}-${this.alertSeq++}`,
      ts: alert.ts ?? new Date().toISOString(),
      level: alert.level,
      title: alert.title,
      message: alert.message,
      ...(alert.ruleId ? { ruleId: alert.ruleId } : {}),
    };
    this.emit('alert', full);
    return full;
  }

  /**
   * Compares current gaming PC runtimes with previous observations and emits transition events.
   */
  observeRuntimes(
    pcs: PcRecord[],
    getRuntime: (id: number) => PcRuntime | undefined,
    alerts: AlertSettings,
    nowMs = Date.now(),
  ): ClubEventPayload[] {
    const emitted: ClubEventPayload[] = [];
    const ts = new Date(nowMs).toISOString();
    const seenIds = new Set<number>();

    for (const pc of pcs) {
      const rt = getRuntime(pc.id);
      if (isDisplayPc(pc, rt)) continue;
      seenIds.add(pc.id);

      const link = rt?.link ?? 'offline';
      const sleeping = Boolean(rt?.sleeping);
      const displayStatus = deriveDisplayStatus(rt);
      const occupied = link === 'online' && rt?.status?.occupancy === 'occupied';
      const diskCrit = link === 'online' && worstDiskLevel(rt?.status?.disks, alerts) === 'crit';
      const prev = this.pcSnapshots.get(pc.id);

      const snap: PcSnapshot = { link, sleeping, displayStatus, occupied, diskCrit };
      this.pcSnapshots.set(pc.id, snap);
      if (!prev) continue;

      if (displayStatus === 'error' && prev.displayStatus !== 'error' && (occupied || prev.occupied)) {
        const ev: ClubEventPayload = {
          type: 'pc.error_in_session',
          ts,
          pcId: pc.id,
          zone: pc.zone,
          detail: rt?.lastError || rt?.status?.lastJob?.result || 'error',
        };
        emitted.push(ev);
        this.emitClubEvent(ev);
      }

      if (prev.link === 'online' && link === 'offline' && !sleeping) {
        const ev: ClubEventPayload = {
          type: 'pc.offline',
          ts,
          pcId: pc.id,
          zone: pc.zone,
        };
        emitted.push(ev);
        this.emitClubEvent(ev);
      }

      if (diskCrit && !prev.diskCrit) {
        const ev: ClubEventPayload = {
          type: 'pc.disk_crit',
          ts,
          pcId: pc.id,
          zone: pc.zone,
        };
        emitted.push(ev);
        this.emitClubEvent(ev);
      }
    }

    for (const id of [...this.pcSnapshots.keys()]) {
      if (!seenIds.has(id)) this.pcSnapshots.delete(id);
    }

    const occPct = computeOccupancyPct(pcs, getRuntime);
    if (this.lastOccupancyPct !== null && occPct !== this.lastOccupancyPct) {
      const ev: ClubEventPayload = {
        type: 'occupancy.changed',
        ts,
        occupancyPct: occPct,
      };
      emitted.push(ev);
      this.emitClubEvent(ev);
    }
    this.lastOccupancyPct = occPct;

    return emitted;
  }

  /**
   * Tracks offline duration for known TV screens and emits `tv.screen_offline` as minutes accumulate.
   */
  observeTvScreens(screens: TvScreenStatus[], nowMs = Date.now()): ClubEventPayload[] {
    const emitted: ClubEventPayload[] = [];
    const ts = new Date(nowMs).toISOString();
    const present = new Set<string>();

    for (const scr of screens) {
      present.add(scr.id);
      if (scr.online) {
        this.offlineScreens.delete(scr.id);
        continue;
      }
      const existing = this.offlineScreens.get(scr.id);
      if (!existing) {
        this.offlineScreens.set(scr.id, { firstOfflineAt: nowMs, lastEmittedMin: 0 });
        continue;
      }
      const offlineMin = Math.floor((nowMs - existing.firstOfflineAt) / 60_000);
      if (offlineMin >= 1 && offlineMin > existing.lastEmittedMin) {
        existing.lastEmittedMin = offlineMin;
        const ev: ClubEventPayload = {
          type: 'tv.screen_offline',
          ts,
          screenId: scr.id,
          offlineMin,
        };
        emitted.push(ev);
        this.emitClubEvent(ev);
      }
    }

    for (const id of [...this.offlineScreens.keys()]) {
      if (!present.has(id)) this.offlineScreens.delete(id);
    }

    return emitted;
  }
}
