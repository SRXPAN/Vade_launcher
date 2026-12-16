import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Lock,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldOff,
  Trash2,
  Workflow,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  defaultBuiltinRules,
  defaultRulesConfig,
  RULE_ACTION_IDS,
  RULE_COMPARE_OPS,
  RULE_CONDITION_KINDS,
  RULE_EVENT_TYPES,
  type AppSettings,
  type AutomationRule,
  type DisplayStatus,
  type PcRecord,
  type PcRuntime,
  type RuleActionId,
  type RuleActionStep,
  type RuleCompareOp,
  type RuleCondition,
  type RuleEventType,
  type RuleRunLogEntry,
  type RuleRunOutcome,
  type RulesConfig,
  type RulesEngineStatus,
} from '@vade/protocol';
import { localizeMessage } from '../shared/l10n';
import { TV_DAY_KEY, TV_DAY_ORDER } from './tv/tvParts';
import { api, errorText } from './api';
import { fmtDateTime, zonesOf } from './format';
import { useI18n } from './i18n';
import { useRole } from './role';
import { LoadFailed, Modal, PageHead, Segmented, Switch, useToast } from './ui';
import { needsSaveReview, RuleSaveReview, RuleVizBody, RuleVizSection, saveRiskLevel, type RuleVizData } from './viz/RulesViz';

interface Props {
  pcs: PcRecord[];
  settings: AppSettings;
  runtimes: Record<number, PcRuntime>;
}

const EVENT_KEY: Record<RuleEventType, string> = {
  'pc.error_in_session': 'rules.event.pc.error_in_session',
  'pc.offline': 'rules.event.pc.offline',
  'pc.disk_crit': 'rules.event.pc.disk_crit',
  'tv.screen_offline': 'rules.event.tv.screen_offline',
  'occupancy.changed': 'rules.event.occupancy.changed',
};

const COND_KEY: Record<RuleCondition['kind'], string> = {
  occupancy_pct: 'rules.cond.occupancy_pct',
  time_range: 'rules.cond.time_range',
  day_of_week: 'rules.cond.day_of_week',
  zone: 'rules.cond.zone',
  pc_state: 'rules.cond.pc_state',
};

const ACTION_KEY: Record<RuleActionId, string> = {
  'hall.open': 'rules.action.hall.open',
  'hall.close': 'rules.action.hall.close',
  'pc.wol': 'rules.action.pc.wol',
  'pc.clean_logins': 'rules.action.pc.clean_logins',
  'queue.start': 'rules.action.queue.start',
  'tv.ensure_server': 'rules.action.tv.ensure_server',
  'tv.set_scene': 'rules.action.tv.set_scene',
  'tv.prune_expired': 'rules.action.tv.prune_expired',
  'display.power': 'rules.action.display.power',
  'screen.reload': 'rules.action.screen.reload',
  'diag.screenshot': 'rules.action.diag.screenshot',
  'diag.restart_launcher': 'rules.action.diag.restart_launcher',
  'pc.incident_recover': 'rules.action.pc.incident_recover',
  'pc.set_service_note': 'rules.action.pc.set_service_note',
  'notify.alert': 'rules.action.notify.alert',
};

const OUTCOME_KEY: Record<RuleRunOutcome, string> = {
  executed: 'rules.outcome.executed',
  dry_run: 'rules.outcome.dry_run',
  skipped_cooldown: 'rules.outcome.skipped_cooldown',
  skipped_rate_limit: 'rules.outcome.skipped_rate_limit',
  skipped_stopped: 'rules.outcome.skipped_stopped',
  error: 'rules.outcome.error',
};

const PC_STATE_OPTIONS: Array<DisplayStatus | 'occupied' | 'free'> = [
  'occupied',
  'free',
  'error',
  'offline',
  'online',
  'sleeping',
  'cleaning',
  'updating',
];

function createEmptyRule(existingIds: string[]): AutomationRule {
  let idx = existingIds.length + 1;
  while (existingIds.includes(`custom-${idx}`)) idx++;
  return {
    id: `custom-${idx}`,
    name: '',
    description: '',
    enabled: false,
    when: { kind: 'event', event: 'pc.error_in_session' },
    if: [],
    then: [{ action: 'notify.alert', args: { level: 'warn', title: 'Alert', message: 'Rule triggered' } }],
    cooldownMin: 15,
  };
}

