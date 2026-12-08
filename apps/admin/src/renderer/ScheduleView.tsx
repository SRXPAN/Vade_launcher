import {
  ArrowRight,
  CalendarClock,
  Download,
  Eraser,
  Info,
  ListChecks,
  LogOut,
  Power,
  ShieldCheck,
  Trash2,
  Plus,
  User,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  BROWSER_IDS,
  BROWSER_TITLES,
  formatHHMM,
  isPcScheduled,
  LAUNCHER_IDS,
  LAUNCHER_TITLES,
  orderQueue,
  pcRunMinute,
  resolveMaintenance,
  type AfterAction,
  type AppSettings,
  type PcRecord,
  type ScheduleMode,
} from '@vade/protocol';
import { api, errorText } from './api';
import { AppIdsInput } from './AppIdsInput';
import { GuideCard } from './GuideCard';
import { NameListInput } from './NameListInput';
import { useI18n } from './i18n';
import { useRole } from './role';
import { SaveBar } from './SaveBar';
import { Option, Segmented, Switch, useToast } from './ui';
import { useDraft } from './useDraft';
import { ScheduleTimelineViz } from './viz/ScheduleTimelineViz';

interface Props {
  settings: AppSettings;
  onSaved: (s: AppSettings) => void;
  pcs: PcRecord[];
  setPcs: (pcs: PcRecord[]) => void;
}

type ScheduleCategory = 'night' | 'plan' | 'postSession' | 'cleaning' | 'detector' | 'updates';

const GUIDE_KEYS: Record<
  ScheduleCategory,
  | 'schedule.guide.night'
  | 'schedule.guide.plan'
  | 'schedule.guide.postSession'
  | 'schedule.guide.cleaning'
  | 'schedule.guide.detector'
  | 'schedule.guide.updates'
> = {
  night: 'schedule.guide.night',
  plan: 'schedule.guide.plan',
  postSession: 'schedule.guide.postSession',
  cleaning: 'schedule.guide.cleaning',
  detector: 'schedule.guide.detector',
  updates: 'schedule.guide.updates',
};

const AFTER_ACTION_KEYS: Record<AfterAction, string> = {
  none: 'afterAction.none',
  sleep: 'afterAction.sleep',
  hibernate: 'afterAction.hibernate',
  shutdown: 'afterAction.shutdown',
};

const AFTER_ACTIONS: AfterAction[] = ['none', 'sleep', 'hibernate', 'shutdown'];

