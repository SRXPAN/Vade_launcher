/**
 * Central action registry mapping RuleActionId steps to real launcher & agent operations.
 */
import {
  DEFAULT_TV_SCREEN_ID,
  deriveDisplayStatus,
  isDisplayPc,
  isPcScheduled,
  isForScreen,
  isSlideExpired,
  switchTvScene,
  type AppSettings,
  type AuditAction,
  type DiagActionResult,
  type DiagScreenshotResult,
  type DisplayActionResult,
  type DisplayPowerState,
  type PcRecord,
  type PcRuntime,
  type RestartLauncherApp,
  type RuleActionStep,
  type RuleStepResult,
  type TvDisplayConfig,
} from '@vade/protocol';
import type {
  ActionResult,
  PcAction,
  PcServiceNoteInput,
  QueueStartRequest,
  TvPublishResult,
  TvScreenCommand,
  TvScreenCommandResult,
  TvServerStatus,
} from '../shared/api';
import {
  collectOpenHallIssues,
  partitionCloseHallPcs,
  partitionOpenHallPcs,
} from '../shared/shiftMacros';
import type { ClubEventPayload, RuleAlertEvent } from './eventBus';
import { L, localizeMessage } from '../shared/l10n';

export interface ActionContext {
  getPcs: () => PcRecord[];
  getRuntime: (id: number) => PcRuntime | undefined;
  getSettings: () => AppSettings;
  wake: (id: number, reason: string) => Promise<void>;
  runAction: (action: PcAction, ids: number[]) => Promise<ActionResult[]>;
  startQueue: (req: QueueStartRequest) => { ok: boolean; error?: string };
  setServiceNote: (pcId: number, note: PcServiceNoteInput | null) => Promise<void> | void;
  diagScreenshot: (pcId: number) => Promise<DiagScreenshotResult>;
  diagRestartLauncher: (pcId: number, app: RestartLauncherApp) => Promise<DiagActionResult>;
  displayPower: (pcId: number, state: DisplayPowerState) => Promise<DisplayActionResult>;
  displayReload: (pcId: number) => Promise<DisplayActionResult>;
  getTvConfig: () => TvDisplayConfig;
  saveTvConfig: (cfg: TvDisplayConfig) => TvDisplayConfig;
  ensureTvServer: () => Promise<TvServerStatus>;
  sendTvScreenCommand: (screenId: string, command: TvScreenCommand) => TvScreenCommandResult;
  publishTvConfig: () => Promise<TvPublishResult>;
  emitAlert: (alert: Omit<RuleAlertEvent, 'id' | 'ts'>) => RuleAlertEvent;
  onAudit?: (action: AuditAction, targets: string[], details?: string) => void;
  sleep?: (ms: number) => Promise<void>;
  incidentVerifyWaitMs?: number;
}

export interface ActionExecEnv {
  ruleId: string;
  event?: ClubEventPayload;
}

function interpolateTemplate(tpl: string, env: ActionExecEnv): string {
  const map: Record<string, string> = {
    pcId: env.event?.pcId != null ? String(env.event.pcId) : '—',
    zone: env.event?.zone ?? '—',
    screenId: env.event?.screenId ?? DEFAULT_TV_SCREEN_ID,
    offlineMin: env.event?.offlineMin != null ? String(env.event.offlineMin) : '—',
    occupancyPct: env.event?.occupancyPct != null ? String(env.event.occupancyPct) : '—',
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => map[k] ?? '');
}

/** The scene named by id, type or name; with `screenId` only among the scenes meant for that TV. */
function findSceneId(cfg: TvDisplayConfig, ref: string, screenId?: string): string | null {
  const clean = ref.trim().toLowerCase();
  if (!clean) return null;
  const scenes = screenId === undefined ? cfg.scenes : cfg.scenes.filter((s) => isForScreen(s, screenId));
  const byId = scenes.find((s) => s.id.toLowerCase() === clean);
  if (byId) return byId.id;
  const byType = scenes.find((s) => s.type.toLowerCase() === clean);
  if (byType) return byType.id;
  const byName = scenes.find((s) => s.name.trim().toLowerCase() === clean);
  return byName ? byName.id : null;
}

