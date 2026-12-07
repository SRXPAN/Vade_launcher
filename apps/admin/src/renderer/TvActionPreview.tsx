/**
 * "Before → after" panel for TV actions (TV studio): the admin picks what to do with one TV and sees, before
 * confirming, what is on that TV now, what it will show afterwards, who sees it and when, and what to watch out for.
 * Pure presentation: TvView supplies the previews, facts and the confirm handler.
 */
import { ArrowRight, Crosshair, LayoutGrid, LoaderCircle, Power, PowerOff, RefreshCw, TriangleAlert, CircleCheck, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { TvSceneType, TvSlide } from '@vade/protocol';

export type TvActionKind = 'identify' | 'reload' | 'layout' | 'power-off' | 'power-on';

export interface TvActionRequest {
  kind: TvActionKind;
  layout?: TvSceneType;
}

/** What TvView knows about a layout change before it is made. */
export interface TvLayoutFacts {
  /** A schedule rule overrides the screen's main layout right now: the new layout shows when it ends. */
  scheduleOverride?: { from: string; to: string } | null;
  /** The screen has schedule rules at all (later the schedule takes over again). */
  hasSchedule: boolean;
  /** Stream layout without a stream link. */
  noStream: boolean;
  /** Banner layout without one enabled banner. */
  noSlides: boolean;
}

type TrFn = (k: string, p?: Record<string, string | number>) => string;

interface Props {
  tvNumber: number;
  tvLabel: string;
  online: boolean;
  serverRunning: boolean;
  initial: TvActionRequest;
  /** Layout shown on the TV now (saved config, resolved for this moment). */
  currentType: TvSceneType;
  currentCaption: string;
  layoutTypes: readonly TvSceneType[];
  layoutLabel: (type: TvSceneType) => string;
  layoutWire: (type: TvSceneType) => ReactNode;
  renderNow: () => ReactNode;
  renderLayout: (type: TvSceneType) => ReactNode;
  layoutFacts: (type: TvSceneType) => TvLayoutFacts;
  /** Display agent (TV stick / mini PC) bound to this screen: enables display power actions. */
  displayName?: string | null;
  /** Unsaved TV changes that a layout change would save as well. */
  dirty: boolean;
  busy: boolean;
  onConfirm: (req: TvActionRequest) => void;
  onClose: () => void;
  tr: TrFn;
}

/** TV-shaped badge with the TV's number: the same picture as in the screen picker. */
export function TvNumberBadge({ n, size = 'md', active }: { n: number; size?: 'sm' | 'md'; active?: boolean }) {
  return (
    <span className={`tv-num-badge ${size}${active ? ' active' : ''}`} aria-hidden="true">
      <span className="tv-num-badge-screen">{n}</span>
      <span className="tv-num-badge-stand" />
    </span>
  );
}

/** Small 60/40 "map + promo" picture (the shared scene preview does not draw this layout). */
export function TvMapPromoMini({ slide, src, qrCount, tr }: { slide: TvSlide | null; src: string; qrCount: number; tr: TrFn }) {
  const tiles = Array.from({ length: 18 }, (_, i) => (i % 5 === 2 ? 'busy' : 'free'));
  return (
    <div className="tv-mini-viewport tv-mapmini">
      <div className="tv-mapmini-map">
        {tiles.map((t, i) => (
          <span key={i} className={`tv-mapmini-pc ${t}`} />
        ))}
      </div>
      <div className="tv-mapmini-side">
        <div className="tv-mapmini-banner">
          {slide && src ? <img src={src} alt="" /> : <span>{tr('tv.act.noBanner')}</span>}
        </div>
        <div className="tv-mapmini-qr">{qrCount > 0 ? `QR × ${qrCount}` : 'QR'}</div>
      </div>
    </div>
  );
}

const MAP_TYPES: ReadonlySet<TvSceneType> = new Set<TvSceneType>(['map_promo', 'map_only']);

const CONFIRM_KEY: Record<TvActionKind, string> = {
  identify: 'tv.act.confirm.identify',
  reload: 'tv.act.confirm.reload',
  layout: 'tv.act.confirm.layout',
  'power-off': 'tv.act.confirm.power-off',
  'power-on': 'tv.act.confirm.power-on',
};

export function TvActionPreview(p: Props) {
  const { tr } = p;
  const [req, setReq] = useState<TvActionRequest>(() =>
    p.initial.kind === 'layout' && !p.initial.layout
      ? { kind: 'layout', layout: p.layoutTypes.find((t) => t !== p.currentType) ?? p.currentType }
      : p.initial,
  );

  const { onClose } = p;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const canCommand = p.serverRunning;
  const actions: Array<{ kind: TvActionKind; icon: ReactNode; title: string; hint: string; disabled?: string; tone: string }> = [
    { kind: 'identify', icon: <Crosshair size={18} />, title: tr('tv.act.identify'), hint: tr('tv.act.identifyHint'), disabled: canCommand ? undefined : tr('tv.act.riskServerOff'), tone: 'accent' },
    { kind: 'reload', icon: <RefreshCw size={18} />, title: tr('tv.act.reload'), hint: tr('tv.act.reloadHint'), disabled: canCommand ? undefined : tr('tv.act.riskServerOff'), tone: 'accent' },
    { kind: 'layout', icon: <LayoutGrid size={18} />, title: tr('tv.act.layout'), hint: tr('tv.act.layoutHint'), tone: 'violet' },
  ];
  if (p.displayName) {
    actions.push(
      { kind: 'power-off', icon: <PowerOff size={18} />, title: tr('tv.act.powerOff'), hint: tr('tv.act.powerHint', { name: p.displayName }), tone: 'err' },
      { kind: 'power-on', icon: <Power size={18} />, title: tr('tv.act.powerOn'), hint: tr('tv.act.powerHint', { name: p.displayName }), tone: 'ok' },
    );
  }
  const cur = actions.find((a) => a.kind === req.kind) ?? actions[0];
  const layout = req.layout ?? p.currentType;
  const facts = req.kind === 'layout' ? p.layoutFacts(layout) : null;

  // "After" picture, caption, who/when and the things to watch out for.
  let after: ReactNode;
  let afterCaption = '';
  let when = '';
  const risks: string[] = [];
  if (req.kind === 'identify') {
    after = (
      <>
        {p.renderNow()}
        <div className="tv-act-identify">
          <span className="tv-act-identify-label">{tr('tv.act.identifyOverlayLabel')}</span>
          <span className="tv-act-identify-name">{p.tvLabel}</span>
        </div>
      </>
    );
    afterCaption = tr('tv.act.afterIdentifyCaption');
    when = tr('tv.act.whenIdentify');
    risks.push(tr('tv.act.riskIdentify'));
  } else if (req.kind === 'reload') {
    after = (
      <div className="tv-mini-viewport tv-act-blank">
        <strong>{tr('tv.act.afterReload')}</strong>
        <span>{tr('tv.act.afterReloadSub')}</span>
      </div>
    );
    afterCaption = tr('tv.act.afterReloadCaption');
    when = tr('tv.act.whenReload');
  } else if (req.kind === 'power-off') {
    after = (
      <div className="tv-mini-viewport tv-act-blank off">
        <strong>{tr('tv.act.afterOff')}</strong>
      </div>
    );
    afterCaption = tr('tv.act.afterOffCaption');
    when = tr('tv.act.whenPower');
    risks.push(tr('tv.act.riskPowerOff'));
  } else if (req.kind === 'power-on') {
    after = p.renderNow();
    afterCaption = p.currentCaption;
    when = tr('tv.act.whenPowerOn');
  } else {
    after = p.renderLayout(layout);
    afterCaption = p.layoutLabel(layout);
    when = facts?.scheduleOverride
      ? tr('tv.act.whenLayoutSchedule', { from: facts.scheduleOverride.from, to: facts.scheduleOverride.to })
      : facts?.hasSchedule
        ? tr('tv.act.whenLayoutHasSchedule')
        : tr('tv.act.whenLayout');
    if (layout === p.currentType) risks.push(tr('tv.act.sameLayout'));
    if (MAP_TYPES.has(p.currentType) && !MAP_TYPES.has(layout)) risks.push(tr('tv.act.riskMapGone'));
    if (facts?.noStream) risks.push(tr('tv.act.riskNoStream'));
    if (facts?.noSlides) risks.push(tr('tv.act.riskNoSlides'));
    if (p.dirty) risks.push(tr('tv.act.riskDirty'));
  }
  if (!p.online && req.kind !== 'layout' && req.kind !== 'power-on') risks.push(tr('tv.act.riskOffline'));
  if (!p.online && req.kind === 'layout') risks.push(tr('tv.act.riskOfflineLayout'));
  const blocked = Boolean(cur.disabled) || (req.kind === 'layout' && layout === p.currentType && !p.dirty);
  const risky = risks.some((r) => r !== tr('tv.act.riskIdentify'));
  const confirmKey = CONFIRM_KEY[req.kind];

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tv-act-modal" role="dialog" aria-modal="true" aria-label={tr('tv.act.title')}>
        <div className="modal-head">
          <TvNumberBadge n={p.tvNumber} />
          <h3>{p.tvLabel}</h3>
          <span className={`tv-act-online ${p.online ? 'on' : 'off'}`}>{p.online ? tr('tv.act.online') : tr('tv.act.offline')}</span>
          <span className="spacer" />
          <span className="dim" style={{ fontSize: 12.5 }}>{tr('tv.act.title')}</span>
          <button className="icon-btn" onClick={onClose} aria-label={tr('common.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="tv-act-body">
          <div className="tv-act-list" role="radiogroup" aria-label={tr('tv.act.listTitle')}>
            <div className="tv-act-list-head">{tr('tv.act.listTitle')}</div>
            {actions.map((a) => (
              <button
                key={a.kind}
                type="button"
                role="radio"
                aria-checked={a.kind === req.kind}
                className={`tv-act-item tone-${a.tone}${a.kind === req.kind ? ' active' : ''}`}
                onClick={() =>
                  setReq(a.kind === 'layout' ? { kind: 'layout', layout: req.layout ?? p.layoutTypes.find((t) => t !== p.currentType) } : { kind: a.kind })
                }
              >
                <span className="tv-act-item-icon">{a.icon}</span>
                <span className="tv-act-item-text">
                  <strong>{a.title}</strong>
                  <span>{a.disabled ?? a.hint}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="tv-act-main">
            <div className="tv-act-heading">
              <strong>{cur.title}</strong>
              <span className="dim">{tr('tv.act.onTv', { name: p.tvLabel })}</span>
            </div>

            {req.kind === 'layout' && (
              <div className="tv-act-layouts" role="radiogroup" aria-label={tr('tv.act.pickLayout')}>
                {p.layoutTypes.map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={t === layout}
                    className={`tv-act-layout${t === layout ? ' active' : ''}${t === p.currentType ? ' current' : ''}`}
                    onClick={() => setReq({ kind: 'layout', layout: t })}
                  >
                    {p.layoutWire(t)}
                    <span>{p.layoutLabel(t)}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="tv-act-compare">
              <div className="tv-act-side">
                <div className="tv-act-cap">{tr('tv.act.now')}</div>
                <div className="tv-act-screen">{p.renderNow()}</div>
                <div className="tv-act-sub">{p.currentCaption}</div>
              </div>
              <ArrowRight size={26} className="tv-act-arrow" />
              <div className="tv-act-side">
                <div className="tv-act-cap accent">{tr('tv.act.after')}</div>
                <div className="tv-act-screen after">{after}</div>
                <div className="tv-act-sub strong">{afterCaption}</div>
              </div>
            </div>

            <div className="tv-act-facts">
              <div className="tv-act-card">
                <div className="tv-act-card-cap">{tr('tv.act.whoWhen')}</div>
                <strong>{req.kind === 'power-off' ? tr('tv.act.whoNobody') : tr('tv.act.who', { name: p.tvLabel })}</strong>
                <span>{when}</span>
              </div>
              <div className={`tv-act-card ${risky ? 'warn' : 'ok'}`}>
                <div className="tv-act-card-cap">
                  {risky ? <TriangleAlert size={13} /> : <CircleCheck size={13} />} {risky ? tr('tv.act.attention') : tr('tv.act.safe')}
                </div>
                {risks.length > 0 ? risks.map((r) => <span key={r}>{r}</span>) : <span>{tr('tv.act.riskNone')}</span>}
              </div>
            </div>
          </div>
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            {tr('common.cancel')}
          </button>
          <button
            type="button"
            className={`btn ${risky ? 'warn-solid' : 'primary'}`}
            disabled={blocked || p.busy}
            onClick={() => p.onConfirm({ kind: req.kind, ...(req.kind === 'layout' ? { layout } : {}) })}
          >
            {p.busy && <LoaderCircle size={14} className="spin" />} {tr(confirmKey)}
          </button>
        </div>
      </div>
    </div>
  );
}
