import { Camera, Check, CircleCheck, CircleX, Copy, ExternalLink, LoaderCircle, Pencil, Plus, Power, PowerOff, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEFAULT_TV_SCREEN_ID, TV_LIMITS, type DiagScreenshotResult, type PcRecord, type TvLang } from '@vade/protocol';
import { api, errorText } from '../api';
import { fmtDateTime, nextFreeId, zonesOf } from '../format';
import { GuideCard } from '../GuideCard';
import { PcEditor } from '../PcEditor';
import { TvRemoteStatusBox } from '../TvRemoteStatus';
import { tvLogLevelText, tvLogText, tvPublishErrorText, tvServerErrorText } from '../tvText';
import { Modal, Option, Segmented } from '../ui';
import { clampInt, fmtLogTime, safeQrDataUrl } from './tvHelpers';
import type { TvStudio } from './useTvStudio';

function ConnectGuide({ s }: { s: TvStudio }) {
  const { tr } = s;
  const url = s.tvUrl(DEFAULT_TV_SCREEN_ID) ?? `http://127.0.0.1:${s.draft.localServerPort}/`;
  const qr = safeQrDataUrl(url);
  return (
    <section className="tv-block">
      <h3>{tr('tv.connectGuideTitle')}</h3>
      <div className="tv-connect-steps">
        <div className="tv-connect-step">
          <strong>{tr('tv.connectStep1Title')}</strong>
          <p className="hint">{tr('tv.connectStep1Desc')}</p>
          <div className="tv-connect-url-row">
            <code className="mono">{url}</code>
            <button type="button" className="icon-btn" onClick={() => s.copyUrl(url)} title={tr('tv.copyUrl')}>
              {s.copiedUrl === url ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
          {qr.dataUrl && (
            <div className="tv-connect-qr">
              <img src={qr.dataUrl} alt="QR" />
            </div>
          )}
        </div>
        <div className="tv-connect-step">
          <strong>{tr('tv.connectStep2Title')}</strong>
          <p className="hint">{tr('tv.connectStep2Desc')}</p>
        </div>
        <div className="tv-connect-step">
          <strong>{tr('tv.connectStep3Title')}</strong>
          <p className="hint">{tr('tv.connectStep3Desc')}</p>
        </div>
      </div>
    </section>
  );
}

function LanServer({ s }: { s: TvStudio }) {
  const { t, tr, draft, serverStatus } = s;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const retryAt = !serverStatus?.running && serverStatus?.nextRetryAt ? Date.parse(serverStatus.nextRetryAt) : NaN;
  useEffect(() => {
    if (!Number.isFinite(retryAt)) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  const errorMsg = tvServerErrorText(t, serverStatus);

  return (
    <section className="tv-block">
      <div className="tv-card-head">
        <h3>{tr('tv.serverTitle')}</h3>
        <span className={`badge ${serverStatus?.error ? 'st-error' : s.serverRunning ? 'st-online' : 'st-offline'}`}>
          <span className="dot" />
          {s.serverRunning ? tr('tv.serverOnline') : tr('tv.serverOffline')} · {tr('tv.clientsConnected', { count: serverStatus?.clients ?? 0 })}
        </span>
        <span className="spacer" />
        <button type="button" className="btn small" disabled={s.restartingServer || !draft.localServerEnabled} onClick={s.restartServer}>
          <RefreshCw size={13} className={s.restartingServer ? 'spin' : undefined} /> {s.restartingServer ? tr('tv.serverRestarting') : tr('tv.serverRestartBtn')}
        </button>
      </div>
      <div className="hint">{tr('tv.serverDesc')}</div>
      {errorMsg && <div className="errors">{errorMsg}</div>}
      {Number.isFinite(retryAt) && (
        <div className="hint tv-retry-hint">
          <LoaderCircle size={13} className="spin" /> {tr('tv.serverRetryIn', { attempt: serverStatus?.retryAttempt ?? 1, sec: Math.max(0, Math.ceil((retryAt - nowMs) / 1000)) })}
        </div>
      )}
      <Option title={tr('tv.localServerEnabled')} desc={tr('tv.localServerEnabledDesc')} on={draft.localServerEnabled} onChange={(v) => s.mutateDraft((d) => void (d.localServerEnabled = v))} />
      <div className="form-grid">
        <div className="field">
          <label>{tr('tv.serverPort')}</label>
          <input
            className="input mono"
            type="number"
            min={TV_LIMITS.minPort}
            max={TV_LIMITS.maxPort}
            value={draft.localServerPort}
            onChange={(e) => s.mutateDraft((d) => void (d.localServerPort = Number(e.target.value)))}
            onBlur={() => {
              const port = clampInt(draft.localServerPort, TV_LIMITS.minPort, TV_LIMITS.maxPort, 7425);
              if (port !== draft.localServerPort) s.mutateDraft((d) => void (d.localServerPort = port));
            }}
          />
          <span className="hint">{tr('tv.serverPortHint')}</span>
        </div>
        <div className="field">
          <label>{tr('tv.lanUrls')}</label>
          {s.serverUrls.length > 0 ? (
            s.serverUrls.map((url) => (
              <div key={url} className="tv-connect-url-row">
                <code className="mono">{url}</code>
                <button type="button" className="icon-btn" onClick={() => s.copyUrl(url)} title={tr('tv.copyUrl')}>
                  {s.copiedUrl === url ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>
            ))
          ) : (
            <span className="hint">{tr('tv.serverNoUrls')}</span>
          )}
        </div>
      </div>
      <details className="tv-details">
        <summary>
          {tr('tv.serverLogsTitle')} <span className="dim">{s.serverLogs.length}</span>
        </summary>
        {s.serverLogs.length > 0 ? (
          <div className="tv-server-log" role="log">
            {[...s.serverLogs].reverse().map((entry) => (
              <div key={entry.id} className="tv-server-log-row">
                <span className="tv-server-log-ts">{fmtLogTime(entry.ts, s.locale)}</span>
                <span className={`tv-server-log-lvl lv-${entry.level}`}>{tvLogLevelText(t, entry.level)}</span>
                <span className="tv-server-log-msg">{tvLogText(t, entry)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="hint">{tr('tv.serverLogsEmpty')}</div>
        )}
      </details>
    </section>
  );
}

function SitePublish({ s }: { s: TvStudio }) {
  const { t, tr, draft } = s;
  const last = s.remote.publishStatus?.lastResult ?? null;
  const at = s.remote.publishStatus?.lastPublishAt;
  const time = at ? fmtDateTime(at, s.locale, tr('common.todayTime')) : '—';
  return (
    <section className="tv-block">
      <h3>{tr('tv.displayTitle')}</h3>
      <div className="hint">{tr('tv.displayDesc')}</div>
      <Option title={tr('tv.autoPublish')} desc={tr('tv.autoPublishDesc')} on={draft.autoPublish !== false} onChange={(v) => s.mutateDraft((d) => void (d.autoPublish = v))} />
      <div className="form-grid">
        <div className="field">
          <label>{tr('tv.displayLang')}</label>
          <Segmented<TvLang>
            value={draft.lang}
            options={[
              { value: 'pl', label: 'PL' },
              { value: 'ua', label: 'UA' },
              { value: 'en', label: 'EN' },
            ]}
            onChange={(lang) => s.mutateDraft((d) => void (d.lang = lang))}
          />
        </div>
        <div className="field">
          <label>{tr('tv.defaultDuration')}</label>
          <label className="tv-inline-field">
            <input
              className="input mono"
              type="number"
              min={TV_LIMITS.minDurationSec}
              max={TV_LIMITS.maxDurationSec}
              value={draft.defaultSlideDurationSec}
              onChange={(e) => s.mutateDraft((d) => void (d.defaultSlideDurationSec = Number(e.target.value)))}
              onBlur={() => {
                const sec = clampInt(draft.defaultSlideDurationSec, TV_LIMITS.minDurationSec, TV_LIMITS.maxDurationSec, TV_LIMITS.defaultDurationSec);
                if (sec !== draft.defaultSlideDurationSec) s.mutateDraft((d) => void (d.defaultSlideDurationSec = sec));
              }}
            />
            <span className="muted">{tr('tv.secondsUnit')}</span>
          </label>
          <span className="hint">{tr('tv.defaultDurationHint')}</span>
        </div>
      </div>
      {s.endpointUrl ? (
        <div className="tv-connect-url-row">
          <code className="mono">{s.endpointUrl}</code>
        </div>
      ) : (
        <div className="notice">
          <span className="tv-grow">{tr('tv.websiteNotConfigured')}</span>
          {s.onOpenSiteTab && (
            <button type="button" className="btn small" onClick={s.onOpenSiteTab}>
              {tr('tv.openSiteSettings')}
            </button>
          )}
        </div>
      )}
      {s.endpointUrl && !s.settings.site.token.trim() && <span className="hint is-warn">{tr('tv.websiteTokenMissing')}</span>}
      {last ? (
        <span className={`result-chip ${last.ok ? 's-ok' : 's-error'}`}>
          {last.ok ? <CircleCheck size={15} /> : <CircleX size={15} />}
          {!last.ok
            ? tr('tv.publishFailStatus', { error: tvPublishErrorText(t, last) })
            : last.bytes
              ? tr('tv.publishOkStatusBytes', { time, kb: Math.max(1, Math.round(last.bytes / 1024)) })
              : tr('tv.publishOkStatus', { time })}
        </span>
      ) : (
        <span className="dim">{tr('tv.neverPublished')}</span>
      )}
      <TvRemoteStatusBox publishStatus={s.remote.publishStatus} hasEndpoint={Boolean(s.endpointUrl)} checking={s.remote.checkingRemote} onCheck={() => void s.remote.checkRemote()} />
    </section>
  );
}

/** TV sticks / mini PCs with the Vade agent: they open the page and switch the TV itself on and off. */
function DisplayAgents({ s }: { s: TvStudio }) {
  const { tr } = s;
  const [shot, setShot] = useState<{ pc: PcRecord; data: DiagScreenshotResult | null; error: string | null } | null>(null);
  const [editor, setEditor] = useState<{ pc: PcRecord; originalId: number | null } | null>(null);
  const takeShot = (pc: PcRecord) => {
    setShot({ pc, data: null, error: null });
    void api
      .diagScreenshot(pc.id)
      .then((data) => setShot({ pc, data, error: null }))
      .catch((e) => setShot({ pc, data: null, error: errorText(e) }));
  };
  const edit = (pc: PcRecord, originalId: number | null) => s.requireOwner(tr('tv.unlockHint'), () => setEditor({ pc, originalId }));

  return (
    <section className="tv-block">
      <div className="tv-card-head">
        <h3>{tr('tv.displayAgentsTitle')}</h3>
        <span className="pill">{s.displayPcs.length}</span>
        <span className="spacer" />
        {s.setPcs && (
          <button
            type="button"
            className="btn small"
            onClick={() => edit({ id: nextFreeId(s.pcs), ip: '', mac: '', zone: 'Display', role: 'display', screenId: DEFAULT_TV_SCREEN_ID }, null)}
          >
            <Plus size={13} /> {tr('tv.displayAddPcBtn')}
          </button>
        )}
      </div>
      <div className="hint">{tr(s.displayPcs.length > 0 ? 'tv.displayAgentsDesc' : 'tv.displayAgentsEmpty')}</div>
      {s.displayPcs.map((pc) => {
        const rt = s.runtimes[pc.id];
        const online = rt?.link === 'online';
        const disp = rt?.status?.display;
        const screenId = pc.screenId || rt?.info?.screenId || DEFAULT_TV_SCREEN_ID;
        const busy = s.busyKey !== null;
        const url = s.tvUrl(screenId);
        return (
          <div key={pc.id} className="tv-base-row tv-inline">
            <span className={`tv-screen-dot ${online ? 'on' : 'off'}`} />
            <strong>
              #{pc.id} {pc.name || `PC-${pc.id}`}
            </strong>
            <span className="pill">{tr('tv.displayScreenLink', { screenId: s.labelOf(screenId) })}</span>
            {online && disp && (
              <span className="dim">
                {disp.running && disp.browser ? tr('tv.displayBrowserRunning', { browser: disp.browser }) : tr('tv.displayBrowserStopped')} · {disp.cecAvailable ? tr('tv.displayCecYes') : tr('tv.displayCecNo')}
              </span>
            )}
            <span className="spacer" />
            {online ? (
              <>
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => (url ? void s.runDisplay(`${pc.id}:open`, () => api.displayOpen(pc.id, url)) : s.toast('warn', tr('tv.displayNoKioskUrl')))}
                >
                  <ExternalLink size={13} /> {tr('tv.displayOpenBtn')}
                </button>
                <button type="button" className="icon-btn" disabled={busy || !disp?.url} title={tr('tv.displayReloadBtn')} onClick={() => void s.runDisplay(`${pc.id}:reload`, () => api.displayReload(pc.id))}>
                  <RefreshCw size={14} />
                </button>
                <button type="button" className="icon-btn" disabled={busy} title={tr('tv.displayPowerOnBtn')} onClick={() => void s.displayPower(pc, 'on')}>
                  <Power size={14} />
                </button>
                <button type="button" className="icon-btn" disabled={busy} title={tr('tv.displayPowerOffBtn')} onClick={() => void s.displayPower(pc, 'off')}>
                  <PowerOff size={14} />
                </button>
                <button type="button" className="icon-btn" title={tr('tv.displayScreenshotBtn')} onClick={() => takeShot(pc)}>
                  <Camera size={14} />
                </button>
              </>
            ) : (
              pc.mac && (
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => void s.runDisplay(`${pc.id}:wake`, async () => (await api.runAction('wake', [pc.id]))[0] ?? { ok: false, message: 'WoL' })}
                >
                  <Power size={13} /> {tr('tv.displayWakeBtn')}
                </button>
              )
            )}
            {s.setPcs && (
              <button type="button" className="icon-btn" title={tr('tv.displayEditBtn')} onClick={() => edit(pc, pc.id)}>
                <Pencil size={14} />
              </button>
            )}
          </div>
        );
      })}

      {shot && (
        <Modal
          wide
          title={tr('tv.displayScreenshotTitle', { name: shot.pc.name || `PC-${shot.pc.id}` })}
          icon={<Camera size={18} />}
          onClose={() => setShot(null)}
          footer={
            <button type="button" className="btn" disabled={!shot.data && !shot.error} onClick={() => takeShot(shot.pc)}>
              <RefreshCw size={14} /> {tr('tv.displayReloadBtn')}
            </button>
          }
        >
          {shot.error ? (
            <div className="errors">{shot.error}</div>
          ) : shot.data ? (
            <img className="tv-shot" src={`data:image/jpeg;base64,${shot.data.jpegBase64}`} alt="" />
          ) : (
            <div className="hint">
              <LoaderCircle size={15} className="spin" /> {tr('tv.displayScreenshotLoading')}
            </div>
          )}
        </Modal>
      )}
      {editor && s.setPcs && (
        <PcEditor
          initial={editor.pc}
          originalId={editor.originalId}
          pcs={s.pcs}
          zones={zonesOf(s.pcs)}
          onClose={() => setEditor(null)}
          onSaved={(list) => {
            s.setPcs?.(list);
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}

/** How the TVs are connected: the LAN server, the website page, sticks with the agent. */
export function TvServerTab({ s }: { s: TvStudio }) {
  return (
    <>
      <ConnectGuide s={s} />
      <LanServer s={s} />
      <SitePublish s={s} />
      <DisplayAgents s={s} />
      {s.onSettingsSaved && <GuideCard guideKey="tv.setup.lan" defaultText={s.tr('tv.setup.guide.lan')} settings={s.settings} onSaved={s.onSettingsSaved} />}
    </>
  );
}
