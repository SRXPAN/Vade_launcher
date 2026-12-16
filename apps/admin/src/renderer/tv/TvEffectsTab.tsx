import { Plus, Trash2 } from 'lucide-react';
import {
  autoSeasonalTheme,
  effectiveTvHud,
  TV_LIMITS,
  TV_SEASONAL_THEMES,
  type TvHudConfig,
  type TvSeasonalTheme,
  type TvTickerConfig,
  type TvTickerText,
} from '@vade/protocol';
import { Switch } from '../ui';
import { ScreenTargetPicker } from './ScreenTargetPicker';
import { ensureScreen, nextUniqueId } from './tvHelpers';
import { TV_THEME_KEY } from './tvParts';
import type { TvStudio } from './useTvStudio';

const HUD_KEYS: Array<{ key: keyof TvHudConfig; label: string; hint: string }> = [
  { key: 'showFreeCount', label: 'tv.hudFree', hint: 'tv.hudFreeHint' },
  { key: 'showBusyCount', label: 'tv.hudBusy', hint: 'tv.hudBusyHint' },
  { key: 'showClock', label: 'tv.hudClock', hint: 'tv.hudClockHint' },
];
const TICKER_LANGS: Array<{ key: keyof TvTickerText; label: string }> = [
  { key: 'pl', label: 'tv.tickerTextPl' },
  { key: 'ua', label: 'tv.tickerTextUa' },
  { key: 'en', label: 'tv.tickerTextEn' },
];
const MAIN = '';

