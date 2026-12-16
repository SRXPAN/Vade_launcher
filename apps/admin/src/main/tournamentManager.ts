import { EventEmitter } from 'node:events';
import {
  DEFAULT_TV_SCENE_ID,
  isForScreen,
  sanitizeTvScreenId,
  type AuditAction,
  type DiagNotifyArgs,
  type PcRecord,
  type PcRuntime,
  type PublicTournament,
  type Tournament,
  type TvDisplayConfig,
  type TvScene,
} from '@vade/protocol';
import type { TournamentStore } from './tournamentStore';
import { L } from '../shared/l10n';

export const TOURNAMENT_SCENE_ID = 'tournament';
const T10_MS = 10 * 60_000;

export interface TournamentManagerDeps {
  store: TournamentStore;
  getTvConfig: () => TvDisplayConfig;
  saveTvConfig: (cfg: TvDisplayConfig) => TvDisplayConfig;
  getPcs: () => PcRecord[];
  getRuntime: (pcId: number) => PcRuntime;
  notifyPc: (pcId: number, args: DiagNotifyArgs) => Promise<unknown>;
  onTvChanged: () => void | Promise<void>;
  onStatusChanged: () => void;
  onAudit: (action: AuditAction, targets: Array<string | number>, details?: string) => void;
  now?: () => number;
}

/**
 * Coordinates tournament lifecycle: activates PC reservations, switches target TV screens
 * to the `tournament` scene (and restores their previous scenes on finish), pushes live
 * tournament updates, and schedules a T-10min `diag.notify` reminder to seated PCs.
 */
