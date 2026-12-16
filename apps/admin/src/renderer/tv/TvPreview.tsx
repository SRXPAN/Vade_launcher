import { Clock, ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resolveTvHud, sanitizeTimestampIso, type TvDisplayConfig, type TvSceneType } from '@vade/protocol';
import { TvSceneMiniPreview } from './TvMiniPreview';
import { SCENE_TYPE_KEY, warsawTime } from './tvHelpers';
import type { TvStudio } from './useTvStudio';

/** How long the live preview waits for the kiosk's `vade-kiosk-ready` message before falling back to the drawn one. */
const READY_TIMEOUT_MS = 10_000;

const WIRE: Record<TvSceneType, { cls: string; boxes: string[] }> = {
  map_promo: { cls: 'wire-map-promo', boxes: ['wire-map'] },
  map_only: { cls: 'wire-single', boxes: ['wire-map'] },
  promo_full: { cls: 'wire-single', boxes: ['wire-slide'] },
  night: { cls: 'wire-single', boxes: ['wire-night'] },
  prices: { cls: 'wire-cols-3', boxes: ['', 'wire-accent', ''] },
  stream: { cls: 'wire-single', boxes: ['wire-accent'] },
  announcement: { cls: 'wire-single', boxes: ['wire-warn'] },
  tournament: { cls: 'wire-cols-3', boxes: ['', '', 'wire-accent'] },
};

/** Tiny drawing of a scene layout. */
export function SceneWire({ type }: { type: TvSceneType }) {
  const w = WIRE[type];
  return (
    <span className={`tv-mini-wire ${w.cls}`} aria-hidden="true">
      {w.boxes.map((b, i) => (
        <span key={i} className={`wire-box ${b}`} />
      ))}
      {type === 'map_promo' && (
        <span className="wire-side">
          <span className="wire-box wire-slide" />
          <span className="wire-box wire-qr" />
        </span>
      )}
    </span>
  );
}

/**
 * The real TV page in a scaled frame. With `draft` it shows the editor's unsaved version of this TV: the launcher posts
 * the config into the page, so every change is visible before it is saved.
 */
function LiveFrame({ url, title, draft, onFailed }: { url: string; title: string; draft: TvDisplayConfig | null; onFailed: () => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;
  const readyRef = useRef(false);
  const [scale, setScale] = useState(0.5);

  const post = () => {
    if (readyRef.current && draftRef.current) {
      frameRef.current?.contentWindow?.postMessage({ type: 'vade-preview-config', config: draftRef.current }, '*');
    }
  };

  useEffect(() => {
    readyRef.current = false;
    const onMessage = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      if ((e.data as { type?: unknown } | null)?.type !== 'vade-kiosk-ready') return;
      readyRef.current = true;
      post();
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => !readyRef.current && onFailedRef.current(), READY_TIMEOUT_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
    };
  }, [url]);

  useEffect(() => {
    const timer = setTimeout(post, 250);
    return () => clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => el.clientWidth > 0 && setScale(el.clientWidth / 1920);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrapRef} className="tv-live-frame-wrap">
      <iframe
        ref={frameRef}
        key={url}
        src={url}
        allow="local-network; loopback-network"
        title={title}
        className="tv-live-frame"
        style={{ transform: `scale(${scale})` }}
      />
    </div>
  );
}

interface ViewProps {
  s: TvStudio;
  screenId: string;
  /** `draft`: with unsaved changes; `saved`: what the TV really shows */
  source: 'draft' | 'saved';
  /** Force a scene, or a moment in time */
  sceneId?: string;
  at?: string;
}

/** The picture of one TV: the live page, or a drawing while the TV server is off. */
export function TvScreenView({ s, screenId, source, sceneId, at }: ViewProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const [seq, setSeq] = useState(0);
  const cfg = source === 'draft' ? s.draft : s.config;
  const port = s.serverStatus?.port;

  if (s.serverRunning && port) {
    const params = new URLSearchParams({ preview: '1', screen: screenId });
    if (sceneId) params.set('scene', sceneId);
    if (at) params.set('at', at);
    if (seq > 0) params.set('r', String(seq));
    const url = `http://127.0.0.1:${port}/?${params.toString()}`;
    if (failed !== url) {
      return (
        <LiveFrame
          url={url}
          title={s.labelOf(screenId)}
          draft={source === 'draft' ? s.draftForTv(screenId) : null}
          onFailed={() => setFailed(url)}
        />
      );
    }
  }

  const state = s.nowOn(screenId, cfg, at ? new Date(at) : undefined);
  const scene = (sceneId ? cfg.scenes.find((x) => x.id === sceneId) : undefined) ?? { name: '', ...state.scene };
  return (
    <div className="tv-live-frame-wrap">
      <TvSceneMiniPreview
        scene={scene}
        slides={state.slides}
        qrCount={s.draftForTv(screenId).qrCards.filter((c) => c.enabled).length}
        siteContent={s.siteContent}
        resolveMediaUrl={s.mediaUrl}
        hud={resolveTvHud(cfg, scene, screenId)}
        tr={s.tr}
      />
      {failed && (
        <button type="button" className="btn small tv-frame-retry" onClick={() => setSeq((n) => n + 1)}>
          <RefreshCw size={13} /> {s.tr('tv.livePreviewRetry')}
        </button>
      )}
    </div>
  );
}