function Ticker({ s }: { s: TvStudio }) {
  const { tr, draft } = s;
  const ticker: TvTickerConfig = draft.ticker ?? { enabled: false, speed: TV_LIMITS.defaultTickerSpeed, text: {} };
  const patch = (fn: (t: TvTickerConfig) => void) =>
    s.mutateDraft((d) => {
      d.ticker ??= { enabled: false, speed: TV_LIMITS.defaultTickerSpeed, text: {} };
      fn(d.ticker);
    });
  // The main line and the extra ones look and work the same here; only the storage differs.
  const lines = [{ id: MAIN, enabled: true, text: ticker.text, screens: ticker.screens }, ...(ticker.items ?? [])];
  const patchLine = (id: string, fn: (line: { text: TvTickerText; screens?: string[]; enabled?: boolean }) => void) =>
    patch((t) => {
      if (id === MAIN) fn(t);
      else t.items?.filter((x) => x.id === id).forEach(fn);
    });

  return (
    <section className="tv-block">
      <div className="tv-card-head">
        <h3>{tr('tv.fx.tickerTitle')}</h3>
        <span className="spacer" />
        <Switch on={ticker.enabled} label={tr('tv.tickerEnabled')} onChange={(v) => patch((t) => void (t.enabled = v))} />
      </div>
      <div className="hint">{tr('tv.tickerPublicHint')}</div>
      {ticker.enabled && (
        <>
          <label className="tv-crop-slider">
            <span>{tr('tv.tickerSpeed', { speed: ticker.speed })}</span>
            <input type="range" min={TV_LIMITS.minTickerSpeed} max={TV_LIMITS.maxTickerSpeed} step={5} value={ticker.speed} onChange={(e) => patch((t) => void (t.speed = Number(e.target.value)))} />
          </label>
          {lines.map((line, i) => (
            <article key={line.id} className="tv-rule">
              <div className="tv-inline">
                <span className="tv-rule-num">{i + 1}</span>
                {TICKER_LANGS.map((l) => (
                  <input
                    key={l.key}
                    className="input tv-grow"
                    maxLength={TV_LIMITS.maxTickerTextLen}
                    aria-label={tr(l.label)}
                    placeholder={tr(l.label)}
                    value={line.text[l.key] ?? ''}
                    onChange={(e) => patchLine(line.id, (x) => void (x.text = { ...x.text, [l.key]: e.target.value }))}
                  />
                ))}
                {line.id !== MAIN && (
                  <>
                    <Switch on={line.enabled} label={tr('tv.fx.lineEnabled')} onChange={(v) => patchLine(line.id, (x) => void (x.enabled = v))} />
                    <button
                      type="button"
                      className="icon-btn is-danger"
                      title={tr('tv.fx.lineDelete')}
                      onClick={() => patch((t) => void (t.items = (t.items ?? []).filter((x) => x.id !== line.id)))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
              <ScreenTargetPicker
                screens={s.screens}
                value={line.screens}
                tr={tr}
                onChange={(next) =>
                  patchLine(line.id, (x) => {
                    if (next) x.screens = next;
                    else delete x.screens;
                  })
                }
              />
            </article>
          ))}
          <button
            type="button"
            className="btn small tv-self-start"
            disabled={(ticker.items?.length ?? 0) >= TV_LIMITS.maxTickerItems}
            onClick={() => patch((t) => void (t.items = [...(t.items ?? []), { id: nextUniqueId('line', (t.items ?? []).map((x) => x.id)), enabled: true, text: {} }]))}
          >
            <Plus size={13} /> {tr('tv.fx.lineAdd')}
          </button>
        </>
      )}
    </section>
  );
}

/** What runs on top of the scenes: ticker, seasonal animation, clock and counters; for all TVs, with own settings per TV. */
export function TvEffectsTab({ s }: { s: TvStudio }) {
  const { tr, draft } = s;
  const hud = effectiveTvHud(draft);
  const theme: TvSeasonalTheme = draft.seasonalTheme ?? 'none';

  return (
    <>
      <Ticker s={s} />

      <section className="tv-block">
        <h3>{tr('tv.visualsTitle')}</h3>
        <div className="hint">{tr('tv.seasonalThemeHint')}</div>
        <div className="tv-target" role="radiogroup" aria-label={tr('tv.seasonalThemeLabel')}>
          {TV_SEASONAL_THEMES.map((th) => (
            <button
              key={th}
              type="button"
              role="radio"
              aria-checked={theme === th}
              className={`tv-target-chip${theme === th ? ' is-on' : ''}`}
              onClick={() =>
                s.mutateDraft((d) => {
                  if (th === 'none') delete d.seasonalTheme;
                  else d.seasonalTheme = th;
                })
              }
            >
              {tr(TV_THEME_KEY[th])}
            </button>
          ))}
        </div>
        {theme === 'auto' && <span className="hint">{tr('tv.themeAutoToday', { theme: tr(TV_THEME_KEY[autoSeasonalTheme(new Date())]) })}</span>}
      </section>

      <section className="tv-block">
        <h3>{tr('tv.hudTitle')}</h3>
        <div className="hint">{tr('tv.hudDesc')}</div>
        {HUD_KEYS.map((h) => (
          <label key={h.key} className="tv-check-row">
            <Switch on={hud[h.key]} label={tr(h.label)} onChange={(v) => s.mutateDraft((d) => void (d.hud = { ...effectiveTvHud(d), [h.key]: v }))} />
            <span>
              <strong>{tr(h.label)}</strong>
              <span className="hint">{tr(h.hint)}</span>
            </span>
          </label>
        ))}
      </section>

      {s.screens.length > 0 && (
        <section className="tv-block">
          <h3>{tr('tv.fx.perTvTitle')}</h3>
          <div className="hint">{tr('tv.fx.perTvHint')}</div>
          {s.screens.map((tv) => {
            const own = draft.screens.find((x) => x.id === tv.id);
            return (
              <div key={tv.id} className="tv-inline tv-base-row">
                <span className={`tv-screen-dot ${tv.online ? 'on' : 'off'}`} />
                <strong>
                  {tv.n} · {tv.label}
                </strong>
                <span className="spacer" />
                <select
                  className="input"
                  aria-label={tr('tv.screenThemeLabel')}
                  value={own?.seasonalTheme ?? ''}
                  onChange={(e) =>
                    s.mutateDraft((d) => {
                      const scr = ensureScreen(d, tv.id);
                      if (!scr) return;
                      if (e.target.value) scr.seasonalTheme = e.target.value as TvSeasonalTheme;
                      else delete scr.seasonalTheme;
                    })
                  }
                >
                  <option value="">{tr('tv.screenThemeInherit')}</option>
                  {TV_SEASONAL_THEMES.map((th) => (
                    <option key={th} value={th}>
                      {tr(TV_THEME_KEY[th])}
                    </option>
                  ))}
                </select>
                <label className="tv-check-row is-inline">
                  <Switch
                    on={Boolean(own?.hud)}
                    label={tr('tv.fx.ownHud')}
                    onChange={(v) =>
                      s.mutateDraft((d) => {
                        const scr = ensureScreen(d, tv.id);
                        if (!scr) return;
                        if (v) scr.hud = effectiveTvHud(d);
                        else delete scr.hud;
                      })
                    }
                  />
                  <span>{tr('tv.fx.ownHud')}</span>
                </label>
                {own?.hud && (
                  <span className="tv-target">
                    {HUD_KEYS.map((h) => (
                      <button
                        key={h.key}
                        type="button"
                        aria-pressed={own.hud![h.key]}
                        className={`tv-target-chip${own.hud![h.key] ? ' is-on' : ''}`}
                        onClick={() =>
                          s.mutateDraft((d) => {
                            const scr = d.screens.find((x) => x.id === tv.id);
                            if (scr?.hud) scr.hud = { ...scr.hud, [h.key]: !scr.hud[h.key] };
                          })
                        }
                      >
                        {tr(h.label)}
                      </button>
                    ))}
                  </span>
                )}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}