function defaultCondition(kind: RuleCondition['kind'], defaultZone: string): RuleCondition {
  switch (kind) {
    case 'occupancy_pct':
      return { kind: 'occupancy_pct', op: '>=', value: 70 };
    case 'time_range':
      return { kind: 'time_range', from: '20:00', to: '23:59' };
    case 'day_of_week':
      return { kind: 'day_of_week', days: [5, 6, 0] };
    case 'zone':
      return { kind: 'zone', zone: defaultZone };
    case 'pc_state':
      return { kind: 'pc_state', state: 'error', minCount: 1 };
  }
}

const OUTCOME_BADGE: Record<RuleRunOutcome, string> = {
  executed: 'st-online',
  dry_run: 'st-updating',
  skipped_cooldown: 'st-cleaning',
  skipped_rate_limit: 'st-cleaning',
  skipped_stopped: 'st-error',
  error: 'st-error',
};

export function RulesView({ pcs, settings, runtimes }: Props) {
  const { t, locale } = useI18n();
  const tr = useCallback((k: string, p?: Record<string, string | number>) => t(k as never, p), [t]);
  const toast = useToast();
  const { isOwner, requireOwner, openUnlock } = useRole();

  const [config, setConfig] = useState<RulesConfig>(() => defaultRulesConfig());
  const [status, setStatus] = useState<RulesEngineStatus | null>(null);
  const [logs, setLogs] = useState<RuleRunLogEntry[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadSeq, setLoadSeq] = useState(0);
  const [editing, setEditing] = useState<{ rule: AutomationRule; isNew: boolean } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [vizId, setVizId] = useState<string | null>(null);
  const [vizTick, setVizTick] = useState(0);

  const zones = useMemo(() => zonesOf(pcs), [pcs]);
  const vizData = useMemo<RuleVizData>(
    () => ({ pcs, runtimes, settings, engine: { dryRun: config.dryRun, stopped: config.stopped } }),
    [pcs, runtimes, settings, config.dryRun, config.stopped],
  );

  useEffect(() => {
    void Promise.all([api.getRulesConfig(), api.getRulesStatus(), api.getRulesLogs()])
      .then(([cfg, st, lg]) => {
        setConfig(cfg);
        setStatus(st);
        setLogs(lg);
        setLoadError(null);
        setLoaded(true);
      })
      // Never show the built-in default rules instead of the real ones: the next switch would save them.
      .catch((e) => setLoadError(errorText(e)));
    const offCfg = api.onRulesConfigChanged(setConfig);
    const offSt = api.onRulesStatusChanged(setStatus);
    const offLogs = api.onRulesLogsChanged(setLogs);
    return () => {
      offCfg();
      offSt();
      offLogs();
    };
  }, [loadSeq]);

  const persistConfig = (next: RulesConfig) => {
    requireOwner(tr('rules.unlockHint'), () => {
      void api
        .saveRulesConfig(next)
        .then((saved) => {
          setConfig(saved);
          toast('ok', tr('rules.savedToast'));
        })
        .catch((e) => toast('error', errorText(e)));
    });
  };

  const toggleRuleEnabled = (ruleId: string, enabled: boolean) => {
    const next: RulesConfig = {
      ...config,
      rules: config.rules.map((r) => (r.id === ruleId ? { ...r, enabled } : r)),
    };
    persistConfig(next);
  };

  const handleToggleKillSwitch = () => {
    if (!config.stopped) {
      void api
        .setRulesStopped(true)
        .then((saved) => {
          setConfig(saved);
          toast('warn', tr('rules.stoppedToast'));
        })
        .catch((e) => toast('error', errorText(e)));
      return;
    }
    requireOwner(tr('rules.unlockHint'), () => {
      void api
        .setRulesStopped(false)
        .then((saved) => {
          setConfig(saved);
          toast('ok', tr('rules.resumedToast'));
        })
        .catch((e) => toast('error', errorText(e)));
    });
  };

  const handleToggleDryRun = (dryRun: boolean) => {
    requireOwner(tr('rules.unlockHint'), () => {
      void api
        .setRulesDryRun(dryRun)
        .then((saved) => setConfig(saved))
        .catch((e) => toast('error', errorText(e)));
    });
  };

  const handleRunNow = (rule: AutomationRule, dryRun: boolean) => {
    requireOwner(tr('rules.unlockHint'), () => {
      setBusyId(`${rule.id}:${dryRun ? 'dry' : 'real'}`);
      void api
        .runRuleNow(rule.id, dryRun)
        .then((entry) => {
          toast(
            entry.outcome === 'error' || entry.outcome === 'skipped_stopped' ? 'warn' : 'ok',
            tr('rules.triggeredToast', { name: localizeMessage(rule.name), outcome: tr(OUTCOME_KEY[entry.outcome]) }),
          );
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setBusyId(null));
    });
  };

  const handleDeleteRule = (ruleId: string) => {
    const next: RulesConfig = {
      ...config,
      rules: config.rules.filter((r) => r.id !== ruleId),
    };
    persistConfig(next);
  };

  const handleRestoreBuiltins = () => {
    const builtins = defaultBuiltinRules();
    const existingIds = new Set(config.rules.map((r) => r.id));
    const missing = builtins.filter((b) => !existingIds.has(b.id));
    if (missing.length === 0) return;
    persistConfig({
      ...config,
      rules: [...config.rules, ...missing],
    });
  };

  const handleClearLogs = () => {
    requireOwner(tr('rules.unlockHint'), () => {
      void api
        .clearRulesLogs()
        .then(setLogs)
        .catch((e) => toast('error', errorText(e)));
    });
  };

  const renderWhenSummary = (rule: AutomationRule): string => {
    const w = rule.when;
    if (w.kind === 'event') {
      const base = tr(EVENT_KEY[w.event]);
      return w.event === 'tv.screen_offline' && w.offlineMin ? `${base} (${w.offlineMin}m)` : base;
    }
    const mode =
      w.relativeTo === 'open'
        ? `${tr('rules.whenSchedModeOpen')} (${(w.offsetMin ?? 0) >= 0 ? '+' : ''}${w.offsetMin ?? 0}m)`
        : w.relativeTo === 'close'
          ? `${tr('rules.whenSchedModeClose')} (${(w.offsetMin ?? 0) >= 0 ? '+' : ''}${w.offsetMin ?? 0}m)`
          : w.time ?? '—';
    return `${tr('rules.whenKindSchedule')}: ${mode}`;
  };

  const renderConditionSummary = (c: RuleCondition): string => {
    switch (c.kind) {
      case 'occupancy_pct':
        return `${tr(COND_KEY[c.kind])} ${c.op} ${c.value}%${c.zone ? ` [${c.zone}]` : ''}`;
      case 'time_range':
        return `${tr(COND_KEY[c.kind])}: ${c.from}–${c.to}`;
      case 'day_of_week':
        return `${tr(COND_KEY[c.kind])}: ${c.days.map((d) => tr(TV_DAY_KEY[d])).join(', ')}`;
      case 'zone':
        return `${tr(COND_KEY[c.kind])}: ${c.zone}`;
      case 'pc_state':
        return `${tr(COND_KEY[c.kind])}: ${c.state}${c.minCount ? ` ×${c.minCount}` : ''}${c.zone ? ` [${c.zone}]` : ''}`;
    }
  };

  const usedPerMin = status?.actionsLastMinute ?? 0;
  const maxPerMin = status?.maxActionsPerMin ?? config.maxActionsPerMin;
  const enabledCount = config.rules.filter((r) => r.enabled).length;

  if (!loaded) {
    return loadError ? (
      <LoadFailed error={loadError} onRetry={() => setLoadSeq((n) => n + 1)} />
    ) : (
      <div className="loading">{t('app.loading')}</div>
    );
  }

  return (
    <div className="page">
      <PageHead hint={tr('rules.subtitle')}>
        <div className="row-actions">
          <span className="pill">
            <Zap size={12} /> {tr('rules.enabledBadge', { enabled: enabledCount, total: config.rules.length })}
          </span>
          <span className="pill mono">
            {tr('rules.rateBadge', { used: usedPerMin, limit: maxPerMin })}
          </span>
          <button
            type="button"
            className={`btn small ${config.stopped ? 'primary' : 'danger'}`}
            onClick={handleToggleKillSwitch}
          >
            {config.stopped ? <ShieldAlert size={14} /> : <ShieldOff size={14} />}
            {config.stopped ? tr('rules.agentStoppedBtn') : tr('rules.stopAgentBtn')}
          </button>
        </div>
      </PageHead>

      {!isOwner && (
        <div className="notice warn" style={{ marginBottom: 16, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={16} />
            <div>
              <strong>{tr('role.unlockTitle')}:</strong> {tr('rules.unlockHint')}
            </div>
          </div>
          <button type="button" className="btn small" onClick={() => openUnlock(tr('rules.unlockHint'))}>
            <Lock size={13} /> {tr('tv.unlockBtn')}
          </button>
        </div>
      )}

      <section className="section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Switch on={config.dryRun} onChange={handleToggleDryRun} label={tr('rules.dryRunLabel')} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{tr('rules.dryRunLabel')}</div>
            <div className="hint" style={{ margin: 0 }}>{tr('rules.dryRunDesc')}</div>
          </div>
          <span className="spacer" />
          <button type="button" className="btn small" onClick={handleRestoreBuiltins}>
            <RotateCcw size={13} /> {tr('rules.resetDefaultsBtn')}
          </button>
          <button
            type="button"
            className="btn small primary"
            onClick={() =>
              requireOwner(tr('rules.unlockHint'), () =>
                setEditing({ rule: createEmptyRule(config.rules.map((r) => r.id)), isNew: true }),
              )
            }
          >
            <Plus size={14} /> {tr('rules.addRuleBtn')}
          </button>
        </div>
      </section>

      <RuleVizSection rules={config.rules} selectedId={vizId} onSelect={setVizId} data={vizData} revealTick={vizTick} tr={tr} />

      <section className="section">
        {config.rules.length === 0 ? (
          <div className="hint">{tr('rules.emptyRules')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {config.rules.map((rule) => (
              <div
                key={rule.id}
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-2)',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  opacity: rule.enabled ? 1 : 0.84,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <Switch
                    on={rule.enabled}
                    onChange={(nextOn) => toggleRuleEnabled(rule.id, nextOn)}
                    label={localizeMessage(rule.name)}
                  />
                  <strong style={{ fontSize: 14 }}>{localizeMessage(rule.name)}</strong>
                  {rule.builtin && <span className="pill">{tr('rules.builtinTag')}</span>}
                  <span className="pill mono">{tr('rules.cooldownLabel', { min: rule.cooldownMin })}</span>
                  <span className="spacer" />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        setVizId(rule.id);
                        setVizTick((n) => n + 1);
                      }}
                    >
                      <Workflow size={13} /> {tr('rulesViz.panel.showBtn')}
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      disabled={busyId !== null}
                      onClick={() => handleRunNow(rule, true)}
                    >
                      <FlaskConical size={13} /> {tr('rules.dryTestBtn')}
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      disabled={busyId !== null || config.stopped}
                      onClick={() => handleRunNow(rule, false)}
                    >
                      <Play size={13} /> {tr('rules.runNowBtn')}
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        requireOwner(tr('rules.unlockHint'), () =>
                          setEditing({ rule: structuredClone(rule), isNew: false }),
                        )
                      }
                    >
                      <Pencil size={13} /> {tr('rules.editBtn')}
                    </button>
                    {!rule.builtin && (
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => handleDeleteRule(rule.id)}
                        title={tr('rules.deleteBtn')}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {rule.description && <div className="dim" style={{ fontSize: 12.5 }}>{localizeMessage(rule.description)}</div>}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12.5 }}>
                  <span className="pill">
                    <strong>{tr('rules.whenLabel')}:</strong>&nbsp;{renderWhenSummary(rule)}
                  </span>
                  <span className="pill">
                    <strong>{tr('rules.ifLabel')}:</strong>&nbsp;
                    {rule.if.length > 0 ? rule.if.map(renderConditionSummary).join(' · ') : tr('rules.noConditions')}
                  </span>
                  <span className="pill">
                    <strong>{tr('rules.thenLabel')}:</strong>&nbsp;
                    {rule.then.map((a) => tr(ACTION_KEY[a.action])).join(' → ')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>{tr('rules.logTitle')}</h2>
          <span className="pill">{logs.length}</span>
          <span className="spacer" />
          {logs.length > 0 && (
            <button type="button" className="btn small" onClick={handleClearLogs}>
              <Trash2 size={13} /> {tr('rules.clearLogsBtn')}
            </button>
          )}
        </div>

        {logs.length === 0 ? (
          <div className="hint" style={{ marginBottom: 0 }}>{tr('rules.emptyLogs')}</div>
        ) : (
          <div className="plan-wrap" style={{ maxHeight: 340 }}>
            <table className="scan">
              <thead>
                <tr>
                  <th>{tr('rules.colTime')}</th>
                  <th>{tr('rules.colRule')}</th>
                  <th>{tr('rules.colTrigger')}</th>
                  <th>{tr('rules.colOutcome')}</th>
                  <th>{tr('rules.colSummary')}</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((entry) => (
                  <tr key={entry.id}>
                    <td className="mono dim" style={{ whiteSpace: 'nowrap' }}>
                      {fmtDateTime(entry.ts, locale, tr('common.todayTime'))}
                    </td>
                    <td>
                      <strong>{entry.ruleName}</strong>
                    </td>
                    <td className="mono dim">{entry.trigger}</td>
                    <td>
                      <span className={`badge ${OUTCOME_BADGE[entry.outcome]}`}>
                        {entry.outcome === 'executed' ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                        {tr(OUTCOME_KEY[entry.outcome])}
                      </span>
                    </td>
                    <td className="dim">{entry.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <RuleEditorModal
          initial={editing.rule}
          isNew={editing.isNew}
          zones={zones}
          viz={vizData}
          tr={tr}
          onClose={() => setEditing(null)}
          onSave={(savedRule) => {
            const nextRules = editing.isNew
              ? [...config.rules, savedRule]
              : config.rules.map((r) => (r.id === savedRule.id ? savedRule : r));
            persistConfig({ ...config, rules: nextRules });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function RuleEditorModal(props: {
  initial: AutomationRule;
  isNew: boolean;
  zones: string[];
  viz: RuleVizData;
  tr: (k: string, p?: Record<string, string | number>) => string;
  onClose: () => void;
  onSave: (rule: AutomationRule) => void;
}) {
  const { initial, isNew, zones, viz, tr, onClose, onSave } = props;
  const [rule, setRule] = useState<AutomationRule>(() => structuredClone(initial));
  // Visual v2: saving shows "before → after" first when the rule's behaviour changes.
  const [review, setReview] = useState(false);
  const before = isNew ? null : initial;
  const reviewRisk = review ? saveRiskLevel(rule, viz) : 'ok';

  if (review) {
    return (
      <Modal
        wide
        title={tr('rulesViz.review.title')}
        icon={<Workflow size={18} color="var(--accent)" />}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setReview(false)}>
              {tr('rulesViz.review.back')}
            </button>
            <span className="spacer" />
            <button type="button" className={`btn ${reviewRisk === 'err' ? 'warn-solid' : 'primary'}`} onClick={() => onSave(rule)}>
              {reviewRisk === 'err' ? tr('rulesViz.review.saveAnyway') : tr('common.save')}
            </button>
          </>
        }
      >
        <RuleSaveReview before={before} after={rule} data={viz} tr={tr} />
      </Modal>
    );
  }

  const patchWhen = (nextWhen: AutomationRule['when']) => setRule((prev) => ({ ...prev, when: nextWhen }));
  const defaultZone = zones[0] ?? 'Regular';

  const schedMode =
    rule.when.kind === 'schedule'
      ? rule.when.relativeTo === 'open'
        ? 'open'
        : rule.when.relativeTo === 'close'
          ? 'close'
          : 'fixed'
      : 'fixed';

  return (
    <Modal
      wide
      title={isNew ? tr('rules.modalCreateTitle') : tr('rules.modalEditTitle')}
      icon={<Zap size={18} color="var(--accent)" />}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {tr('common.cancel')}
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="btn primary"
            disabled={!rule.name.trim() || rule.then.length === 0}
            onClick={() => (needsSaveReview(before, rule) ? setReview(true) : onSave(rule))}
          >
            {tr('common.save')}
          </button>
        </>
      }
    >
      <RuleVizBody rule={rule} data={viz} tr={tr} />
      <div className="form-grid" style={{ marginBottom: 14 }}>
        <div className="field full">
          <label>{tr('rules.fieldName')}</label>
          <input
            className="input"
            value={rule.name}
            maxLength={120}
            onChange={(e) => setRule((r) => ({ ...r, name: e.target.value }))}
          />
        </div>
        <div className="field full">
          <label>{tr('rules.fieldDesc')}</label>
          <input
            className="input"
            value={rule.description ?? ''}
            maxLength={240}
            onChange={(e) => setRule((r) => ({ ...r, description: e.target.value }))}
          />
        </div>
        <div className="field">
          <label>{tr('rules.fieldCooldown')}</label>
          <input
            className="input mono"
            type="number"
            min={0}
            max={1440}
            value={rule.cooldownMin}
            onChange={(e) => setRule((r) => ({ ...r, cooldownMin: Math.max(0, Number(e.target.value) || 0) }))}
          />
        </div>
        <div className="field" style={{ justifyContent: 'center' }}>
          <label>{tr('rules.fieldEnabled')}</label>
          <Switch on={rule.enabled} onChange={(enabled) => setRule((r) => ({ ...r, enabled }))} label={tr('rules.fieldEnabled')} />
        </div>
      </div>

      {/* WHEN */}
      <div className="section" style={{ marginBottom: 12, padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <strong>{tr('rules.whenLabel')}</strong>
          <Segmented<'event' | 'schedule'>
            value={rule.when.kind}
            options={[
              { value: 'event', label: tr('rules.whenKindEvent') },
              { value: 'schedule', label: tr('rules.whenKindSchedule') },
            ]}
            onChange={(kind) =>
              patchWhen(
                kind === 'event'
                  ? { kind: 'event', event: 'pc.error_in_session' }
                  : { kind: 'schedule', time: '09:50' },
              )
            }
          />
        </div>

        {rule.when.kind === 'event' ? (
          <div className="form-grid">
            <div className="field full">
              <label>{tr('rules.whenEventLabel')}</label>
              <select
                className="input"
                value={rule.when.event}
                onChange={(e) =>
                  patchWhen({
                    kind: 'event',
                    event: e.target.value as RuleEventType,
                    ...(e.target.value === 'tv.screen_offline' ? { offlineMin: 5 } : {}),
                  })
                }
              >
                {RULE_EVENT_TYPES.map((ev) => (
                  <option key={ev} value={ev}>
                    {tr(EVENT_KEY[ev])}
                  </option>
                ))}
              </select>
            </div>
            {rule.when.event === 'tv.screen_offline' && (
              <div className="field">
                <label>{tr('rules.whenOfflineMin')}</label>
                <input
                  className="input mono"
                  type="number"
                  min={1}
                  max={120}
                  value={rule.when.offlineMin ?? 5}
                  onChange={(e) =>
                    patchWhen({
                      kind: 'event',
                      event: 'tv.screen_offline',
                      offlineMin: Math.max(1, Number(e.target.value) || 5),
                    })
                  }
                />
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Segmented<'fixed' | 'open' | 'close'>
              value={schedMode}
              options={[
                { value: 'fixed', label: tr('rules.whenSchedModeFixed') },
                { value: 'open', label: tr('rules.whenSchedModeOpen') },
                { value: 'close', label: tr('rules.whenSchedModeClose') },
              ]}
              onChange={(mode) => {
                if (rule.when.kind !== 'schedule') return;
                if (mode === 'fixed') {
                  patchWhen({ kind: 'schedule', time: rule.when.time ?? '09:50', days: rule.when.days });
                } else {
                  patchWhen({
                    kind: 'schedule',
                    relativeTo: mode,
                    offsetMin: mode === 'open' ? -10 : 0,
                    time: rule.when.time ?? (mode === 'open' ? '09:50' : '23:55'),
                    days: rule.when.days,
                  });
                }
              }}
            />

            <div className="form-grid">
              <div className="field">
                <label>{tr('rules.whenTimeLabel')}</label>
                <input
                  className="input mono"
                  type="time"
                  value={rule.when.time ?? '09:50'}
                  onChange={(e) =>
                    rule.when.kind === 'schedule' && patchWhen({ ...rule.when, time: e.target.value })
                  }
                />
              </div>
              {rule.when.relativeTo && (
                <div className="field">
                  <label>{tr('rules.whenOffsetLabel')}</label>
                  <input
                    className="input mono"
                    type="number"
                    min={-180}
                    max={180}
                    value={rule.when.offsetMin ?? 0}
                    onChange={(e) =>
                      rule.when.kind === 'schedule' &&
                      patchWhen({ ...rule.when, offsetMin: Number(e.target.value) || 0 })
                    }
                  />
                </div>
              )}
            </div>

            <div className="field">
              <label>{tr('rules.whenDaysLabel')}</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {TV_DAY_ORDER.map((day) => {
                  const active = (rule.when.kind === 'schedule' && rule.when.days?.includes(day)) || false;
                  return (
                    <button
                      key={day}
                      type="button"
                      className={`btn small${active ? ' primary' : ''}`}
                      onClick={() => {
                        if (rule.when.kind !== 'schedule') return;
                        const cur = rule.when.days ?? [];
                        const next = cur.includes(day) ? cur.filter((d) => d !== day) : [...cur, day].sort((a, b) => a - b);
                        patchWhen({ ...rule.when, days: next.length ? next : undefined });
                      }}
                    >
                      {tr(TV_DAY_KEY[day])}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* IF */}
      <div className="section" style={{ marginBottom: 12, padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <strong>{tr('rules.ifLabel')}</strong>
          <span className="spacer" />
          <button
            type="button"
            className="btn small"
            onClick={() =>
              setRule((r) => ({ ...r, if: [...r.if, defaultCondition('occupancy_pct', defaultZone)] }))
            }
          >
            <Plus size={13} /> {tr('rules.addConditionBtn')}
          </button>
        </div>

        {rule.if.length === 0 ? (
          <div className="hint" style={{ margin: 0 }}>{tr('rules.noConditions')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {rule.if.map((cond, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  padding: 8,
                  borderRadius: 6,
                  background: 'var(--bg-2)',
                  border: '1px solid var(--border)',
                }}
              >
                <select
                  className="input"
                  style={{ maxWidth: 190 }}
                  value={cond.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as RuleCondition['kind'];
                    setRule((r) => ({
                      ...r,
                      if: r.if.map((c, i) => (i === idx ? defaultCondition(nextKind, defaultZone) : c)),
                    }));
                  }}
                >
                  {RULE_CONDITION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {tr(COND_KEY[k])}
                    </option>
                  ))}
                </select>

                {cond.kind === 'occupancy_pct' && (
                  <>
                    <select
                      className="input mono"
                      style={{ width: 72 }}
                      value={cond.op}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) => (i === idx ? { ...cond, op: e.target.value as RuleCompareOp } : c)),
                        }))
                      }
                    >
                      {RULE_COMPARE_OPS.map((op) => (
                        <option key={op} value={op}>{op}</option>
                      ))}
                    </select>
                    <input
                      className="input mono"
                      style={{ width: 80 }}
                      type="number"
                      min={0}
                      max={100}
                      placeholder={tr('rules.condValueLabel')}
                      value={cond.value}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) => (i === idx ? { ...cond, value: Number(e.target.value) || 0 } : c)),
                        }))
                      }
                    />
                    <input
                      className="input"
                      style={{ width: 130 }}
                      placeholder={tr('rules.condZoneOptional')}
                      value={cond.zone ?? ''}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) =>
                            i === idx ? { ...cond, zone: e.target.value.trim() || undefined } : c,
                          ),
                        }))
                      }
                    />
                  </>
                )}

                {cond.kind === 'time_range' && (
                  <>
                    <input
                      className="input mono"
                      style={{ width: 110 }}
                      type="time"
                      value={cond.from}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) => (i === idx ? { ...cond, from: e.target.value } : c)),
                        }))
                      }
                    />
                    <input
                      className="input mono"
                      style={{ width: 110 }}
                      type="time"
                      value={cond.to}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) => (i === idx ? { ...cond, to: e.target.value } : c)),
                        }))
                      }
                    />
                  </>
                )}

                {cond.kind === 'day_of_week' && (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {TV_DAY_ORDER.map((day) => {
                      const active = cond.days.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          className={`btn small${active ? ' primary' : ''}`}
                          onClick={() => {
                            const nextDays = active ? cond.days.filter((d) => d !== day) : [...cond.days, day].sort((a, b) => a - b);
                            if (nextDays.length === 0) return;
                            setRule((r) => ({
                              ...r,
                              if: r.if.map((c, i) => (i === idx ? { ...cond, days: nextDays } : c)),
                            }));
                          }}
                        >
                          {tr(TV_DAY_KEY[day])}
                        </button>
                      );
                    })}
                  </div>
                )}

                {cond.kind === 'zone' && (
                  <input
                    className="input"
                    style={{ width: 160 }}
                    placeholder={tr('rules.argZone')}
                    value={cond.zone}
                    onChange={(e) =>
                      setRule((r) => ({
                        ...r,
                        if: r.if.map((c, i) => (i === idx ? { ...cond, zone: e.target.value } : c)),
                      }))
                    }
                  />
                )}

                {cond.kind === 'pc_state' && (
                  <>
                    <select
                      className="input"
                      style={{ width: 130 }}
                      aria-label={tr('rules.condStateLabel')}
                      value={cond.state}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) =>
                            i === idx ? { ...cond, state: e.target.value as DisplayStatus | 'occupied' | 'free' } : c,
                          ),
                        }))
                      }
                    >
                      {PC_STATE_OPTIONS.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                    <input
                      className="input mono"
                      style={{ width: 90 }}
                      type="number"
                      min={1}
                      max={500}
                      placeholder={tr('rules.condMinCount')}
                      value={cond.minCount ?? ''}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) =>
                            i === idx ? { ...cond, minCount: e.target.value ? Number(e.target.value) : undefined } : c,
                          ),
                        }))
                      }
                    />
                    <input
                      className="input"
                      style={{ width: 130 }}
                      placeholder={tr('rules.condZoneOptional')}
                      value={cond.zone ?? ''}
                      onChange={(e) =>
                        setRule((r) => ({
                          ...r,
                          if: r.if.map((c, i) =>
                            i === idx ? { ...cond, zone: e.target.value.trim() || undefined } : c,
                          ),
                        }))
                      }
                    />
                  </>
                )}

                <span className="spacer" />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setRule((r) => ({ ...r, if: r.if.filter((_, i) => i !== idx) }))}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* THEN */}
      <div className="section" style={{ marginBottom: 0, padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <strong>{tr('rules.thenLabel')}</strong>
          <span className="spacer" />
          <button
            type="button"
            className="btn small"
            onClick={() => setRule((r) => ({ ...r, then: [...r.then, { action: 'notify.alert', args: {} }] }))}
          >
            <Plus size={13} /> {tr('rules.addActionBtn')}
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rule.then.map((step, idx) => (
            <ActionStepEditor
              key={idx}
              step={step}
              tr={tr}
              canRemove={rule.then.length > 1}
              onChange={(nextStep) =>
                setRule((r) => ({ ...r, then: r.then.map((a, i) => (i === idx ? nextStep : a)) }))
              }
              onRemove={() => setRule((r) => ({ ...r, then: r.then.filter((_, i) => i !== idx) }))}
            />
          ))}
        </div>
      </div>
    </Modal>
  );
}