/** TV switcher: numbered chips with the live state. */
export function TvSwitcher({ s, value, onChange }: { s: TvStudio; value: string; onChange: (id: string) => void }) {
  return (
    <div className="tv-target" role="tablist" aria-label={s.tr('tv.preview.pickTv')}>
      {s.screens.map((scr) => (
        <button
          key={scr.id}
          type="button"
          role="tab"
          aria-selected={scr.id === value}
          className={`tv-target-chip${scr.id === value ? ' is-on' : ''}`}
          onClick={() => onChange(scr.id)}
        >
          <span className={`tv-screen-dot ${scr.online ? 'on' : 'off'}`} />
          <b>{scr.n}</b> {scr.label}
        </button>
      ))}
    </div>
  );
}

/** Sentence under a preview: which scene is on this TV and why. */
export function useNowText(s: TvStudio) {
  return (screenId: string, cfg: TvDisplayConfig, at?: Date): { text: string; warn: string | null } => {
    const st = s.nowOn(screenId, cfg, at);
    const scene = s.sceneName(st.scene);
    const reason = st.announcement
      ? s.tr('tv.now.announcement', { until: warsawTime(st.announcement.until) })
      : st.override
        ? st.override.until
          ? s.tr('tv.now.forcedUntil', { until: warsawTime(st.override.until) })
          : s.tr('tv.now.forced')
        : st.matchedRule
          ? s.tr('tv.now.rule', { from: st.matchedRule.from, to: st.matchedRule.to })
          : s.tr('tv.now.base');
    return {
      text: `${scene} · ${reason}`,
      warn: st.emptyScene ? s.tr('tv.now.empty', { scene: s.sceneName(st.emptyScene), shown: scene }) : null,
    };
  };
}

/** Right column of the content tabs: one TV exactly as it will look after saving. */
export function TvPreviewPane({ s, sceneId }: { s: TvStudio; sceneId?: string }) {
  const { tr } = s;
  const [atInput, setAtInput] = useState('');
  const [timeOpen, setTimeOpen] = useState(false);
  const nowText = useNowText(s);
  const at = atInput ? (sanitizeTimestampIso(atInput) ?? undefined) : undefined;
  const forced = sceneId ? s.sceneOf(sceneId) : undefined;
  const now = nowText(s.tvId, s.draft, at ? new Date(at) : undefined);

  return (
    <aside className="tv-pane">
      <div className="tv-pane-head">
        <strong>{tr('tv.preview.title')}</strong>
        <span className="spacer" />
        <button type="button" className={`btn small ghost${timeOpen || atInput ? ' is-active' : ''}`} onClick={() => setTimeOpen((v) => !v)}>
          <Clock size={13} /> {tr('tv.previewTimeToggle')}
        </button>
        <button type="button" className="icon-btn" title={tr('tv.previewOpenScene')} onClick={() => s.openInBrowser({ screenId: s.tvId, sceneId, at })}>
          <ExternalLink size={14} />
        </button>
      </div>
      {s.screens.length > 1 && <TvSwitcher s={s} value={s.tvId} onChange={s.setTvId} />}
      {(timeOpen || atInput) && (
        <div className="tv-pane-time">
          <input type="datetime-local" className="input mono" aria-label={tr('tv.previewAtLabel')} value={atInput} onChange={(e) => setAtInput(e.target.value)} />
          {atInput && (
            <button type="button" className="btn small" onClick={() => setAtInput('')}>
              {tr('tv.previewNowBtn')}
            </button>
          )}
        </div>
      )}
      <TvScreenView s={s} screenId={s.tvId} source="draft" sceneId={sceneId} at={at} />
      <div className="tv-pane-note">{forced ? `${s.sceneName(forced)} · ${tr(SCENE_TYPE_KEY[forced.type])}` : now.text}</div>
      {!forced && now.warn && (
        <div className="notice warn">
          <TriangleAlert size={14} /> <span>{now.warn}</span>
        </div>
      )}
      {!s.serverRunning && <div className="hint">{tr('tv.preview.serverOff')}</div>}
    </aside>
  );
}
