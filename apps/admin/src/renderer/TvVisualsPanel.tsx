import { Eye, Sparkles } from 'lucide-react';
import {
  autoSeasonalTheme,
  effectiveTvHud,
  TV_LIMITS,
  TV_SEASONAL_THEMES,
  type TvDisplayConfig,
  type TvHudConfig,
  type TvSeasonalTheme,
  type TvTickerConfig,
} from '@vade/protocol';
import { TV_THEME_ICON, TV_THEME_KEY } from './TvScheduleEditor';
import { Switch } from './ui';
import './viz/viz.css';

const HUD_SWITCHES: Array<{ key: keyof TvHudConfig; label: string; hint: string }> = [
  { key: 'showClock', label: 'tv.hudClock', hint: 'tv.hudClockHint' },
  { key: 'showFreeCount', label: 'tv.hudFree', hint: 'tv.hudFreeHint' },
  { key: 'showBusyCount', label: 'tv.hudBusy', hint: 'tv.hudBusyHint' },
];

type TrFn = (key: string, vars?: Record<string, string | number>) => string;

interface Props {
  draft: TvDisplayConfig;
  tr: TrFn;
  mutateDraft: (fn: (next: TvDisplayConfig) => void) => void;
}

export function TvVisualsPanel({ draft, tr, mutateDraft }: Props) {
  const ticker: TvTickerConfig = draft.ticker ?? {
    enabled: false,
    speed: TV_LIMITS.defaultTickerSpeed,
    text: {},
  };

  const patchTicker = (fn: (t: TvTickerConfig) => void) => {
    mutateDraft((d) => {
      const next: TvTickerConfig = d.ticker
        ? { enabled: d.ticker.enabled, speed: d.ticker.speed, text: { ...d.ticker.text } }
        : { enabled: false, speed: TV_LIMITS.defaultTickerSpeed, text: {} };
      fn(next);
      d.ticker = next;
    });
  };

  const hud = effectiveTvHud(draft);
  const theme: TvSeasonalTheme = draft.seasonalTheme ?? 'none';
  const autoToday = autoSeasonalTheme(new Date());

  return (
    <>
    <section className="section">
      <h2>
        <Eye size={17} /> {tr('tv.hudTitle')}
      </h2>
      <div className="hint">{tr('tv.hudDesc')}</div>
      <div className="tv-hud-switches">
        {HUD_SWITCHES.map((s) => (
          <label key={s.key} className="tv-hud-switch">
            <Switch
              on={hud[s.key]}
              label={tr(s.label)}
              onChange={(v) => mutateDraft((d) => void (d.hud = { ...effectiveTvHud(d), [s.key]: v }))}
            />
            <span>
              <strong>{tr(s.label)}</strong>
              <span className="hint">{tr(s.hint)}</span>
            </span>
          </label>
        ))}
      </div>
    </section>

    <section className="section">
      <h2>
        <Sparkles size={17} /> {tr('tv.visualsTitle')}
      </h2>
      <div className="hint">{tr('tv.visualsDesc')}</div>

      <div className="field" style={{ marginTop: 10 }}>
        <label>{tr('tv.seasonalThemeLabel')}</label>
        <div className="tv-theme-grid" role="radiogroup" aria-label={tr('tv.seasonalThemeLabel')}>
          {TV_SEASONAL_THEMES.map((th) => (
            <button
              key={th}
              type="button"
              role="radio"
              aria-checked={theme === th}
              className={`viz-chip tv-theme-chip${theme === th ? ' active' : ''}`}
              onClick={() => mutateDraft((d) => void (d.seasonalTheme = th === 'none' ? undefined : th))}
            >
              <span className="tv-theme-chip__icon" aria-hidden="true">
                {TV_THEME_ICON[th]}
              </span>
              {tr(TV_THEME_KEY[th])}
            </button>
          ))}
        </div>
        {theme === 'auto' && (
          <span className="hint">{tr('tv.themeAutoToday', { theme: tr(TV_THEME_KEY[autoToday]) })}</span>
        )}
        <span className="hint">{tr('tv.seasonalThemeHint')}</span>
      </div>

      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field">
          <label>{tr('tv.tickerEnabled')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Switch
              on={ticker.enabled}
              label={tr('tv.tickerEnabled')}
              onChange={(v) => patchTicker((t) => void (t.enabled = v))}
            />
            <span className="muted" style={{ fontSize: 12 }}>
              {tr('tv.tickerSpeed', { speed: ticker.speed })}
            </span>
          </div>
          <input
            type="range"
            min={TV_LIMITS.minTickerSpeed}
            max={TV_LIMITS.maxTickerSpeed}
            step={5}
            value={ticker.speed}
            onChange={(e) => patchTicker((t) => void (t.speed = Number(e.target.value)))}
          />
        </div>
      </div>

      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field">
          <label>{tr('tv.tickerTextPl')}</label>
          <input
            className="input"
            maxLength={TV_LIMITS.maxTickerTextLen}
            value={ticker.text.pl ?? ''}
            onChange={(e) => patchTicker((t) => void (t.text.pl = e.target.value))}
          />
        </div>
        <div className="field">
          <label>{tr('tv.tickerTextUa')}</label>
          <input
            className="input"
            maxLength={TV_LIMITS.maxTickerTextLen}
            value={ticker.text.ua ?? ''}
            onChange={(e) => patchTicker((t) => void (t.text.ua = e.target.value))}
          />
        </div>
        <div className="field full">
          <label>{tr('tv.tickerTextEn')}</label>
          <input
            className="input"
            maxLength={TV_LIMITS.maxTickerTextLen}
            value={ticker.text.en ?? ''}
            onChange={(e) => patchTicker((t) => void (t.text.en = e.target.value))}
          />
        </div>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>
        {tr('tv.tickerPublicHint')}
      </div>
    </section>
    </>
  );
}
