/**
 * Panel of one TV: what it shows now, what it will show after the chosen action, and the action itself. The TV switcher on
 * top keeps the chosen action, so the same scene can be checked on every TV before it is shown.
 */
import { ArrowRight, Crosshair, LoaderCircle, MonitorPlay, Power, PowerOff, RefreshCw, TriangleAlert, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { isTvSceneEmpty, selectSceneSlides, type TvScene } from '@vade/protocol';
import { Modal, Segmented } from '../ui';
import { SceneWire, TvScreenView, TvSwitcher, useNowText } from './TvPreview';
import { SCENE_TYPE_KEY } from './tvHelpers';
import type { TvStudio } from './useTvStudio';

export type TvActionKind = 'show' | 'identify' | 'reload' | 'power-off' | 'power-on';

/** TV-shaped badge with the TV's number: the same picture as in every TV list. */
export function TvNumberBadge({ n, size = 'md', active }: { n: number; size?: 'sm' | 'md'; active?: boolean }) {
  return (
    <span className={`tv-num-badge ${size}${active ? ' active' : ''}`} aria-hidden="true">
      <span className="tv-num-badge-screen">{n}</span>
      <span className="tv-num-badge-stand" />
    </span>
  );
}

type Duration = '30' | '120' | '480' | 'keep';

export function TvActionPreview({ s, initialTv, initial, onClose }: { s: TvStudio; initialTv: string; initial: TvActionKind; onClose: () => void }) {
  const { tr } = s;
  const [screenId, setScreenId] = useState(initialTv);
  const [kind, setKind] = useState<TvActionKind>(initial);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [duration, setDuration] = useState<Duration>('120');
  const nowText = useNowText(s);

  const tv = s.screens.find((x) => x.id === screenId);
  const now = nowText(screenId, s.config);
  const state = s.nowOn(screenId);
  const displayPc = s.displayPcFor(screenId);
  // Only saved scenes that are meant for this TV can be shown at once.
  const scenes = s.config.scenes.filter((sc) => !sc.screens?.length || sc.screens.includes(screenId));
  const scene: TvScene | undefined = scenes.find((x) => x.id === sceneId) ?? scenes.find((x) => x.id !== state.scene.id) ?? scenes[0];
  const busy = s.busyKey?.startsWith(`${screenId}:`) ?? false;

  const actions: Array<{ kind: TvActionKind; icon: ReactNode; title: string; hint: string; disabled?: string }> = [
    { kind: 'show', icon: <MonitorPlay size={18} />, title: tr('tv.force.title'), hint: tr('tv.force.hint') },
    { kind: 'identify', icon: <Crosshair size={18} />, title: tr('tv.act.identify'), hint: tr('tv.act.identifyHint') },
    { kind: 'reload', icon: <RefreshCw size={18} />, title: tr('tv.act.reload'), hint: tr('tv.act.reloadHint') },
    ...(displayPc
      ? [
          { kind: 'power-off' as const, icon: <PowerOff size={18} />, title: tr('tv.act.powerOff'), hint: tr('tv.act.powerHint', { name: displayPc.name || `PC-${displayPc.id}` }) },
          { kind: 'power-on' as const, icon: <Power size={18} />, title: tr('tv.act.powerOn'), hint: tr('tv.act.powerHint', { name: displayPc.name || `PC-${displayPc.id}` }) },
        ]
      : []),
  ];
  const cur = actions.find((a) => a.kind === kind) ?? actions[0];
  const label = tv?.label ?? screenId;

  const risks: string[] = [];
  if (!s.serverRunning) risks.push(tr('tv.act.riskServerOff'));
  else if (!tv?.online) risks.push(tr(kind === 'show' ? 'tv.act.riskOfflineLayout' : 'tv.act.riskOffline'));
  if (kind === 'show' && scene) {
    const slides = selectSceneSlides(s.config.slides, scene, new Date(), undefined, screenId);
    if (isTvSceneEmpty(scene, slides.length, s.factsFor(scene))) risks.push(tr('tv.force.riskEmpty'));
  }
  if (kind === 'power-off') risks.push(tr('tv.act.riskPowerOff'));
  const blocked = (kind === 'identify' || kind === 'reload') && (!s.serverRunning || !tv?.online);

  const confirm = () => {
    if (cur.kind === 'identify' || cur.kind === 'reload') {
      s.sendCommand(screenId, cur.kind);
      return;
    }
    if (cur.kind === 'show') {
      if (scene) void s.forceScene(screenId, scene.id, duration === 'keep' ? null : Number(duration));
      return;
    }
    if (displayPc) void s.displayPower(displayPc, cur.kind === 'power-off' ? 'off' : 'on');
  };

  let after: ReactNode;
  let afterText: string;
  if (cur.kind === 'show') {
    after = scene ? <TvScreenView s={s} screenId={screenId} source="saved" sceneId={scene.id} /> : null;
    afterText = scene
      ? `${s.sceneName(scene)} · ${duration === 'keep' ? tr('tv.force.untilCleared') : tr('tv.force.for', { time: tr(`tv.force.d${duration}`) })}`
      : '';
  } else if (cur.kind === 'identify') {
    after = (
      <div className="tv-draw">
        <div className="tv-draw-center">
          <span>{tr('tv.act.identifyOverlayLabel')}</span>
          <strong className="tv-act-big">{label}</strong>
        </div>
      </div>
    );
    afterText = tr('tv.act.afterIdentifyCaption');
  } else if (cur.kind === 'reload') {
    after = <TvScreenView s={s} screenId={screenId} source="saved" />;
    afterText = tr('tv.act.afterReloadCaption');
  } else {
    after =
      cur.kind === 'power-off' ? (
        <div className="tv-draw">
          <span className="tv-draw-empty">{tr('tv.act.afterOff')}</span>
        </div>
      ) : (
        <TvScreenView s={s} screenId={screenId} source="saved" />
      );
    afterText = cur.kind === 'power-off' ? tr('tv.act.afterOffCaption') : now.text;
  }

  return (
    <Modal
      wide
      title={label}
      icon={<TvNumberBadge n={tv?.n ?? 1} active />}
      onClose={onClose}
      footer={
        <>
          {state.override && (
            <button type="button" className="btn" disabled={busy} onClick={() => void s.forceScene(screenId, null, null)}>
              <Undo2 size={14} /> {tr('tv.force.clear')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {tr('common.close')}
          </button>
          <button type="button" className="btn primary" disabled={blocked || busy || (cur.kind === 'show' && !scene)} onClick={confirm}>
            {busy && <LoaderCircle size={14} className="spin" />} {cur.kind === 'show' ? tr('tv.force.confirm') : cur.title}
          </button>
        </>
      }
    >
      {s.screens.length > 1 && <TvSwitcher s={s} value={screenId} onChange={setScreenId} />}
      <div className="tv-act-body">
        <div className="tv-act-list" role="radiogroup" aria-label={tr('tv.act.listTitle')}>
          {actions.map((a) => (
            <button
              key={a.kind}
              type="button"
              role="radio"
              aria-checked={a.kind === cur.kind}
              className={`tv-act-item${a.kind === cur.kind ? ' active' : ''}`}
              onClick={() => setKind(a.kind)}
            >
              <span className="tv-act-item-icon">{a.icon}</span>
              <span className="tv-act-item-text">
                <strong>{a.title}</strong>
                <span>{a.hint}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="tv-act-main">
          {cur.kind === 'show' && (
            <>
              <div className="tv-act-layouts" role="radiogroup" aria-label={tr('tv.force.pickScene')}>
                {scenes.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    role="radio"
                    aria-checked={sc.id === scene?.id}
                    title={tr(SCENE_TYPE_KEY[sc.type])}
                    className={`tv-act-layout${sc.id === scene?.id ? ' active' : ''}${sc.id === state.scene.id ? ' current' : ''}`}
                    onClick={() => setSceneId(sc.id)}
                  >
                    <SceneWire type={sc.type} />
                    <span>{s.sceneName(sc)}</span>
                  </button>
                ))}
              </div>
              <div className="tv-act-duration">
                <span className="muted">{tr('tv.force.howLong')}</span>
                <Segmented<Duration>
                  value={duration}
                  onChange={setDuration}
                  options={[
                    { value: '30', label: tr('tv.force.d30') },
                    { value: '120', label: tr('tv.force.d120') },
                    { value: '480', label: tr('tv.force.d480') },
                    { value: 'keep', label: tr('tv.force.dkeep') },
                  ]}
                />
              </div>
            </>
          )}
          <div className="tv-act-compare">
            <div className="tv-act-side">
              <div className="tv-act-cap">{tr('tv.act.now')}</div>
              <div className="tv-act-screen">
                <TvScreenView s={s} screenId={screenId} source="saved" />
              </div>
              <div className="tv-act-sub">{now.text}</div>
            </div>
            <ArrowRight size={22} className="tv-act-arrow" />
            <div className="tv-act-side">
              <div className="tv-act-cap accent">{tr('tv.act.after')}</div>
              <div className="tv-act-screen after">{after}</div>
              <div className="tv-act-sub strong">{afterText}</div>
            </div>
          </div>
          {risks.length > 0 && (
            <div className="notice warn">
              <TriangleAlert size={14} />
              <div>
                {risks.map((r) => (
                  <div key={r}>{r}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