function applySceneToScreens(cfg: TvDisplayConfig, sceneRef: string, targetScreenId?: string): { next: TvDisplayConfig; updated: number; sceneId: string | null } {
  const sceneId = findSceneId(cfg, sceneRef);
  if (!sceneId) return { next: cfg, updated: 0, sceneId: null };
  const next = structuredClone(cfg);
  let updated = 0;
  if (!Array.isArray(next.screens) || next.screens.length === 0) {
    next.screens = [{ id: DEFAULT_TV_SCREEN_ID, name: 'Main TV', sceneId }];
    return { next, updated: 1, sceneId };
  }
  for (const s of next.screens) {
    if (targetScreenId && s.id !== targetScreenId) continue;
    // Each TV gets the matching scene that is meant for it, visible at once even while its schedule shows another one.
    const own = findSceneId(next, sceneRef, s.id);
    if (!own) continue;
    const before = `${s.sceneId}|${s.override?.sceneId ?? ''}|${s.override?.until ?? ''}`;
    switchTvScene(next, s.id, own);
    if (`${s.sceneId}|${s.override?.sceneId ?? ''}|${s.override?.until ?? ''}` !== before) updated++;
  }
  return { next, updated, sceneId };
}

function resolveTargetPcIds(args: Record<string, unknown>, ctx: ActionContext, env: ActionExecEnv): number[] {
  if (typeof args.pcId === 'number' && Number.isInteger(args.pcId)) return [args.pcId];
  const zone = typeof args.zone === 'string' && args.zone.trim() ? args.zone.trim().toLowerCase() : '';
  if (zone) {
    return ctx
      .getPcs()
      .filter((p) => !isDisplayPc(p, ctx.getRuntime(p.id)) && p.zone.toLowerCase() === zone)
      .map((p) => p.id);
  }
  if (env.event?.pcId != null) return [env.event.pcId];
  return ctx
    .getPcs()
    .filter((p) => !isDisplayPc(p, ctx.getRuntime(p.id)))
    .map((p) => p.id);
}

export class ActionRegistry {
  constructor(private readonly ctx: ActionContext) {}

