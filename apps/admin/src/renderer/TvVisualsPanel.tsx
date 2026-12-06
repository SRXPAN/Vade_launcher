import { Sparkles } from 'lucide-react';
import {
  TV_LIMITS,
  TV_SEASONAL_THEMES,
  type TvDisplayConfig,
  type TvSeasonalTheme,
  type TvTickerConfig,
} from '@vade/protocol';
import { TV_THEME_KEY } from './TvScheduleEditor';
import { Segmented, Switch } from './ui';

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

  return (
    <section className="section">
      <h2>
        <Sparkles size={17} /> {tr('tv.visualsTitle')}
      </h2>
      <div className="hint">{tr('tv.visualsDesc')}</div>

      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field">
          <label>{tr('tv.seasonalThemeLabel')}</label>
          <div>
            <Segmented<TvSeasonalTheme>
              value={draft.seasonalTheme ?? 'none'}
              options={TV_SEASONAL_THEMES.map((th) => ({ value: th, label: tr(TV_THEME_KEY[th]) }))}
              onChange={(th) => mutateDraft((d) => void (d.seasonalTheme = th === 'none' ? undefined : th))}
            />
          </div>
          <span className="hint">{tr('tv.seasonalThemeHint')}</span>
        </div>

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
  );
}
