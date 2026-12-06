import { CircleCheck, CircleX, Eye, EyeOff, Globe, Info, LoaderCircle, Plug, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { buildSitePayload, deriveTvConfigUrl, type AppSettings, type PcRecord, type PcRuntime, type PublicPcStatus } from '@vade/protocol';
import type { SiteEvent, SiteStatus, SiteTestResult } from '../shared/api';
import { api, errorText } from './api';
import { fmtDateTime } from './format';
import { useI18n } from './i18n';
import { SaveBar } from './SaveBar';
import { TvRemoteStatusBox, useTvRemoteStatus } from './TvRemoteStatus';
import { Option } from './ui';
import { useDraft } from './useDraft';

interface Props {
  settings: AppSettings;
  onSaved: (s: AppSettings) => void;
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
}

const EVENT_LABEL_KEY: Record<SiteEvent, string> = {
  change: 'siteset.eventChange',
  heartbeat: 'siteset.eventHeartbeat',
  test: 'siteset.eventTest',
};

const PUBLIC_STATUS_KEY: Record<PublicPcStatus, string> = {
  free: 'siteset.pubStatus.free',
  occupied: 'siteset.pubStatus.occupied',
  reserved: 'siteset.pubStatus.reserved',
  maintenance: 'siteset.pubStatus.maintenance',
  offline: 'siteset.pubStatus.offline',
};

function fmtInterval(sec: number, tr?: (k: string, p?: Record<string, string | number>) => string): string {
  if (sec < 60) return tr ? tr('siteset.unitSec', { val: sec }) : `${sec} s`;
  if (sec < 3600) {
    const val = +(sec / 60).toFixed(1);
    return tr ? tr('siteset.unitMin', { val }) : `${val} min`;
  }
  const val = +(sec / 3600).toFixed(1);
  return tr ? tr('siteset.unitHour', { val }) : `${val} h`;
}

export function SiteView({ settings, onSaved, pcs, runtimes }: Props) {
  const { t, locale } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const { draft, update, dirty, reset, save, error, saving } = useDraft(settings, onSaved);
  const site = draft.site;
  const [status, setStatus] = useState<SiteStatus | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<SiteTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const tvEndpointUrl = deriveTvConfigUrl(settings.site.url);
  const { publishStatus: tvPublishStatus, checkingRemote: checkingTvRemote, checkRemote: checkTvRemote } = useTvRemoteStatus(tvEndpointUrl);

  useEffect(() => {
    void api.getSiteStatus().then(setStatus);
    return api.onSiteStatus(setStatus);
  }, []);

  const payload = useMemo(() => buildSitePayload(pcs, (id) => runtimes[id]), [pcs, runtimes]);
  const counts = useMemo(() => {
    const c: Record<PublicPcStatus, number> = { free: 0, occupied: 0, reserved: 0, maintenance: 0, offline: 0 };
    for (const p of payload.pcs) c[p.status]++;
    return c;
  }, [payload]);

  const heartbeatsPerDay = Math.ceil(86_400 / Math.max(15, site.heartbeatSec || 600));
  const overBudget = site.dailyLimit > 0 && heartbeatsPerDay >= site.dailyLimit;
  const usedPct = status && status.dailyLimit > 0 ? Math.min(100, (status.sentToday / status.dailyLimit) * 100) : 0;

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      setTest(await api.testSite(site.url, site.token));
    } catch (e) {
      setTestError(errorText(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="page">
      <div className="page-title">
        <h1>{t('site.title')}</h1>
        <span className="dim">{t('site.subtitle')}</span>
      </div>
      {error && <div className="errors">{error}</div>}
      <div className="cols">
        <div>
          <section className="section">
            <h2>
              <Globe size={17} /> {tr('siteset.syncTitle')}
            </h2>
            <div className="hint">
              {tr('siteset.syncHint', { debounce: site.debounceSec, interval: fmtInterval(site.heartbeatSec, tr) })}
            </div>
            <Option title={tr('siteset.syncEnabled')} on={site.enabled} onChange={(v) => update((d) => void (d.site.enabled = v))} />
            <div className="form-grid" style={{ marginTop: 6 }}>
              <div className="field full">
                <label>Webhook URL</label>
                <input
                  className="input mono"
                  value={site.url}
                  placeholder="https://our-site.com/api/club-status"
                  spellCheck={false}
                  onChange={(e) => update((d) => void (d.site.url = e.target.value))}
                />
                {site.url.startsWith('http://') && <span className="hint" style={{ color: 'var(--warn)' }}>{tr('siteset.httpWarn')}</span>}
              </div>
              <div className="field full">
                <label>API Secret / Bearer Token</label>
                <div className="key-row">
                  <input
                    className="input"
                    type={showToken ? 'text' : 'password'}
                    value={site.token}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={tr('siteset.tokenPlaceholder')}
                    onChange={(e) => update((d) => void (d.site.token = e.target.value))}
                  />
                  <button className="icon-btn" style={{ width: 32, height: 32 }} title={showToken ? tr('siteset.hide') : tr('siteset.show')} onClick={() => setShowToken((v) => !v)}>
                    {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <div className="field">
                <label>{tr('siteset.heartbeatLabel')}</label>
                <input className="input" type="number" min={15} max={86400} value={site.heartbeatSec} onChange={(e) => update((d) => void (d.site.heartbeatSec = Number(e.target.value)))} />
                <span className="hint">= {fmtInterval(site.heartbeatSec, tr)} · {tr('siteset.reqPerDay', { count: heartbeatsPerDay })}</span>
              </div>
              <div className="field">
                <label>{tr('siteset.debounceLabel')}</label>
                <input className="input" type="number" min={0} max={60} value={site.debounceSec} onChange={(e) => update((d) => void (d.site.debounceSec = Number(e.target.value)))} />
                <span className="hint">{tr('siteset.debounceHint')}</span>
              </div>
              <div className="field">
                <label>{tr('siteset.dailyLimitLabel')}</label>
                <input className="input" type="number" min={0} value={site.dailyLimit} onChange={(e) => update((d) => void (d.site.dailyLimit = Number(e.target.value)))} />
                <span className="hint">{tr('siteset.dailyLimitHint')}</span>
              </div>
            </div>
            {overBudget && (
              <div className="notice warn" style={{ marginTop: 12 }}>
                <TriangleAlert size={16} />
                <span>{tr('siteset.overBudgetWarn', { count: heartbeatsPerDay })}</span>
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
              <button className="btn" disabled={testing || !site.url.trim()} onClick={() => void runTest()}>
                {testing ? <LoaderCircle size={15} className="spin" /> : <Plug size={15} />} {tr('siteset.testBtn')}
              </button>
              {test && (
                <span className={`result-chip ${test.ok ? 's-ok' : 's-error'}`}>
                  {test.ok ? <CircleCheck size={15} /> : <CircleX size={15} />}
                  {test.status ? `HTTP ${test.status} ${test.statusText ?? ''}` : test.error} · {test.ms} {tr('siteset.msLabel')}
                </span>
              )}
              {testError && <span className="s-error">{testError}</span>}
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              {tr('siteset.testHintBefore')} <span className="mono">X-Vade-Event: test</span> {tr('siteset.testHintAfter')}
            </div>
          </section>

          <section className="section">
            <h2>{tr('siteset.sendStatusTitle')}</h2>
            {status ? (
              <>
                <div className="hint">
                  {tr('siteset.sentTodayPrefix', { day: status.day })} <strong>{status.sentToday}</strong>
                  {status.dailyLimit > 0 ? tr('siteset.sentTodayOf', { limit: status.dailyLimit }) : ''} {tr('siteset.sentTodayOk')}
                  {status.lastOkAt ? tr('siteset.sentLastOk', { time: fmtDateTime(status.lastOkAt, locale, t('common.todayTime')) }) : ''}
                </div>
                {status.dailyLimit > 0 && (
                  <div className={`meter ${usedPct >= 100 ? 'err' : usedPct >= 80 ? 'warn' : ''}`}>
                    <i style={{ width: `${usedPct}%` }} />
                  </div>
                )}
                {status.limitReached && (
                  <div className="notice warn" style={{ margin: '8px 0' }}>
                    <TriangleAlert size={16} />
                    <span>{tr('siteset.limitReachedWarn')}</span>
                  </div>
                )}
                {status.history.length === 0 ? (
                  <div className="dim" style={{ marginTop: 8 }}>
                    {status.enabled ? tr('siteset.nothingSentYet') : tr('siteset.syncDisabled')}
                  </div>
                ) : (
                  <table className="plan" style={{ marginTop: 8 }}>
                    <thead>
                      <tr>
                        <th>{t('audit.colTime')}</th>
                        <th>{tr('siteset.colEvent')}</th>
                        <th>{tr('siteset.colResult')}</th>
                        <th style={{ textAlign: 'right' }}>{tr('siteset.msLabel')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {status.history.slice(0, 10).map((a, i) => (
                        <tr key={i}>
                          <td>{new Date(a.at).toLocaleTimeString(locale)}</td>
                          <td>{tr(EVENT_LABEL_KEY[a.event])}</td>
                          <td className={a.ok ? 's-ok' : 's-error'}>{a.ok ? `HTTP ${a.status}` : a.error}</td>
                          <td style={{ textAlign: 'right' }}>{a.ms}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : (
              <div className="dim">{t('app.loading')}</div>
            )}
            <TvRemoteStatusBox
              publishStatus={tvPublishStatus}
              hasEndpoint={Boolean(tvEndpointUrl)}
              checking={checkingTvRemote}
              onCheck={() => void checkTvRemote()}
            />
          </section>
        </div>

        <div>
          <section className="section">
            <h2>
              <ShieldCheck size={17} /> {tr('siteset.whatSiteSeesTitle')}
            </h2>
            <div className="hint">
              {tr('siteset.whatSiteSeesHint')}
            </div>
            <div className="summary" style={{ margin: '4px 0 10px' }}>
              {(Object.keys(counts) as PublicPcStatus[]).map((k) => (
                <span key={k} className={`badge ${k === 'free' ? 'st-online' : k === 'occupied' ? 'st-occ' : k === 'maintenance' ? 'st-updating' : 'st-offline'}`}>
                  {tr(PUBLIC_STATUS_KEY[k])} {counts[k]}
                </span>
              ))}
            </div>
            <pre className="json">
              {JSON.stringify({ ...payload, pcs: payload.pcs.slice(0, 8) }, null, 2)}
              {payload.pcs.length > 8 ? `\n// ${tr('siteset.morePcsInArray', { count: payload.pcs.length - 8 })}` : ''}
            </pre>
            <table className="plan" style={{ marginTop: 12 }}>
              <tbody>
                <tr>
                  <td className="mono">free</td>
                  <td>{tr('siteset.statusFreeDesc')}</td>
                </tr>
                <tr>
                  <td className="mono">occupied</td>
                  <td>{tr('siteset.statusOccupiedDesc')}</td>
                </tr>
                <tr>
                  <td className="mono">maintenance</td>
                  <td>{tr('siteset.statusMaintenanceDesc')}</td>
                </tr>
                <tr>
                  <td className="mono">offline</td>
                  <td>{tr('siteset.statusOfflineDesc')}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="section">
            <h2>
              <Info size={17} /> {tr('siteset.requestTitle')}
            </h2>
            <pre className="json">{`POST ${site.url || 'https://our-site.com/api/club-status'}
Content-Type: application/json
Authorization: Bearer ${site.token ? '••••••••' : '<token>'}
X-Vade-Event: change | heartbeat | test
User-Agent: VadeLauncher/<${tr('siteset.versionPlaceholder')}>`}</pre>
            <div className="hint" style={{ marginTop: 8 }}>
              {tr('siteset.requestHint')}
            </div>
          </section>
        </div>
      </div>
      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onReset={reset} />
    </div>
  );
}