export class TournamentManager extends EventEmitter<{ changed: [Tournament[]] }> {
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly d: TournamentManagerDeps) {
    super();
    const active = this.d.store.getActive();
    if (active) {
      this.armT10Timer(active);
    }
  }

  list(): Tournament[] {
    return this.d.store.list();
  }

  getActivePublic(): PublicTournament | null {
    return this.d.store.getPublicActive();
  }

  async save(raw: Tournament): Promise<{ ok: boolean; tournaments: Tournament[]; tournament?: Tournament; error?: string }> {
    const saved = this.d.store.save(raw);
    if (!saved) {
      return { ok: false, tournaments: this.d.store.list(), error: L`Некоректні дані турніру` };
    }
    if (saved.status === 'active') {
      this.armT10Timer(saved);
      await this.d.onTvChanged();
      this.d.onStatusChanged();
    }
    const list = this.d.store.list();
    this.emit('changed', list);
    return { ok: true, tournaments: list, tournament: saved };
  }

  async remove(id: string): Promise<Tournament[]> {
    const existing = this.d.store.get(id);
    if (existing?.status === 'active') {
      await this.finish(id);
    }
    const list = this.d.store.remove(id);
    this.emit('changed', list);
    return list;
  }

  /** Starts a tournament: locks seats as reserved, switches selected screens to `tournament`, and arms T-10min alerts. */
  async start(id: string): Promise<{ ok: boolean; tournaments: Tournament[]; error?: string }> {
    const target = this.d.store.get(id);
    if (!target) {
      return { ok: false, tournaments: this.d.store.list(), error: L`Турнір не знайдено` };
    }

    const currentActive = this.d.store.getActive();
    if (currentActive && currentActive.id !== target.id) {
      return {
        ok: false,
        tournaments: this.d.store.list(),
        error: L`Спочатку завершіть активний турнір "${currentActive.name}"`,
      };
    }

    const cfg = structuredClone(this.d.getTvConfig());
    const scenes: TvScene[] = Array.isArray(cfg.scenes) ? [...cfg.scenes] : [];
    let tourneyScene = scenes.find((s) => s.type === 'tournament');
    if (!tourneyScene) {
      const sceneId = scenes.some((s) => s.id === TOURNAMENT_SCENE_ID)
        ? `${TOURNAMENT_SCENE_ID}-${Date.now().toString(36)}`
        : TOURNAMENT_SCENE_ID;
      tourneyScene = { id: sceneId, name: target.name, type: 'tournament', options: { tournamentId: target.id } };
      scenes.push(tourneyScene);
    } else {
      tourneyScene.options = { ...(tourneyScene.options ?? {}), tournamentId: target.id };
    }
    const sceneId = tourneyScene.id;

    const screens = Array.isArray(cfg.screens) ? cfg.screens.map((s) => ({ ...s })) : [];
    const targetScreenIds = (
      target.screenIds.length > 0
        ? target.screenIds
        : screens.length > 0
          ? screens.map((s) => s.id)
          : ['default']
    ).map((sid) => sanitizeTvScreenId(sid));

    const previousScreenScenes: Record<string, string> = {};
    for (const sid of targetScreenIds) {
      const existingScreen = screens.find((s) => s.id === sid);
      if (existingScreen) {
        previousScreenScenes[sid] = existingScreen.sceneId || DEFAULT_TV_SCENE_ID;
        existingScreen.sceneId = sceneId;
        // The TV's schedule would win over its base scene: force the tournament until it is finished.
        existingScreen.override = { sceneId, until: null };
      } else {
        previousScreenScenes[sid] = DEFAULT_TV_SCENE_ID;
        screens.push({ id: sid, name: sid, sceneId, override: { sceneId, until: null } });
      }
      // A tournament scene limited to other TVs would be skipped on this one.
      if (!isForScreen(tourneyScene, sid)) tourneyScene.screens = [...(tourneyScene.screens ?? []), sid];
    }

    const updated: Tournament = {
      ...target,
      status: 'active',
      previousScreenScenes:
        target.status === 'active' && target.previousScreenScenes
          ? target.previousScreenScenes
          : previousScreenScenes,
      notifiedT10: target.notifiedT10 === true ? true : false,
    };

    this.d.store.save(updated);
    cfg.scenes = scenes;
    cfg.screens = screens;
    this.d.saveTvConfig(cfg);

    await this.d.onTvChanged();
    this.d.onStatusChanged();
    this.armT10Timer(updated);
    this.d.onAudit('tournament.start', updated.pcIds, updated.name);

    const list = this.d.store.list();
    this.emit('changed', list);
    return { ok: true, tournaments: list };
  }

  /** Finishes a tournament, releases PC reservations, and restores TV screens to their prior scenes. */
  async finish(id: string): Promise<{ ok: boolean; tournaments: Tournament[]; error?: string }> {
    const target = this.d.store.get(id);
    if (!target) {
      return { ok: false, tournaments: this.d.store.list(), error: L`Турнір не знайдено` };
    }
    this.clearTimer();

    const prevMap = target.previousScreenScenes ?? {};
    const cfg = structuredClone(this.d.getTvConfig());
    const validSceneIds = new Set((cfg.scenes ?? []).map((s) => s.id));
    const tourneySceneIds = new Set((cfg.scenes ?? []).filter((s) => s.type === 'tournament').map((s) => s.id));
    const fallbackScene =
      (cfg.scenes ?? []).find((s) => s.type !== 'tournament')?.id ?? cfg.scenes?.[0]?.id ?? DEFAULT_TV_SCENE_ID;

    let screensChanged = false;
    cfg.screens = (cfg.screens ?? []).map((scr) => {
      const { override, ...rest } = scr;
      const forced = Boolean(override && tourneySceneIds.has(override.sceneId));
      // A scene the admin chose for this TV during the tournament is kept.
      if (!tourneySceneIds.has(scr.sceneId)) {
        if (!forced) return scr;
        screensChanged = true;
        return rest;
      }
      screensChanged = true;
      const restored = prevMap[scr.id];
      const nextSceneId = restored && validSceneIds.has(restored) && !tourneySceneIds.has(restored) ? restored : fallbackScene;
      return { ...(forced ? rest : scr), sceneId: nextSceneId };
    });

    const updated: Tournament = {
      ...target,
      status: 'finished',
    };
    this.d.store.save(updated);
    if (screensChanged) {
      this.d.saveTvConfig(cfg);
    }

    await this.d.onTvChanged();
    this.d.onStatusChanged();
    this.d.onAudit('tournament.finish', updated.pcIds, updated.name);

    const list = this.d.store.list();
    this.emit('changed', list);
    return { ok: true, tournaments: list };
  }

  dispose(): void {
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
  }

  private armT10Timer(t: Tournament): void {
    this.clearTimer();
    if (t.status !== 'active' || t.notifiedT10 || t.pcIds.length === 0) return;
    const startMs = Date.parse(t.startAt);
    if (!Number.isFinite(startMs)) return;

    const nowMs = (this.d.now ?? Date.now)();
    // Already started (late launch, program restart during the tournament): "starts in 10 minutes" would be wrong.
    if (startMs <= nowMs) return;
    const fireAtMs = startMs - T10_MS;
    const delayMs = Math.max(0, fireAtMs - nowMs);
    if (delayMs === 0) {
      void this.fireT10Notify(t.id);
      return;
    }
    // Cap timeout within Node's 32-bit signed int range.
    const clampedDelay = Math.min(2_147_483_647, delayMs);
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      void this.fireT10Notify(t.id);
    }, clampedDelay);
    this.notifyTimer.unref?.();
  }

  private async fireT10Notify(tournamentId: string): Promise<void> {
    const active = this.d.store.get(tournamentId);
    if (!active || active.status !== 'active' || active.notifiedT10) return;
    const validPcIds = new Set(this.d.getPcs().map((p) => p.id));
    const targetIds = active.pcIds.filter((id) => validPcIds.has(id) && this.d.getRuntime(id).link === 'online');

    this.d.store.save({ ...active, notifiedT10: true });
    const list = this.d.store.list();
    this.emit('changed', list);

    const minutes = Math.max(1, Math.min(10, Math.round((Date.parse(active.startAt) - (this.d.now ?? Date.now)()) / 60_000) || 10));
    const msg = L`${active.name}${active.game ? ` (${active.game})` : ''} — початок за ${minutes} хв`;
    await Promise.allSettled(
      targetIds.map((pcId) =>
        this.d.notifyPc(pcId, {
          title: L`Турнір VADE`,
          message: msg,
          timeoutSec: 25,
        }),
      ),
    );
  }
}