  async execute(step: RuleActionStep, env: ActionExecEnv): Promise<RuleStepResult> {
    const args = step.args ?? {};
    const ctx = this.ctx;

    try {
      switch (step.action) {
        case 'hall.open': {
          const zone = typeof args.zone === 'string' && args.zone.trim() ? args.zone.trim() : 'all';
          const pcs = ctx.getPcs();
          const { scopedPcs, activePcs, alreadyOnline, toWake, onlineDisplays, offlineDisplays, skippedRepair } =
            partitionOpenHallPcs(pcs, ctx.getRuntime, zone);
          const wakeIds = [...toWake.map((p) => p.id), ...offlineDisplays.filter((d) => d.mac).map((d) => d.id)];
          if (wakeIds.length > 0) {
            await ctx.runAction('wake', wakeIds);
          }

          let tvServerOk = true;
          try {
            const tvSt = await ctx.ensureTvServer();
            tvServerOk = tvSt.running || !tvSt.enabled;
          } catch {
            tvServerOk = false;
          }

          const sceneRef = typeof args.scene === 'string' ? args.scene : 'map_promo';
          const sceneApplied = applySceneToScreens(ctx.getTvConfig(), sceneRef);
          if (sceneApplied.updated > 0) {
            ctx.saveTvConfig(sceneApplied.next);
          }

          let poweredDisplays = 0;
          if (args.powerTv !== false) {
            for (const disp of onlineDisplays) {
              const pr = await ctx.displayPower(disp.id, 'on').catch(() => ({ ok: false, message: 'err' }));
              if (pr.ok) poweredDisplays++;
            }
          }

          const { lowHzRows, issueRows } = collectOpenHallIssues(
            scopedPcs,
            alreadyOnline,
            ctx.getRuntime,
            ctx.getSettings().alerts,
          );
          const warnCount = lowHzRows.length + issueRows.length + skippedRepair.length;
          const summary = L`Готові ПК: ${alreadyOnline.length}/${activePcs.length}, WoL: ${wakeIds.length}, TV-сервер: ${tvServerOk ? 'OK' : 'err'}, дисплеїв увімк.: ${poweredDisplays}/${onlineDisplays.length}, попереджень: ${warnCount}`;
          ctx.emitAlert({
            level: warnCount > 0 ? 'warn' : 'info',
            title: L`Підготовка залу до відкриття`,
            message: summary,
            ruleId: env.ruleId,
          });
          ctx.onAudit?.('shift.open', wakeIds.map(String), `rule:${env.ruleId}`);
          return { action: step.action, ok: true, message: summary };
        }

        case 'hall.close': {
          const { freeOnline, occupied, onlineDisplays, gamingPcs } = partitionCloseHallPcs(ctx.getPcs(), ctx.getRuntime);
          let cleanedOk = 0;
          if (freeOnline.length > 0) {
            const cleanRes = await ctx.runAction('clean-logins', freeOnline.map((p) => p.id));
            cleanedOk = cleanRes.filter((r) => r.ok).length;
          }

          let queueStarted = false;
          if (args.startQueue !== false) {
            const settings = ctx.getSettings();
            const schedIds = gamingPcs.filter((p) => isPcScheduled(settings, p)).map((p) => p.id);
            if (schedIds.length > 0) {
              queueStarted = ctx.startQueue({
                pcIds: schedIds,
                mode: 'manual',
              }).ok;
            }
          }

          const nightScene = typeof args.nightScene === 'string' && args.nightScene.trim() ? args.nightScene.trim() : 'night';
          const sceneApplied = applySceneToScreens(ctx.getTvConfig(), nightScene);
          if (sceneApplied.updated > 0) {
            ctx.saveTvConfig(sceneApplied.next);
          }

          let poweredOffDisplays = 0;
          if (args.powerOffTv !== false) {
            for (const disp of onlineDisplays) {
              const pr = await ctx.displayPower(disp.id, 'off').catch(() => ({ ok: false, message: 'err' }));
              if (pr.ok) poweredOffDisplays++;
            }
          }

          const summary = L`Очищено вільних: ${cleanedOk}/${freeOnline.length} (зайняті ${occupied.length} пропущено), черга: ${queueStarted ? L`так` : L`ні`}, нічна сцена: ${sceneApplied.sceneId ?? '—'}, TV вимк.: ${poweredOffDisplays}/${onlineDisplays.length}`;
          ctx.onAudit?.('shift.close', freeOnline.map((p) => String(p.id)), `rule:${env.ruleId}`);
          return { action: step.action, ok: true, message: summary };
        }

        case 'pc.wol': {
          const zone = typeof args.zone === 'string' && args.zone.trim() ? args.zone.trim().toLowerCase() : '';
          const ids = resolveTargetPcIds(args, ctx, env).filter((id) => {
            const pc = ctx.getPcs().find((p) => p.id === id);
            if (!pc || !pc.mac) return false;
            if (zone && pc.zone.toLowerCase() !== zone) return false;
            return ctx.getRuntime(id)?.link !== 'online';
          });
          if (ids.length === 0) return { action: step.action, ok: true, message: L`Усі цільові ПК вже онлайн або без MAC` };
          const res = await ctx.runAction('wake', ids);
          const okCount = res.filter((r) => r.ok).length;
          return { action: step.action, ok: okCount > 0, message: L`WoL надіслано: ${okCount}/${ids.length}` };
        }

        case 'pc.clean_logins': {
          const ids = resolveTargetPcIds(args, ctx, env).filter((id) => {
            const rt = ctx.getRuntime(id);
            return rt?.link === 'online' && rt.status?.occupancy === 'free';
          });
          if (ids.length === 0) return { action: step.action, ok: true, message: L`Немає вільних онлайн-ПК для очищення` };
          const res = await ctx.runAction('clean-logins', ids);
          const okCount = res.filter((r) => r.ok).length;
          return { action: step.action, ok: okCount === ids.length, message: L`Очищено логінів: ${okCount}/${ids.length}` };
        }

        case 'queue.start': {
          const settings = ctx.getSettings();
          const mode = args.mode === 'manual' ? 'manual' : 'test';
          const ids = resolveTargetPcIds(args, ctx, env).filter((id) => {
            const pc = ctx.getPcs().find((p) => p.id === id);
            return pc ? isPcScheduled(settings, pc) : false;
          });
          if (ids.length === 0) return { action: step.action, ok: true, message: L`Немає ПК у розкладі для черги` };
          const started = ctx.startQueue({ pcIds: ids, mode });
          return {
            action: step.action,
            ok: started.ok,
            message: started.ok ? L`Чергу (${mode}) запущено для ${ids.length} ПК` : started.error || L`Черга зайнята`,
          };
        }

        case 'tv.ensure_server': {
          const st = await ctx.ensureTvServer();
          return { action: step.action, ok: st.running, message: st.running ? L`TV-сервер працює (порт ${st.port})` : st.error || L`TV-сервер не запущено` };
        }

        case 'tv.set_scene': {
          const sceneRef = typeof args.scene === 'string' ? args.scene : 'map_promo';
          const screenId = typeof args.screenId === 'string' && args.screenId.trim() ? args.screenId.trim() : undefined;
          const applied = applySceneToScreens(ctx.getTvConfig(), sceneRef, screenId);
          if (!applied.sceneId) {
            return { action: step.action, ok: false, message: L`Сцену "${sceneRef}" не знайдено` };
          }
          ctx.saveTvConfig(applied.next);
          return { action: step.action, ok: true, message: L`Встановлено сцену "${applied.sceneId}" (оновлено екранів: ${applied.updated})` };
        }

        case 'tv.prune_expired': {
          const cfg = ctx.getTvConfig();
          const now = new Date();
          const kept = cfg.slides.filter((s) => !isSlideExpired(s, now));
          const removed = cfg.slides.length - kept.length;
          if (removed === 0) {
            return { action: step.action, ok: true, message: L`Прострочених банерів немає` };
          }
          const next = { ...structuredClone(cfg), slides: kept };
          ctx.saveTvConfig(next);
          let pubMsg = '';
          if (args.publish !== false) {
            const pub = await ctx.publishTvConfig();
            pubMsg = pub.ok ? L`, опубліковано на сайт` : L`, помилка публікації: ${pub.errorCode ?? 'error'}`;
          }
          return { action: step.action, ok: true, message: L`Видалено прострочених банерів: ${removed}${pubMsg}` };
        }

        case 'display.power': {
          const state: DisplayPowerState = args.state === 'off' ? 'off' : 'on';
          const screenFilter = typeof args.screenId === 'string' && args.screenId.trim() ? args.screenId.trim() : undefined;
          const displays = ctx
            .getPcs()
            .filter((p) => isDisplayPc(p, ctx.getRuntime(p.id)) && (!screenFilter || (p.screenId || DEFAULT_TV_SCREEN_ID) === screenFilter));
          const online = displays.filter((p) => ctx.getRuntime(p.id)?.link === 'online');
          if (online.length === 0) return { action: step.action, ok: true, message: L`Немає онлайн дисплей-ПК` };
          let okCount = 0;
          const methods = new Set<string>();
          for (const d of online) {
            const res = await ctx.displayPower(d.id, state).catch(() => ({ ok: false, method: undefined, message: 'err' }));
            if (res.ok) {
              okCount++;
              if (res.method) methods.add(res.method);
            }
          }
          return {
            action: step.action,
            ok: okCount > 0,
            message: L`Живлення TV (${state}): ${okCount}/${online.length} (${[...methods].join(', ') || 'none'})`,
          };
        }

        case 'screen.reload': {
          const screenId =
            (typeof args.screenId === 'string' && args.screenId.trim()) ||
            env.event?.screenId ||
            DEFAULT_TV_SCREEN_ID;
          const cmdRes = ctx.sendTvScreenCommand(screenId, 'reload');
          let dispReloaded = 0;
          for (const dp of ctx.getPcs()) {
            if (!isDisplayPc(dp, ctx.getRuntime(dp.id))) continue;
            if ((dp.screenId || DEFAULT_TV_SCREEN_ID) !== screenId) continue;
            if (ctx.getRuntime(dp.id)?.link !== 'online') continue;
            const r = await ctx.displayReload(dp.id).catch(() => ({ ok: false }));
            if (r.ok) dispReloaded++;
          }
          return {
            action: step.action,
            ok: cmdRes.ok || dispReloaded > 0,
            message: L`Перезавантаження "${screenId}": SSE=${cmdRes.delivered}, дисплей-агент=${dispReloaded}`,
          };
        }

        case 'diag.screenshot': {
          const pcId = typeof args.pcId === 'number' ? args.pcId : env.event?.pcId;
          if (!pcId) return { action: step.action, ok: false, message: L`Не вказано ПК для скріншоту` };
          const shot = await ctx.diagScreenshot(pcId);
          return { action: step.action, ok: true, message: L`Скріншот ПК №${pcId}: ${shot.width}×${shot.height}` };
        }

        case 'diag.restart_launcher': {
          const pcId = typeof args.pcId === 'number' ? args.pcId : env.event?.pcId;
          if (!pcId) return { action: step.action, ok: false, message: L`Не вказано ПК для перезапуску лаунчера` };
          const app: RestartLauncherApp = args.app === 'riot' ? 'riot' : 'steam';
          const res = await ctx.diagRestartLauncher(pcId, app);
          return { action: step.action, ok: res.ok, message: res.message };
        }

        case 'pc.incident_recover': {
          const pcId = typeof args.pcId === 'number' ? args.pcId : env.event?.pcId;
          if (!pcId) return { action: step.action, ok: false, message: L`Не вказано ПК для розбору інциденту` };
          let shotMsg = L`без скріншоту`;
          try {
            const shot = await ctx.diagScreenshot(pcId);
            shotMsg = L`скріншот ${shot.width}×${shot.height}`;
          } catch (e) {
            shotMsg = L`скріншот не вдався (${e instanceof Error ? e.message : String(e)})`;
          }

          const app: RestartLauncherApp = args.app === 'riot' ? 'riot' : 'steam';
          let restartRes: DiagActionResult;
          try {
            restartRes = await ctx.diagRestartLauncher(pcId, app);
          } catch (e) {
            restartRes = { ok: false, message: e instanceof Error ? e.message : String(e) };
          }

          const waitMs = ctx.incidentVerifyWaitMs ?? 2000;
          if (waitMs > 0 && ctx.sleep) {
            await ctx.sleep(waitMs);
          }

          const currentStatus = deriveDisplayStatus(ctx.getRuntime(pcId));
          const resolved = restartRes.ok && currentStatus !== 'error';
          if (resolved) {
            return {
              action: step.action,
              ok: true,
              message: L`ПК №${pcId} відновлено (${shotMsg}, ${app}: ${restartRes.message})`,
            };
          }

          const noteText =
            typeof args.note === 'string' && args.note.trim()
              ? args.note.trim()
              : L`Авто-сервіс: помилка під час сесії (${app}: ${restartRes.message})`;
          await ctx.setServiceNote(pcId, { outOfService: true, text: noteText, author: 'RulesEngine' });
          ctx.emitAlert({
            level: 'crit',
            title: L`Інцидент на ПК №${pcId}`,
            message: L`${shotMsg}; перезапуск ${app} не допоміг (${restartRes.message}) — виставлено статус «Сервіс»`,
            ruleId: env.ruleId,
          });
          ctx.onAudit?.('pc.repair_set', [String(pcId)], noteText);
          return {
            action: step.action,
            ok: false,
            message: L`ПК №${pcId} переведено в «Сервіс» (${shotMsg}, ${app} не допоміг)`,
          };
        }

        case 'pc.set_service_note': {
          const pcId = typeof args.pcId === 'number' ? args.pcId : env.event?.pcId;
          if (!pcId) return { action: step.action, ok: false, message: L`Не вказано ПК для нотатки` };
          const text = interpolateTemplate(typeof args.note === 'string' ? args.note : L`Позначено правилом автоматизації`, env);
          const outOfService = args.outOfService !== false;
          await ctx.setServiceNote(pcId, { outOfService, text, author: 'RulesEngine' });
          return { action: step.action, ok: true, message: L`ПК №${pcId}: нотатку збережено (сервіс=${outOfService})` };
        }

        case 'notify.alert': {
          const level = args.level === 'crit' ? 'crit' : args.level === 'info' ? 'info' : 'warn';
          const title = interpolateTemplate(typeof args.title === 'string' && args.title.trim() ? localizeMessage(args.title) : L`Автоматизація`, env);
          const message = interpolateTemplate(typeof args.message === 'string' && args.message.trim() ? localizeMessage(args.message) : L`Спрацювало правило`, env);
          ctx.emitAlert({ level, title, message, ruleId: env.ruleId });
          return { action: step.action, ok: true, message: `${title}: ${message}` };
        }
      }
    } catch (e) {
      return {
        action: step.action,
        ok: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }
}