export function ScheduleView({ settings, onSaved, pcs, setPcs }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const { requireOwner } = useRole();
  const { draft, update, dirty, reset, save, error, saving } = useDraft(settings, onSaved);
  const [cat, setCat] = useState<ScheduleCategory>('night');

  const s = draft.schedule;
  const m = draft.maintenance;
  const dt = draft.detector;
  const ps = draft.postSessionClean;

  const togglePcSchedule = (pc: PcRecord, on: boolean) => {
    requireOwner(t('nav.schedule'), () => {
      const overrides = { ...pc.overrides };
      if (on) delete overrides.scheduleEnabled;
      else overrides.scheduleEnabled = false;
      void api
        .savePc({ ...pc, overrides }, pc.id)
        .then((r) => {
          if (r.ok) setPcs(r.pcs);
          else toast('error', r.errors.join('\n'));
        })
        .catch((e) => toast('error', errorText(e)));
    });
  };

  const scheduledCount = pcs.filter((p) => isPcScheduled(draft, p)).length;
  const queueOrder = orderQueue(
    pcs.filter((p) => isPcScheduled(draft, p) || !s.enabled),
    s.zoneOrder,
  );
  const lastStart = pcs.length ? formatHHMM(Math.max(...pcs.map((p) => pcRunMinute(s, p.id) ?? 0))) : '—';
  const enabledCleanCount = [m.cleanTemp, m.cleanSteamLogins, m.cleanSteamCache, m.cleanUserdata, m.workshop.enabled].filter(Boolean).length;

  const firstRunMin = pcRunMinute(s, pcs[0]?.id ?? 1);
  const wolPreview = firstRunMin != null ? formatHHMM(firstRunMin - s.wolLeadMin) : '—';

  const categories: Array<{ id: ScheduleCategory; label: string; icon: ReactNode; statusDot?: boolean; badge?: string }> = [
    { id: 'night', label: tr('schedule.cat.night'), icon: <CalendarClock size={15} />, statusDot: s.enabled },
    { id: 'plan', label: tr('schedule.cat.plan'), icon: <ListChecks size={15} />, badge: `${scheduledCount}/${pcs.length}` },
    { id: 'postSession', label: tr('schedule.cat.postSession'), icon: <LogOut size={15} />, statusDot: ps.enabled },
    { id: 'cleaning', label: tr('schedule.cat.cleaning'), icon: <Eraser size={15} />, badge: `${enabledCleanCount}/5` },
    { id: 'detector', label: tr('schedule.cat.detector'), icon: <User size={15} />, statusDot: dt.enabled },
    { id: 'updates', label: tr('schedule.cat.updates'), icon: <Download size={15} />, statusDot: m.update.enabled || m.extraUpdaters.enabled },
  ];

  const renderCategoryHeader = () => {
    const active = categories.find((c) => c.id === cat)!;
    const isOn =
      cat === 'night'
        ? s.enabled
        : cat === 'postSession'
          ? ps.enabled
          : cat === 'detector'
            ? dt.enabled
            : cat === 'updates'
              ? m.update.enabled || m.extraUpdaters.enabled
              : null;

    return (
      <div className="settings-cat-head">
        <div>
          <h1>{active.label}</h1>
          <p className="settings-cat-sub">{t('schedule.subtitle')}</p>
        </div>
        {isOn !== null ? (
          <span className={`schedule-status-pill ${isOn ? 'on' : 'off'}`}>
            {isOn ? tr('schedule.statusOn') : tr('schedule.statusOff')}
          </span>
        ) : active.badge ? (
          <span className="schedule-status-pill on">{active.badge}</span>
        ) : null}
      </div>
    );
  };

  return (
    <div className="settings-layout">
      <aside className="settings-nav">
        <div className="settings-nav-head">{t('schedule.title')}</div>
        <div className="schedule-nav-sub">{t('schedule.subtitle')}</div>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`settings-nav-item ${cat === c.id ? 'active' : ''}`}
            onClick={() => setCat(c.id)}
          >
            {c.icon}
            <span>{c.label}</span>
            {c.statusDot !== undefined && <span className={`settings-nav-dot ${c.statusDot ? 'on' : 'off'}`} />}
            {c.badge !== undefined && <span className="settings-nav-badge">{c.badge}</span>}
          </button>
        ))}
      </aside>

      <div className="settings-body">
        {error && <div className="errors">{error}</div>}
        {renderCategoryHeader()}

        <GuideCard
          guideKey={`schedule.${cat}`}
          defaultText={t(GUIDE_KEYS[cat])}
          settings={settings}
          onSaved={onSaved}
        />

        {cat === 'night' && (
          <>
            <div className="schedule-flow">
              <div className="schedule-flow-step">
                <span className="schedule-flow-label">{tr('schedule.flowWol')}</span>
                <span className="schedule-flow-val mono">
                  {s.mode === 'staggered' ? wolPreview : s.startTime}
                </span>
              </div>
              <ArrowRight size={14} className="schedule-flow-arrow" />
              <div className="schedule-flow-step">
                <span className="schedule-flow-label">{tr('schedule.flowRun')}</span>
                <span className="schedule-flow-val mono">
                  {s.startTime} · {s.mode === 'queue' ? `×${s.maxConcurrentUpdates}` : tr('sched.flowStepMin', { min: s.stepMin })}
                </span>
              </div>
              <ArrowRight size={14} className="schedule-flow-arrow" />
              <div className="schedule-flow-step">
                <span className="schedule-flow-label">{tr('schedule.flowAfter')}</span>
                <span className="schedule-flow-val">
                  {tr('sched.flowAfterVal', { action: tr(AFTER_ACTION_KEYS[m.after.action]), sec: m.after.delaySec })}
                </span>
              </div>
            </div>

            <section className="section">
              <h2>
                <CalendarClock size={17} /> {tr('sched.nightTitle')}
              </h2>
              <div className="hint">
                {s.mode === 'queue'
                  ? tr('sched.nightHintQueue', { time: s.startTime, max: s.maxConcurrentUpdates })
                  : tr('sched.nightHintStaggered', { lead: s.wolLeadMin })}
              </div>
              <Option title={tr('sched.enabled')} on={s.enabled} onChange={(v) => update((d) => void (d.schedule.enabled = v))} />
              <Option
                title={tr('sched.autoSyncTitle')}
                desc={tr('sched.autoSyncDesc')}
                on={s.autoSyncTime}
                onChange={(v) => update((d) => void (d.schedule.autoSyncTime = v))}
              />
              <div className="field" style={{ margin: '6px 0 10px' }}>
                <label>{tr('sched.modeLabel')}</label>
                <Segmented<ScheduleMode>
                  value={s.mode}
                  onChange={(v) => update((d) => void (d.schedule.mode = v))}
                  options={[
                    { value: 'staggered', label: tr('sched.modeStaggered', { min: s.stepMin }) },
                    { value: 'queue', label: tr('sched.modeQueue', { max: s.maxConcurrentUpdates }) },
                  ]}
                />
              </div>
              {s.mode === 'queue' && (
                <div className="notice warn" style={{ marginBottom: 8 }}>
                  <Info size={16} />
                  <span>{tr('sched.queueNotice')}</span>
                </div>
              )}
              <div className="inline-fields" style={{ marginTop: 6 }}>
                <div className="field">
                  <label>{s.mode === 'queue' ? tr('sched.startQueue') : tr('sched.startFirstPc')}</label>
                  <input className="input" type="time" value={s.startTime} onChange={(e) => update((d) => void (d.schedule.startTime = e.target.value))} />
                </div>
                {s.mode === 'queue' ? (
                  <>
                    <div className="field">
                      <label>{tr('sched.maxConcurrent')}</label>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={10}
                        value={s.maxConcurrentUpdates}
                        onChange={(e) => update((d) => void (d.schedule.maxConcurrentUpdates = Number(e.target.value)))}
                      />
                    </div>
                    <div className="field" style={{ width: 230 }}>
                      <label>{tr('sched.zoneOrderLabel')}</label>
                      <NameListInput value={s.zoneOrder} onChange={(v) => update((d) => void (d.schedule.zoneOrder = v))} rows={2} placeholder={'Stream\nRegular'} />
                      <span className="hint">{tr('sched.zoneOrderHint')}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="field">
                      <label>{tr('sched.stepMinLabel')}</label>
                      <input className="input" type="number" min={0} max={60} value={s.stepMin} onChange={(e) => update((d) => void (d.schedule.stepMin = Number(e.target.value)))} />
                    </div>
                    <div className="field">
                      <label>{tr('sched.wolLeadLabel')}</label>
                      <input className="input" type="number" min={1} max={15} value={s.wolLeadMin} onChange={(e) => update((d) => void (d.schedule.wolLeadMin = Number(e.target.value)))} />
                    </div>
                  </>
                )}
                <div className="field">
                  <label>{tr('sched.catchUpLabel')}</label>
                  <input className="input" type="number" min={0} max={240} value={s.catchUpMin} onChange={(e) => update((d) => void (d.schedule.catchUpMin = Number(e.target.value)))} />
                  <span className="hint">{tr('sched.catchUpHint')}</span>
                </div>
              </div>
            </section>

            <section className="section">
              <h2>
                <Power size={17} /> {tr('sched.afterTitle')}
              </h2>
              <div className="form-grid">
                <div className="field">
                  <label>{tr('sched.afterActionLabel')}</label>
                  <select className="input" value={m.after.action} onChange={(e) => update((d) => void (d.maintenance.after.action = e.target.value as AfterAction))}>
                    {AFTER_ACTIONS.map((a) => (
                      <option key={a} value={a}>
                        {tr(AFTER_ACTION_KEYS[a])}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>{tr('sched.afterDelayLabel', { sec: m.after.delaySec })}</label>
                  <input
                    type="range"
                    min={30}
                    max={60}
                    step={5}
                    value={m.after.delaySec}
                    disabled={m.after.action === 'none'}
                    onChange={(e) => update((d) => void (d.maintenance.after.delaySec = Number(e.target.value)))}
                  />
                </div>
              </div>
              <div className="notice" style={{ marginTop: 12 }}>
                <Info size={16} />
                <span>{tr('sched.afterNotice')}</span>
              </div>
            </section>

            <ScheduleTimelineViz saved={settings} draft={draft} pcs={pcs} dirty={dirty} />
          </>
        )}

        {cat === 'plan' && (
          <section className="section">
            <h2>
              <ListChecks size={17} /> {t('schedule.cat.plan')}
            </h2>
            <div className="hint">
              {!s.enabled
                ? tr('sched.planDisabledHint')
                : s.mode === 'queue'
                  ? tr('sched.planQueueHint', { time: s.startTime, scheduled: scheduledCount, total: pcs.length, max: s.maxConcurrentUpdates })
                  : tr('sched.planStaggeredHint', { scheduled: scheduledCount, total: pcs.length, last: lastStart })}
            </div>
            <div className="plan-wrap">
              <table className="plan">
                <thead>
                  <tr>
                    <th>{tr('sched.colPc')}</th>
                    <th>{tr('sched.colZone')}</th>
                    {s.mode === 'queue' ? (
                      <th>{tr('sched.colQueuePos')}</th>
                    ) : (
                      <>
                        <th>WoL</th>
                        <th>{tr('sched.colStart')}</th>
                      </>
                    )}
                    <th>{tr('sched.colAfter')}</th>
                    <th style={{ textAlign: 'right' }}>{tr('sched.colScheduled')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(s.mode === 'queue' ? orderQueue(pcs, s.zoneOrder) : pcs).map((pc) => {
                    const run = pcRunMinute(s, pc.id);
                    const on = isPcScheduled(draft, pc);
                    const position = queueOrder.findIndex((p) => p.id === pc.id);
                    return (
                      <tr key={pc.id} className={on ? '' : 'off'}>
                        <td>№{pc.id}</td>
                        <td>{pc.zone}</td>
                        {s.mode === 'queue' ? (
                          <td>{position >= 0 ? <strong>{position + 1}</strong> : '—'}</td>
                        ) : (
                          <>
                            <td>{run == null ? '—' : formatHHMM(run - s.wolLeadMin)}</td>
                            <td>
                              <strong>{run == null ? '—' : formatHHMM(run)}</strong>
                            </td>
                          </>
                        )}
                        <td>
                          {tr(AFTER_ACTION_KEYS[resolveMaintenance(draft, pc).after.action])}
                          {pc.overrides?.afterAction && <span className="dim"> ({tr('sched.planIndivShort')})</span>}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <Switch on={pc.overrides?.scheduleEnabled !== false} onChange={(v) => void togglePcSchedule(pc, v)} label={tr('sched.planSwitchLabel', { id: pc.id })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {cat === 'postSession' && (
          <section className="section">
            <h2>
              <LogOut size={17} /> {tr('sched.postTitle')}
            </h2>
            <div className="hint">{tr('sched.postHint', { sec: ps.delaySec })}</div>
            <Option
              title={tr('sched.postEnabled')}
              on={ps.enabled}
              onChange={(v) => update((d) => void (d.postSessionClean.enabled = v))}
            >
              <div className="inline-fields">
                <div className="field">
                  <label>{tr('sched.postDelayLabel')}</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={600}
                    value={ps.delaySec}
                    onChange={(e) => update((d) => void (d.postSessionClean.delaySec = Number(e.target.value)))}
                  />
                </div>
              </div>
            </Option>
            <Option
              title={tr('sched.steamLoginsTitle')}
              desc={tr('sched.postSteamLoginsDesc')}
              on={ps.cleanSteamLogins}
              onChange={(v) => update((d) => void (d.postSessionClean.cleanSteamLogins = v))}
            />
            <Option
              title={tr('sched.postBrowsersTitle')}
              desc={tr('sched.postBrowsersDesc')}
              on={ps.cleanBrowsers}
              onChange={(v) => update((d) => void (d.postSessionClean.cleanBrowsers = v))}
            >
              <div className="radio-row">
                {BROWSER_IDS.map((b) => (
                  <label key={b}>
                    <input
                      type="checkbox"
                      checked={ps.browsers.includes(b)}
                      onChange={(e) =>
                        update((d) => {
                          const set = new Set(d.postSessionClean.browsers);
                          if (e.target.checked) set.add(b);
                          else set.delete(b);
                          d.postSessionClean.browsers = BROWSER_IDS.filter((x) => set.has(x));
                        })
                      }
                    />{' '}
                    {BROWSER_TITLES[b]}
                  </label>
                ))}
              </div>
            </Option>
            <div className="opt">
              <div className="opt-text">
                <div className="opt-title">{tr('sched.postLaunchersTitle')}</div>
                <div className="opt-desc">{tr('sched.postLaunchersDesc')}</div>
                <div className="opt-extra">
                  <div className="radio-row">
                    {LAUNCHER_IDS.map((id) => (
                      <label key={id}>
                        <input
                          type="checkbox"
                          checked={ps.cleanLaunchers[id]}
                          onChange={(e) => update((d) => void (d.postSessionClean.cleanLaunchers[id] = e.target.checked))}
                        />{' '}
                        {LAUNCHER_TITLES[id]}
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="field" style={{ marginTop: 6 }}>
              <label>{tr('sched.postCloseAppsLabel')}</label>
              <NameListInput value={ps.closeApps} onChange={(v) => update((d) => void (d.postSessionClean.closeApps = v))} rows={4} />
              <span className="hint">{tr('sched.postCloseAppsHint')}</span>
            </div>
            <div className="notice warn" style={{ marginTop: 10 }}>
              <Info size={16} />
              <span>{tr('sched.postSenetNotice', { min: draft.detector.idleMinutes })}</span>
            </div>
          </section>
        )}

        {cat === 'cleaning' && (
          <section className="section">
            <h2>
              <Eraser size={17} /> {tr('sched.cleanTitle')}
            </h2>
            <Option
              title="Windows TEMP"
              desc={tr('sched.cleanTempDesc')}
              on={m.cleanTemp}
              onChange={(v) => update((d) => void (d.maintenance.cleanTemp = v))}
            />
            <Option
              title={tr('sched.steamLoginsTitle')}
              desc={tr('sched.cleanSteamLoginsDesc')}
              on={m.cleanSteamLogins}
              onChange={(v) => update((d) => void (d.maintenance.cleanSteamLogins = v))}
            />
            <Option
              title={tr('sched.cleanSteamCacheTitle')}
              desc={tr('sched.cleanSteamCacheDesc')}
              on={m.cleanSteamCache}
              onChange={(v) => update((d) => void (d.maintenance.cleanSteamCache = v))}
            />
            <Option
              title="Steam userdata"
              desc={tr('sched.cleanUserdataDesc')}
              on={m.cleanUserdata}
              onChange={(v) => update((d) => void (d.maintenance.cleanUserdata = v))}
            />
            <Option
              title={tr('sched.cleanWorkshopTitle')}
              desc={tr('sched.cleanWorkshopDesc')}
              on={m.workshop.enabled}
              onChange={(v) => update((d) => void (d.maintenance.workshop.enabled = v))}
            >
              <div className="radio-row">
                <label>
                  <input type="radio" checked={m.workshop.mode === 'all'} onChange={() => update((d) => void (d.maintenance.workshop.mode = 'all'))} /> {tr('sched.cleanWorkshopAll')}
                </label>
                <label>
                  <input type="radio" checked={m.workshop.mode === 'list'} onChange={() => update((d) => void (d.maintenance.workshop.mode = 'list'))} /> {tr('sched.cleanWorkshopList')}
                </label>
              </div>
              {m.workshop.mode === 'list' && <AppIdsInput value={m.workshop.appIds} onChange={(ids) => update((d) => void (d.maintenance.workshop.appIds = ids))} placeholder="730" />}
            </Option>
          </section>
        )}

        {cat === 'detector' && (
          <section className="section">
            <h2>
              <User size={17} /> {tr('sched.detectorTitle')}
            </h2>
            <div className="hint">{tr('sched.detectorHint')}</div>
            <Option title={tr('sched.detectorEnabled')} on={dt.enabled} onChange={(v) => update((d) => void (d.detector.enabled = v))} />
            <Option
              title={tr('sched.skipOccupiedTitle')}
              desc={tr('sched.skipOccupiedDesc', { min: s.catchUpMin })}
              on={m.skipIfOccupied}
              disabled={!dt.enabled}
              onChange={(v) => update((d) => void (d.maintenance.skipIfOccupied = v))}
            />
            {dt.enabled && (
              <div className="form-grid" style={{ marginTop: 6 }}>
                <div className="field">
                  <label>{tr('sched.idleMinutesLabel')}</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={240}
                    value={dt.idleMinutes}
                    onChange={(e) => update((d) => void (d.detector.idleMinutes = Number(e.target.value)))}
                  />
                  <span className="hint">{tr('sched.idleMinutesHint')}</span>
                </div>
                <div className="field">
                  <label>{tr('sched.gameProcessesLabel')}</label>
                  <NameListInput value={dt.gameProcesses} onChange={(v) => update((d) => void (d.detector.gameProcesses = v))} rows={5} />
                  <span className="hint">{tr('sched.gameProcessesHint')}</span>
                </div>
                <div className="field">
                  <label>{tr('sched.senetProcessesLabel')}</label>
                  <NameListInput value={dt.senetProcesses} onChange={(v) => update((d) => void (d.detector.senetProcesses = v))} rows={3} placeholder={tr('sched.senetProcessesPlaceholder')} />
                </div>
                <div className="field">
                  <label>{tr('sched.senetLockTitlesLabel')}</label>
                  <NameListInput value={dt.senetLockTitles} onChange={(v) => update((d) => void (d.detector.senetLockTitles = v))} rows={3} placeholder={tr('sched.senetLockTitlesPlaceholder')} />
                </div>
                <div className="field full">
                  <div className="notice">
                    <Info size={16} />
                    <span>{tr('sched.senetNotice')}</span>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {cat === 'updates' && (
          <>
            <section className="section">
              <h2>
                <Download size={17} /> {tr('sched.steamcmdTitle')}
              </h2>
              <Option
                title={tr('sched.steamcmdEnabled')}
                desc={tr('sched.steamcmdDesc')}
                on={m.update.enabled}
                onChange={(v) => update((d) => void (d.maintenance.update.enabled = v))}
              >
                <div className="field">
                  <label>{tr('sched.steamUserLabel')}</label>
                  <input className="input" value={m.update.steamUser} onChange={(e) => update((d) => void (d.maintenance.update.steamUser = e.target.value))} />
                </div>
                <div className="radio-row">
                  <label>
                    <input type="radio" checked={m.update.mode === 'auto'} onChange={() => update((d) => void (d.maintenance.update.mode = 'auto'))} /> {tr('sched.updateModeAuto')}
                  </label>
                  <label>
                    <input type="radio" checked={m.update.mode === 'list'} onChange={() => update((d) => void (d.maintenance.update.mode = 'list'))} /> {tr('sched.updateModeList')}
                  </label>
                </div>
                {m.update.mode === 'list' && <AppIdsInput value={m.update.appIds} onChange={(ids) => update((d) => void (d.maintenance.update.appIds = ids))} />}
                <div className="field">
                  <label>{tr('sched.ignoreAppIdsLabel')}</label>
                  <AppIdsInput
                    value={m.update.ignoreAppIds}
                    onChange={(ids) => update((d) => void (d.maintenance.update.ignoreAppIds = ids))}
                    placeholder="1422450"
                  />
                  <span className="hint">{tr('sched.ignoreAppIdsHint')}</span>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Switch
                    on={m.update.treatNoSubscriptionAsError}
                    onChange={(v) => update((d) => void (d.maintenance.update.treatNoSubscriptionAsError = v))}
                    label={tr('sched.noSubErrorLabel')}
                  />
                  <span>
                    {tr('sched.noSubErrorLabel')}{' '}
                    <span className="dim">{tr('sched.noSubErrorHint')}</span>
                  </span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Switch on={m.update.validate} onChange={(v) => update((d) => void (d.maintenance.update.validate = v))} label="Validate" />
                  <span>
                    Validate <span className="dim">{tr('sched.validateHint')}</span>
                  </span>
                </label>
                <div className="notice">
                  <ShieldCheck size={16} />
                  <span>{tr('sched.steamcmdNotice')}</span>
                </div>
              </Option>
            </section>

            <section className="section">
              <h2>
                <Download size={17} /> {tr('sched.extraTitle')}
              </h2>
              <Option
                title={tr('sched.extraEnabled')}
                desc={tr('sched.extraDesc')}
                on={m.extraUpdaters.enabled}
                onChange={(v) => update((d) => void (d.maintenance.extraUpdaters.enabled = v))}
              >
                <div className="inline-fields">
                  <div className="field">
                    <label>{tr('sched.extraMinWait')}</label>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={60}
                      value={m.extraUpdaters.minWaitMin}
                      onChange={(e) => update((d) => void (d.maintenance.extraUpdaters.minWaitMin = Number(e.target.value)))}
                    />
                  </div>
                  <div className="field">
                    <label>{tr('sched.extraMaxWait')}</label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={180}
                      value={m.extraUpdaters.maxWaitMin}
                      onChange={(e) => update((d) => void (d.maintenance.extraUpdaters.maxWaitMin = Number(e.target.value)))}
                    />
                  </div>
                  <div className="field">
                    <label>{tr('sched.extraIdleKbps')}</label>
                    <input
                      className="input"
                      type="number"
                      min={10}
                      max={100000}
                      value={m.extraUpdaters.idleKbps}
                      onChange={(e) => update((d) => void (d.maintenance.extraUpdaters.idleKbps = Number(e.target.value)))}
                    />
                  </div>
                </div>
                <div className="extra-apps">
                  {m.extraUpdaters.apps.map((app, idx) => (
                    <div key={app.id || idx} className="extra-app-row">
                      <div className="extra-app-top">
                        <Switch
                          on={app.enabled}
                          onChange={(v) => update((d) => void (d.maintenance.extraUpdaters.apps[idx].enabled = v))}
                          label={app.name}
                        />
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={app.name}
                          placeholder={tr('sched.extraNamePlaceholder')}
                          onChange={(e) => update((d) => void (d.maintenance.extraUpdaters.apps[idx].name = e.target.value))}
                        />
                        <button
                          type="button"
                          className="icon-btn"
                          title={t('common.delete')}
                          onClick={() => update((d) => void d.maintenance.extraUpdaters.apps.splice(idx, 1))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <div className="extra-app-paths">
                        <input
                          className="input mono"
                          value={app.exePath}
                          placeholder="C:\Program Files\..."
                          onChange={(e) => update((d) => void (d.maintenance.extraUpdaters.apps[idx].exePath = e.target.value))}
                        />
                        <input
                          className="input mono"
                          value={app.args ?? ''}
                          placeholder={tr('sched.extraArgsPlaceholder')}
                          onChange={(e) => update((d) => void (d.maintenance.extraUpdaters.apps[idx].args = e.target.value))}
                        />
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      update((d) =>
                        void d.maintenance.extraUpdaters.apps.push({
                          id: `app-${Date.now()}`,
                          name: tr('sched.extraNewClientName'),
                          exePath: 'C:\\Program Files\\',
                          args: '',
                          enabled: true,
                        }),
                      )
                    }
                  >
                    <Plus size={14} /> {tr('sched.extraAddBtn')}
                  </button>
                </div>
              </Option>
            </section>

            <section className="section">
              <h2>{tr('sched.pathsTitle')}</h2>
              <div className="form-grid">
                <div className="field full">
                  <label>{tr('sched.steamPathLabel')}</label>
                  <input className="input mono" value={m.steamPath} onChange={(e) => update((d) => void (d.maintenance.steamPath = e.target.value))} />
                </div>
                <div className="field full">
                  <label>{tr('sched.steamcmdPathLabel')}</label>
                  <input className="input mono" value={m.steamcmdDir} onChange={(e) => update((d) => void (d.maintenance.steamcmdDir = e.target.value))} />
                  <span className="hint">{tr('sched.steamcmdPathHint')}</span>
                </div>
              </div>
            </section>
          </>
        )}

        <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onReset={reset} />
      </div>
    </div>
  );
}
