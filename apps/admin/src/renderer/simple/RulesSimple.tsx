import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { defaultRulesConfig, type RuleRunLogEntry, type RulesConfig, type SiteContentHours } from '@vade/protocol';
import { localizeMessage } from '../../shared/l10n';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import type { RulesView } from '../RulesView';
import { LoadFailed, useNow, useToast } from '../ui';
import { modeOf, modeSteps, type HelpersMode, type TvNames } from './rulesModel';
import { AllowDialog, HelpersScreen, type HelperFacts } from './rulesParts';
import './rules.css';

/** What the helpers do by themselves, whether they may, and what they did lately. Rules are made in the detailed view. */
export function RulesSimple({ pcs, settings, runtimes }: ComponentProps<typeof RulesView>) {
  const { t } = useI18n();
  const toast = useToast();
  const { requireOwner } = useRole();
  const now = useNow(30_000);
  const [config, setConfig] = useState<RulesConfig>(() => defaultRulesConfig());
  const [logs, setLogs] = useState<RuleRunLogEntry[]>([]);
  const [load, setLoad] = useState<{ ready: boolean; error: string | null; seq: number }>({ ready: false, error: null, seq: 0 });
  const [names, setNames] = useState<TvNames | undefined>();
  const [hours, setHours] = useState<SiteContentHours | undefined>();
  const [busy, setBusy] = useState(false);
  /** 'live': let all helpers act; otherwise the id of the helper to switch on */
  const [ask, setAsk] = useState<{ live: true } | { id: string } | null>(null);
  /** The PIN question may stay open for a while: a change goes on top of the newest rules */
  const latest = useRef(config);
  latest.current = config;
  /** A pause pressed while something else is being switched wins over it */
  const turn = useRef(0);

  useEffect(() => {
    let alive = true;
    void Promise.all([api.getRulesConfig(), api.getRulesLogs()])
      .then(([cfg, lg]) => {
        if (!alive) return;
        setConfig(cfg);
        setLogs(lg);
        setLoad((l) => ({ ...l, ready: true, error: null }));
      })
      // As in the detailed view: the built-in rules must not stand in for the real ones, a switch would save them.
      .catch((e) => alive && setLoad((l) => ({ ...l, error: errorText(e) })));
    const offConfig = api.onRulesConfigChanged(setConfig);
    const offLogs = api.onRulesLogsChanged(setLogs);
    return () => {
      alive = false;
      offConfig();
      offLogs();
    };
  }, [load.seq]);

  useEffect(() => {
    let alive = true;
    void api
      .getTvConfig()
      .then((c) => alive && setNames({ scenes: c.scenes, screens: c.screens }))
      .catch(() => undefined);
    // Before the first download from the website reading the content would start one; then there are no hours to know yet.
    void api
      .siteContentStatus()
      .then((s) => (s.baselinePulledAt ? api.siteContentGet() : null))
      .then((c) => alive && setHours(c?.hours))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const facts = useMemo<HelperFacts>(() => ({ hall: { pcs, runtimes, settings }, names, hours, now }), [pcs, runtimes, settings, names, hours, now]);
  const asked = useMemo(() => (ask ? config.rules.filter((r) => ('id' in ask ? r.id === ask.id : r.enabled)) : []), [ask, config.rules]);

  const applyMode = async (to: HelpersMode, from: HelpersMode) => {
    // Someone paused the helpers while the PIN was being typed: that pause was not what the person agreed to lift.
    if (to !== 'pause' && from !== 'pause' && latest.current.stopped) return toast('warn', t('ez.rules.sayPause'));
    const mine = ++turn.current;
    setBusy(true);
    try {
      for (const { flag, value } of modeSteps(latest.current, to)) {
        if (mine !== turn.current) return;
        const saved = await (flag === 'stopped' ? api.setRulesStopped(value) : api.setRulesDryRun(value));
        if (mine === turn.current) setConfig(saved);
      }
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };

  const mode = modeOf(config);
  const onMode = (to: HelpersMode) => {
    // Stopping needs no PIN and no question, like the pause button at the top of the program.
    if (to === 'pause') return void applyMode(to, mode);
    if (busy || to === mode) return;
    if (to === 'live') setAsk({ live: true });
    else requireOwner(t('ez.rules.owner'), () => void applyMode(to, mode));
  };

  const setEnabled = (id: string, on: boolean) =>
    requireOwner(t('ez.rules.owner'), () => {
      const mine = ++turn.current;
      setBusy(true);
      void (async () => {
        try {
          // The whole list is saved together with the pause, so it is read again right before.
          const cur = await api.getRulesConfig();
          const rule = cur.rules.find((r) => r.id === id);
          if (rule && mine === turn.current) {
            const saved = await api.saveRulesConfig({ ...cur, rules: cur.rules.map((r) => (r.id === id ? { ...r, enabled: on } : r)) });
            if (mine === turn.current) setConfig(saved);
            toast('ok', t(on ? 'ez.rules.turnedOn' : 'ez.rules.turnedOff', { name: localizeMessage(rule.name) }));
          }
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          if (mine === turn.current) setBusy(false);
        }
      })();
    });

  if (!load.ready) return load.error ? <LoadFailed error={load.error} onRetry={() => setLoad((l) => ({ ready: false, error: null, seq: l.seq + 1 }))} /> : <div className="loading">{t('app.loading')}</div>;

  const yes = () => {
    if (!ask) return;
    setAsk(null);
    if ('id' in ask) setEnabled(ask.id, true);
    else requireOwner(t('ez.rules.owner'), () => void applyMode('live', mode));
  };

  return (
    <>
      <HelpersScreen config={config} logs={logs} facts={facts} busy={busy} onMode={onMode} onToggle={(rule, on) => (on ? setAsk({ id: rule.id }) : setEnabled(rule.id, false))} />
      {ask && <AllowDialog rules={asked} one={'id' in ask} mode={mode} facts={facts} onYes={yes} onClose={() => setAsk(null)} />}
    </>
  );
}