function ActionStepEditor(props: {
  step: RuleActionStep;
  tr: (k: string, p?: Record<string, string | number>) => string;
  canRemove: boolean;
  onChange: (next: RuleActionStep) => void;
  onRemove: () => void;
}) {
  const { step, tr, canRemove, onChange, onRemove } = props;
  const args = step.args ?? {};
  const setArg = (key: string, val: unknown) => {
    const nextArgs = { ...args };
    if (val === '' || val === undefined) delete nextArgs[key];
    else nextArgs[key] = val;
    onChange({ ...step, args: nextArgs });
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        padding: 8,
        borderRadius: 6,
        background: 'var(--bg-2)',
        border: '1px solid var(--border)',
      }}
    >
      <select
        className="input"
        style={{ maxWidth: 280 }}
        value={step.action}
        onChange={(e) => onChange({ action: e.target.value as RuleActionId, args: {} })}
      >
        {RULE_ACTION_IDS.map((id) => (
          <option key={id} value={id}>
            {tr(ACTION_KEY[id])}
          </option>
        ))}
      </select>

      {(step.action === 'tv.set_scene' || step.action === 'hall.open') && (
        <input
          className="input mono"
          style={{ width: 130 }}
          placeholder={tr('rules.argScene')}
          value={typeof args.scene === 'string' ? args.scene : ''}
          onChange={(e) => setArg('scene', e.target.value)}
        />
      )}

      {step.action === 'hall.open' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={args.powerTv !== false}
            onChange={(e) => setArg('powerTv', e.target.checked)}
          />
          {tr('rules.argPowerTv')}
        </label>
      )}

      {(step.action === 'tv.set_scene' || step.action === 'screen.reload' || step.action === 'display.power') && (
        <input
          className="input mono"
          style={{ width: 120 }}
          placeholder={tr('rules.argScreenId')}
          value={typeof args.screenId === 'string' ? args.screenId : ''}
          onChange={(e) => setArg('screenId', e.target.value)}
        />
      )}

      {(step.action === 'pc.wol' || step.action === 'pc.clean_logins' || step.action === 'queue.start') && (
        <input
          className="input"
          style={{ width: 120 }}
          placeholder={tr('rules.argZone')}
          value={typeof args.zone === 'string' ? args.zone : ''}
          onChange={(e) => setArg('zone', e.target.value)}
        />
      )}

      {step.action === 'display.power' && (
        <select
          className="input"
          style={{ width: 100 }}
          aria-label={tr('rules.argPowerState')}
          value={args.state === 'off' ? 'off' : 'on'}
          onChange={(e) => setArg('state', e.target.value)}
        >
          <option value="on">on</option>
          <option value="off">off</option>
        </select>
      )}

      {(step.action === 'diag.restart_launcher' || step.action === 'pc.incident_recover') && (
        <select
          className="input"
          style={{ width: 110 }}
          aria-label={tr('rules.argApp')}
          value={args.app === 'riot' ? 'riot' : 'steam'}
          onChange={(e) => setArg('app', e.target.value)}
        >
          <option value="steam">steam</option>
          <option value="riot">riot</option>
        </select>
      )}

      {(step.action === 'pc.incident_recover' || step.action === 'pc.set_service_note') && (
        <input
          className="input"
          style={{ minWidth: 180, flex: 1 }}
          placeholder={tr('rules.argNote')}
          value={typeof args.note === 'string' ? args.note : ''}
          onChange={(e) => setArg('note', e.target.value)}
        />
      )}

      {step.action === 'tv.prune_expired' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={args.publish !== false}
            onChange={(e) => setArg('publish', e.target.checked)}
          />
          {tr('rules.argPublish')}
        </label>
      )}

      {step.action === 'notify.alert' && (
        <input
          className="input"
          style={{ minWidth: 200, flex: 1 }}
          placeholder={tr('rules.argMessage')}
          value={typeof args.message === 'string' ? args.message : ''}
          onChange={(e) => setArg('message', e.target.value)}
        />
      )}

      {canRemove && (
        <button type="button" className="icon-btn" onClick={onRemove}>
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}
