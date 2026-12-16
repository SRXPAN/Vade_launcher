import { EventEmitter } from 'node:events';
import {
  evaluateRuleConditions,
  getWarsawClockParts,
  matchesRuleSchedule,
  RULES_MAX_ACTIONS_PER_MIN,
  type AuditAction,
  type AutomationRule,
  type PcRecord,
  type PcRuntime,
  type RuleRunLogEntry,
  type RuleRunOutcome,
  type RulesConfig,
  type RulesEngineStatus,
  type RuleStepResult,
  type SiteContentHours,
} from '@vade/protocol';
import type { ActionRegistry } from './actionRegistry';
import type { ClubEventPayload } from './eventBus';
import type { RulesStore } from './rulesStore';
import { L, localizeMessage } from '../shared/l10n';

const SCHEDULE_TICK_MS = 30_000;
const RATE_WINDOW_MS = 60_000;

export interface RulesEngineDeps {
  store: RulesStore;
  registry: ActionRegistry;
  getPcs: () => PcRecord[];
  getRuntime: (id: number) => PcRuntime | undefined;
  getClubHours?: () => SiteContentHours | undefined;
  onAudit?: (action: AuditAction, targets: string[], details?: string) => void;
  now?: () => number;
}

export class RulesEngine extends EventEmitter<{
  config: [RulesConfig];
  status: [RulesEngineStatus];
  logs: [RuleRunLogEntry[]];
}> {
  private readonly now: () => number;
  private readonly lastFiredAt = new Map<string, number>();
  private readonly lastScheduleMinute = new Map<string, string>();
  private actionTimestamps: number[] = [];
  private timer: NodeJS.Timeout | null = null;
  private logSeq = 1;

  constructor(private readonly d: RulesEngineDeps) {
    super();
    this.now = d.now ?? (() => Date.now());
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tickSchedule();
    }, SCHEDULE_TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getConfig(): RulesConfig {
    return this.d.store.getConfig();
  }

  getLogs(): RuleRunLogEntry[] {
    return this.d.store.getLogs();
  }

  status(): RulesEngineStatus {
    const cfg = this.d.store.getConfig();
    this.pruneActionWindow(this.now());
    return {
      stopped: cfg.stopped,
      dryRun: cfg.dryRun,
      maxActionsPerMin: Math.min(RULES_MAX_ACTIONS_PER_MIN, cfg.maxActionsPerMin),
      actionsLastMinute: this.actionTimestamps.length,
      enabledCount: cfg.rules.filter((r) => r.enabled).length,
      totalCount: cfg.rules.length,
    };
  }

  saveConfig(next: unknown): RulesConfig {
    const saved = this.d.store.saveConfig(next);
    this.d.onAudit?.('rules.save', [], `${saved.rules.length} rules (stopped=${saved.stopped}, dryRun=${saved.dryRun})`);
    this.emit('config', saved);
    this.emit('status', this.status());
    return saved;
  }

  setStopped(stopped: boolean): RulesConfig {
    const cur = this.d.store.getConfig();
    if (cur.stopped === stopped) return cur;
    const saved = this.d.store.saveConfig({ ...cur, stopped });
    this.d.onAudit?.('rules.kill_switch', [], stopped ? 'stopped' : 'resumed');
    this.emit('config', saved);
    this.emit('status', this.status());
    return saved;
  }

  setDryRun(dryRun: boolean): RulesConfig {
    const cur = this.d.store.getConfig();
    if (cur.dryRun === dryRun) return cur;
    const saved = this.d.store.saveConfig({ ...cur, dryRun });
    this.d.onAudit?.('rules.dry_run_toggle', [], dryRun ? 'enabled' : 'disabled');
    this.emit('config', saved);
    this.emit('status', this.status());
    return saved;
  }

  clearLogs(): RuleRunLogEntry[] {
    const next = this.d.store.clearLogs();
    this.emit('logs', next);
    return next;
  }

  private pruneActionWindow(nowMs: number): void {
    const cutoff = nowMs - RATE_WINDOW_MS;
    if (this.actionTimestamps.length > 0 && this.actionTimestamps[0] <= cutoff) {
      this.actionTimestamps = this.actionTimestamps.filter((ts) => ts > cutoff);
    }
  }

  private effectiveLimit(cfg: RulesConfig): number {
    return Math.min(RULES_MAX_ACTIONS_PER_MIN, Math.max(1, cfg.maxActionsPerMin));
  }

  /** Processes an emitted club event across all matching enabled rules. */
  async handleEvent(ev: ClubEventPayload): Promise<RuleRunLogEntry[]> {
    const cfg = this.d.store.getConfig();
    const nowDate = new Date(this.now());
    const results: RuleRunLogEntry[] = [];

    for (const rule of cfg.rules) {
      if (!rule.enabled || rule.when.kind !== 'event' || rule.when.event !== ev.type) continue;
      if (ev.type === 'tv.screen_offline' && rule.when.offlineMin !== undefined) {
        if ((ev.offlineMin ?? 0) < rule.when.offlineMin) continue;
      }
      const matched = evaluateRuleConditions(rule.if, {
        now: nowDate,
        pcs: this.d.getPcs(),
        runtimes: this.d.getRuntime,
        eventPcId: ev.pcId,
        eventZone: ev.zone,
        eventScreenId: ev.screenId,
      });
      if (!matched) continue;

      const entry = await this.executeRule(rule, cfg, { trigger: `event:${ev.type}`, event: ev });
      results.push(entry);
    }
    return results;
  }

  /** Evaluates schedule-triggered rules once per Europe/Warsaw clock minute. */
  async tickSchedule(nowDate = new Date(this.now())): Promise<RuleRunLogEntry[]> {
    const cfg = this.d.store.getConfig();
    const hours = this.d.getClubHours?.();
    const parts = getWarsawClockParts(nowDate);
    const results: RuleRunLogEntry[] = [];

    for (const rule of cfg.rules) {
      if (!rule.enabled || rule.when.kind !== 'schedule') continue;
      if (!matchesRuleSchedule(rule.when, nowDate, hours)) continue;
      if (this.lastScheduleMinute.get(rule.id) === parts.minuteKey) continue;
      this.lastScheduleMinute.set(rule.id, parts.minuteKey);

      const matched = evaluateRuleConditions(rule.if, {
        now: nowDate,
        pcs: this.d.getPcs(),
        runtimes: this.d.getRuntime,
      });
      if (!matched) continue;

      const entry = await this.executeRule(rule, cfg, { trigger: `schedule:${parts.minuteKey}` });
      results.push(entry);
    }
    return results;
  }

  /** Manually runs a rule from UI/tests (respects global kill switch; bypasses cooldown). */
  async runRuleNow(ruleId: string, opts?: { dryRun?: boolean }): Promise<RuleRunLogEntry> {
    const cfg = this.d.store.getConfig();
    const rule = cfg.rules.find((r) => r.id === ruleId);
    if (!rule) throw new Error(L`Правило "${ruleId}" не знайдено`);
    return this.executeRule(rule, cfg, {
      trigger: 'manual',
      forceDryRun: opts?.dryRun === true,
      ignoreCooldown: true,
    });
  }

  private async executeRule(
    rule: AutomationRule,
    cfg: RulesConfig,
    opts: { trigger: string; event?: ClubEventPayload; forceDryRun?: boolean; ignoreCooldown?: boolean },
  ): Promise<RuleRunLogEntry> {
    const nowMs = this.now();
    const ts = new Date(nowMs).toISOString();
    const dryRun = cfg.dryRun || opts.forceDryRun === true;
    const id = `run-${nowMs}-${this.logSeq++}`;

    if (cfg.stopped) {
      return this.recordLog({
        id,
        ts,
        ruleId: rule.id,
        ruleName: rule.name,
        trigger: opts.trigger,
        dryRun,
        outcome: 'skipped_stopped',
        actionsAttempted: rule.then.length,
        actionsExecuted: 0,
        steps: [],
        summary: L`Виконання заблоковано: увімкнено глобальний вимикач «Зупинити агента».`,
      });
    }

    if (!opts.ignoreCooldown && rule.cooldownMin > 0) {
      const last = this.lastFiredAt.get(rule.id);
      if (last !== undefined && nowMs - last < rule.cooldownMin * 60_000) {
        const waitSec = Math.ceil((rule.cooldownMin * 60_000 - (nowMs - last)) / 1000);
        return this.recordLog({
          id,
          ts,
          ruleId: rule.id,
          ruleName: rule.name,
          trigger: opts.trigger,
          dryRun,
          outcome: 'skipped_cooldown',
          actionsAttempted: rule.then.length,
          actionsExecuted: 0,
          steps: [],
          summary: L`Пропущено через cooldown (залишилось ~${waitSec} с).`,
        });
      }
    }

    if (dryRun) {
      const steps: RuleStepResult[] = rule.then.map((step) => ({
        action: step.action,
        ok: true,
        dryRun: true,
        message: L`[dry-run] Було б виконано ${step.action}${step.args ? ` ${JSON.stringify(step.args)}` : ''}`,
      }));
      this.lastFiredAt.set(rule.id, nowMs);
      this.d.onAudit?.('rules.trigger', [rule.id], `dry-run · ${opts.trigger}`);
      return this.recordLog({
        id,
        ts,
        ruleId: rule.id,
        ruleName: rule.name,
        trigger: opts.trigger,
        dryRun: true,
        outcome: 'dry_run',
        actionsAttempted: rule.then.length,
        actionsExecuted: 0,
        steps,
        summary: L`[dry-run] Заплановано дій: ${rule.then.length}`,
      });
    }

    this.pruneActionWindow(nowMs);
    const limit = this.effectiveLimit(cfg);
    if (rule.then.length > 0 && this.actionTimestamps.length >= limit) {
      return this.recordLog({
        id,
        ts,
        ruleId: rule.id,
        ruleName: rule.name,
        trigger: opts.trigger,
        dryRun: false,
        outcome: 'skipped_rate_limit',
        actionsAttempted: rule.then.length,
        actionsExecuted: 0,
        steps: [],
        summary: L`Перевищено ліміт ${limit} дій/хв — виконання зупинено.`,
      });
    }

    const steps: RuleStepResult[] = [];
    let rateLimitedMidway = false;
    let hadError = false;

    for (const step of rule.then) {
      const curNow = this.now();
      this.pruneActionWindow(curNow);
      if (this.actionTimestamps.length >= limit) {
        rateLimitedMidway = true;
        steps.push({
          action: step.action,
          ok: false,
          message: L`Зупинено через ліміт ${limit} дій/хв`,
        });
        break;
      }

      this.actionTimestamps.push(curNow);
      const res = await this.d.registry.execute(step, { ruleId: rule.id, event: opts.event });
      steps.push(res);
      if (!res.ok) hadError = true;
    }

    this.lastFiredAt.set(rule.id, nowMs);
    const executedCount = rateLimitedMidway ? steps.length - 1 : steps.length;
    const outcome: RuleRunOutcome = rateLimitedMidway
      ? 'skipped_rate_limit'
      : hadError
        ? 'error'
        : 'executed';

    this.d.onAudit?.('rules.trigger', [rule.id], `${outcome} · ${opts.trigger}`);
    return this.recordLog({
      id,
      ts,
      ruleId: rule.id,
      ruleName: rule.name,
      trigger: opts.trigger,
      dryRun: false,
      outcome,
      actionsAttempted: rule.then.length,
      actionsExecuted: executedCount,
      steps,
      summary: steps.map((s) => s.message).join(' | ') || L`Без дій`,
    });
  }

  private recordLog(entry: RuleRunLogEntry): RuleRunLogEntry {
    const logs = this.d.store.appendLog({ ...entry, ruleName: localizeMessage(entry.ruleName) });
    this.emit('logs', logs);
    this.emit('status', this.status());
    return entry;
  }
}
