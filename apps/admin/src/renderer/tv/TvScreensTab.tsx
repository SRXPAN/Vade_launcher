import { Check, Copy, Crosshair, ExternalLink, Image, Layers, MonitorPlay, MoreHorizontal, Pencil, Plus, Power, PowerOff, QrCode, RefreshCw, Trash2, TriangleAlert, Tv, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { isForScreen, isSlideActiveAt, resolveTickerLines, scheduleForScreen } from '@vade/protocol';
import { fmtDateTime } from '../format';
import { ConfirmDialog, Menu, useNow } from '../ui';
import { TvNumberBadge, TvActionPreview, type TvActionKind } from './TvActionPreview';
import { SceneWire, useNowText } from './TvPreview';
import { TvSlideMedia } from '../TvSlideMedia';
import { isVideoMediaRef } from './tvHelpers';
import { BaseSceneSelect, daysText } from './tvParts';
import type { TvListItem, TvStudio } from './useTvStudio';

export type TvTabId = 'screens' | 'banners' | 'scenes' | 'prices' | 'schedule' | 'effects' | 'server';

function ScreenCard({ s, tv, now, openTab, onAction }: { s: TvStudio; tv: TvListItem; now: Date; openTab: (tab: TvTabId) => void; onAction: (kind: TvActionKind) => void }) {
  const { tr, draft } = s;
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nowText = useNowText(s);
  const planned = nowText(tv.id, s.config);
  const state = s.nowOn(tv.id);
  // What the TV itself reports wins over what it should show.
  const reported = tv.online ? tv.shown : undefined;
  const warn =
    planned.warn ??
    (reported?.emptySceneId
      ? tr('tv.now.empty', { scene: s.sceneName(s.sceneOf(reported.emptySceneId)), shown: s.sceneName({ id: reported.sceneId, type: reported.type }) })
      : null);
  const wrongScene = reported && !state.announcement && !reported.emptySceneId && reported.sceneId !== state.scene.id;
  const url = s.tvUrl(tv.id);
  const displayPc = s.displayPcFor(tv.id);
  const slides = draft.slides.filter((x) => x.enabled && isForScreen(x, tv.id));
  const cards = draft.qrCards.filter((c) => c.enabled && isForScreen(c, tv.id));
  const rules = scheduleForScreen(draft.screens.find((x) => x.id === tv.id)?.schedule, draft.schedule, tv.id);
  const lines = resolveTickerLines(draft.ticker, tv.id, draft.lang);

  return (
    <article className={`tv-mon${tv.online ? '' : ' is-off'}`}>
      <header className="tv-mon-head">
        <TvNumberBadge n={tv.n} active={tv.online} />
        <div className="tv-mon-title">
          {renaming ? (
            <input
              autoFocus
              className="input"
              maxLength={60}
              value={tv.name ?? ''}
              placeholder={tr('tv.tvNumber', { n: tv.n })}
              onChange={(e) => s.renameTv(tv.id, e.target.value)}
              onBlur={() => setRenaming(false)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setRenaming(false)}
            />
          ) : (
            <button type="button" className="tv-mon-name" title={tr('tv.renameScreenTitle')} onClick={() => s.requireOwner(tr('tv.unlockHint'), () => setRenaming(true))}>
              {tv.label} <Pencil size={12} />
            </button>
          )}
          <span className="tv-mon-meta">
            <span className={`tv-screen-dot ${tv.online ? 'on' : 'off'}`} />
            {tv.online ? tr('tv.screenOnline') : tr('tv.screenOffline')}
            {tv.width > 0 && ` · ${tv.width}×${tv.height}`}
            {!tv.online && tv.lastSeen && ` · ${fmtDateTime(tv.lastSeen, s.locale, tr('common.todayTime'))}`}
          </span>
        </div>
        <Menu
          down
          trigger={(open) => (
            <button type="button" className="icon-btn" aria-label={tr('tv.mon.more')} title={tr('tv.mon.more')} onClick={open}>
              <MoreHorizontal size={16} />
            </button>
          )}
        >
          {(close) => {
            const run = (fn: () => void) => () => {
              close();
              fn();
            };
            return (
              <>
                <button type="button" disabled={!tv.online} onClick={run(() => s.sendCommand(tv.id, 'identify'))}>
                  <Crosshair size={14} /> {tr('tv.act.identify')}
                </button>
                <button type="button" onClick={run(() => s.openInBrowser({ screenId: tv.id }))}>
                  <ExternalLink size={14} /> {tr('tv.quickOpenPreview')}
                </button>
                {displayPc && (
                  <>
                    <button type="button" onClick={run(() => void s.displayPower(displayPc, 'on'))}>
                      <Power size={14} /> {tr('tv.act.powerOn')}
                    </button>
                    <button type="button" onClick={run(() => void s.displayPower(displayPc, 'off'))}>
                      <PowerOff size={14} /> {tr('tv.act.powerOff')}
                    </button>
                  </>
                )}
                {tv.registered && (
                  <>
                    <hr />
                    <button type="button" className="danger" onClick={run(() => setConfirmDelete(true))}>
                      <Trash2 size={14} /> {tr('tv.mon.delete')}
                    </button>
                  </>
                )}
              </>
            );
          }}
        </Menu>
      </header>

      <div className="tv-mon-now">
        <SceneWire type={reported?.type ?? state.scene.type} />
        <div>
          <strong>{state.announcement ? tr('tv.now.announcementTitle') : reported ? s.sceneName({ id: reported.sceneId, type: reported.type }) : s.sceneName(state.scene)}</strong>
          <span>{planned.text}</span>
        </div>
        {state.override && (
          <button type="button" className="btn small" disabled={s.busyKey === `${tv.id}:force`} onClick={() => void s.forceScene(tv.id, null, null)}>
            <Undo2 size={13} /> {tr('tv.force.clear')}
          </button>
        )}
      </div>
      {(warn || wrongScene) && (
        <div className="tv-mon-warn">
          <TriangleAlert size={13} /> {warn ?? tr('tv.mon.outOfDate')}
        </div>
      )}

      <div className="tv-mon-row">
        <span className="tv-mon-cap">{tr('tv.mon.baseScene')}</span>
        <BaseSceneSelect s={s} tv={tv} />
      </div>

      <div className="tv-mon-queue">
        <button type="button" className="tv-mon-block" onClick={() => openTab('banners')}>
          <span className="tv-mon-cap">
            <Image size={13} /> {tr('tv.mon.banners', { count: slides.length })}
          </span>
          {slides.length > 0 ? (
            <span className="tv-mon-thumbs">
              {slides.slice(0, 5).map((sl) => (
                <span key={sl.id} className={`tv-mon-thumb${isSlideActiveAt(sl, now) ? '' : ' is-later'}`} title={sl.title || undefined}>
                  <TvSlideMedia slide={sl} src={s.mediaUrl(sl.imageDataUrl)} isVideo={isVideoMediaRef(sl.imageDataUrl)} />
                </span>
              ))}
              {slides.length > 5 && <span className="tv-mon-more">+{slides.length - 5}</span>}
            </span>
          ) : (
            <span className="dim">{tr('tv.mon.none')}</span>
          )}
        </button>
        <button type="button" className="tv-mon-block" onClick={() => openTab('schedule')}>
          <span className="tv-mon-cap">
            <Layers size={13} /> {tr('tv.mon.schedule', { count: rules.length })}
          </span>
          {rules.length > 0 ? (
            rules.slice(0, 3).map((r, i) => (
              <span key={i} className="tv-mon-rule">
                <span className="mono">
                  {r.from}–{r.to}
                </span>{' '}
                {s.sceneName(s.sceneOf(r.sceneId))} <span className="dim">{daysText(r.days, tr)}</span>
              </span>
            ))
          ) : (
            <span className="dim">{tr('tv.mon.noSchedule')}</span>
          )}
          {rules.length > 3 && <span className="dim">+{rules.length - 3}</span>}
        </button>
      </div>
      {(cards.length > 0 || lines.length > 0) && (
        <div className="tv-mon-extras">
          {cards.length > 0 && (
            <span>
              <QrCode size={12} /> {cards.map((c) => c.label || 'QR').join(', ')}
            </span>
          )}
          {lines.length > 0 && <span title={lines.join(' • ')}>{tr('tv.mon.ticker', { count: lines.length })}</span>}
        </div>
      )}

      <footer className="tv-mon-foot">
        {tv.registered ? (
          <>
            <button type="button" className="btn small primary" onClick={() => onAction('show')}>
              <MonitorPlay size={13} /> {tr('tv.mon.previewAndShow')}
            </button>
            <button type="button" className="btn small" disabled={!tv.online || s.busyKey === `${tv.id}:reload`} onClick={() => s.sendCommand(tv.id, 'reload')}>
              <RefreshCw size={13} className={s.busyKey === `${tv.id}:reload` ? 'spin' : undefined} /> {tr('tv.screenReload')}
            </button>
          </>
        ) : (
          <button type="button" className="btn small primary" onClick={() => s.registerTv(tv.id)}>
            <Plus size={13} /> {tr('tv.mon.register')}
          </button>
        )}
        <span className="spacer" />
        {url && (
          <button type="button" className="icon-btn" aria-label={tr('tv.screensCopyUrl')} title={`${tr('tv.screensCopyUrl')}: ${url}`} onClick={() => s.copyUrl(url)}>
            {s.copiedUrl === url ? <Check size={14} /> : <Copy size={14} />}
          </button>
        )}
      </footer>

      {confirmDelete && (
        <ConfirmDialog
          danger
          title={tr('tv.mon.deleteTitle', { name: tv.label })}
          text={tr('tv.mon.deleteText')}
          confirmLabel={tr('tv.mon.delete')}
          onConfirm={() => s.removeTv(tv.id)}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </article>
  );
}

/** Overview "which TV shows what": a card per TV with its state, its queue and the quick actions. */
export function TvScreensTab({ s, openTab }: { s: TvStudio; openTab: (tab: TvTabId) => void }) {
  const { tr } = s;
  const now = useNow(30_000);
  const [action, setAction] = useState<{ tv: string; kind: TvActionKind } | null>(null);
  const [adding, setAdding] = useState(false);
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const submit = () => {
    if (!s.addTv(newId, newName)) return;
    setNewId('');
    setNewName('');
    setAdding(false);
  };

  return (
    <div className="tv-tab">
      <div className="tv-tab-bar">
        <span className="hint">{tr('tv.mon.hint')}</span>
        <span className="spacer" />
        <button type="button" className="btn small" disabled={s.screensLoading} onClick={() => void s.refreshScreens(true)}>
          <RefreshCw size={13} className={s.screensLoading ? 'spin' : undefined} /> {tr('tv.screensRefresh')}
        </button>
        <button type="button" className="btn small" onClick={() => setAdding((v) => !v)}>
          <Plus size={13} /> {tr('tv.screensAddBtn')}
        </button>
      </div>

      {adding && (
        <form
          className="tv-add"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input autoFocus className="input" maxLength={60} value={newName} placeholder={tr('tv.screensAddNamePlaceholder')} onChange={(e) => setNewName(e.target.value)} />
          <input className="input mono" maxLength={32} value={newId} placeholder={tr('tv.screensAddIdPlaceholder')} onChange={(e) => setNewId(e.target.value)} />
          <button type="submit" className="btn primary" disabled={!newId.trim()}>
            {tr('tv.screensAddBtn')}
          </button>
          <span className="hint">{tr('tv.mon.addHint')}</span>
        </form>
      )}

      {s.screensRemoteError && (
        <div className="notice warn">
          <TriangleAlert size={14} /> {s.screensRemoteError === 'insecure_url' ? tr('site.insecureUrl') : s.screensRemoteError}
        </div>
      )}

      {s.screens.length === 0 ? (
        <div className="empty-state">
          <Tv size={26} />
          <strong>{tr('tv.mon.emptyTitle')}</strong>
          <span>{tr('tv.screensEmpty')}</span>
          <button type="button" className="btn primary" onClick={() => openTab('server')}>
            {tr('tv.mon.howToConnect')}
          </button>
        </div>
      ) : (
        <div className="tv-mon-grid">
          {s.screens.map((tv) => (
            <ScreenCard
              key={tv.id}
              s={s}
              tv={tv}
              now={now}
              openTab={(tab) => {
                s.setTvId(tv.id);
                openTab(tab);
              }}
              onAction={(kind) => {
                s.setTvId(tv.id);
                setAction({ tv: tv.id, kind });
              }}
            />
          ))}
        </div>
      )}

      {action && <TvActionPreview s={s} initialTv={action.tv} initial={action.kind} onClose={() => setAction(null)} />}
    </div>
  );
}
