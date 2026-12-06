import { LoaderCircle, Megaphone, Radio, StopCircle, Tv } from 'lucide-react';
import { useState } from 'react';
import { TV_LIMITS, type AppLanguage, type SiteContent, type SiteContentPromoBar } from '@vade/protocol';
import { api, errorText } from '../api';
import { translate, useI18n } from '../i18n';
import { Option, useToast } from '../ui';
import {
  buildPromoTvSlide,
  isoToWarsawInput,
  resolveLocalized,
  warsawInputToIso,
} from './helpers';
import { LocalizedInputs } from './LocalizedInputs';

interface PromoEditorProps {
  draft: SiteContent;
  mutate: (fn: (d: SiteContent) => void) => void;
  readOnly: boolean;
  onOpenTvTab?: () => void;
}

const DEFAULT_PROMO: SiteContentPromoBar = {
  enabled: false,
  text: { pl: '', uk: '', en: '', ru: '' },
  url: '',
  startAt: null,
  endAt: null,
};

/** Edits scheduled `promoBar` (`Europe/Warsaw`) and supports exporting a matching banner slide directly to TV kiosk config. */
export function PromoEditor({ draft, mutate, readOnly, onOpenTvTab }: PromoEditorProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [sendingToTv, setSendingToTv] = useState(false);
  const promo = draft.promoBar ?? DEFAULT_PROMO;

  const badUrl = Boolean(promo.url.trim()) && !/^https:\/\//i.test(promo.url.trim());

  const sendToTv = async () => {
    const titleText = resolveLocalized(promo.text, 'pl');
    if (!titleText.trim()) {
      toast('warn', t('siteContent.promoNeedTextForTv'));
      return;
    }
    setSendingToTv(true);
    try {
      const tvCfg = await api.getTvConfig();
      if (tvCfg.slides.length >= TV_LIMITS.maxSlides) {
        toast('error', t('siteContent.promoTvLimit', { max: TV_LIMITS.maxSlides }));
        return;
      }
      // The slide is shown on the TV: its words follow the TV language, not the admin UI language.
      const tvLang: AppLanguage = tvCfg.lang === 'ua' ? 'uk' : tvCfg.lang;
      const newSlide = buildPromoTvSlide(
        promo,
        tvCfg.slides.map((s) => s.id),
        {
          lang: tvLang,
          badge: translate(tvLang, 'siteContent.promoTvBadge'),
          windowWords: {
            from: (time) => translate(tvLang, 'siteContent.windowFrom', { time }),
            until: (time) => translate(tvLang, 'siteContent.windowUntil', { time }),
          },
        },
      );
      await api.saveTvConfig({
        ...tvCfg,
        slides: [...tvCfg.slides, newSlide],
      });
      toast('ok', t('siteContent.promoSentToTv'));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setSendingToTv(false);
    }
  };

  return (
    <section className="section">
      <h2>
        <Megaphone size={17} /> {t('siteContent.promoTitle')}
      </h2>
      <div className="hint">{t('siteContent.promoHint')}</div>

      <Option
        title={t('siteContent.promoEnabled')}
        desc={t('siteContent.promoEnabledDesc')}
        on={promo.enabled}
        disabled={readOnly}
        onChange={(v) =>
          mutate((d) => {
            d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), enabled: v };
          })
        }
      />

      <div style={{ marginTop: 10 }}>
        <LocalizedInputs
          label={t('siteContent.promoText')}
          value={promo.text}
          requireAll={promo.enabled}
          disabled={readOnly}
          maxLength={180}
          onChange={(val) =>
            mutate((d) => {
              d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), text: val };
            })
          }
        />
      </div>

      <div className="field" style={{ marginTop: 10 }}>
        <label>{t('siteContent.promoUrl')}</label>
        <input
          className="input mono"
          value={promo.url}
          disabled={readOnly}
          placeholder="https://vade.pl/promo"
          onChange={(e) =>
            mutate((d) => {
              d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), url: e.target.value };
            })
          }
        />
        {badUrl && <span className="hint" style={{ color: 'var(--warn)' }}>{t('siteContent.httpsOnlyWarn')}</span>}
      </div>

      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field">
          <label>{t('siteContent.promoStartAt')}</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="datetime-local"
              className="input mono"
              value={isoToWarsawInput(promo.startAt)}
              disabled={readOnly}
              onChange={(e) =>
                mutate((d) => {
                  d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), startAt: warsawInputToIso(e.target.value) };
                })
              }
            />
            {promo.startAt != null && (
              <button
                type="button"
                className="btn small"
                disabled={readOnly}
                onClick={() =>
                  mutate((d) => {
                    d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), startAt: null };
                  })
                }
              >
                {t('siteContent.clearDate')}
              </button>
            )}
          </div>
        </div>

        <div className="field">
          <label>{t('siteContent.promoEndAt')}</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="datetime-local"
              className="input mono"
              value={isoToWarsawInput(promo.endAt)}
              disabled={readOnly}
              onChange={(e) =>
                mutate((d) => {
                  d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), endAt: warsawInputToIso(e.target.value) };
                })
              }
            />
            {promo.endAt != null && (
              <button
                type="button"
                className="btn small"
                disabled={readOnly}
                onClick={() =>
                  mutate((d) => {
                    d.promoBar = { ...(d.promoBar ?? DEFAULT_PROMO), endAt: null };
                  })
                }
              >
                {t('siteContent.clearDate')}
              </button>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className="btn"
          disabled={readOnly || sendingToTv}
          onClick={() => void sendToTv()}
        >
          {sendingToTv ? <LoaderCircle size={15} className="spin" /> : <Tv size={15} />}
          {t('siteContent.sendToTv')}
        </button>
        {onOpenTvTab && (
          <button type="button" className="btn small ghost" onClick={onOpenTvTab}>
            {t('siteContent.openTvTab')}
          </button>
        )}
      </div>
    </section>
  );
}

interface StreamEditorProps {
  draft: SiteContent;
  mutate: (fn: (d: SiteContent) => void) => void;
  readOnly: boolean;
  /**
   * "We are live" / "End stream": save the draft with the stream switched and publish it at once
   * (the main process computes autoOffAt at publish time).
   */
  onSetLive: (active: boolean, autoOffHours: number) => void;
  liveBusy?: boolean;
}

function defaultStreamConfig() {
  return {
    active: false,
    url: '',
    autoOffAt: null as number | string | null,
    text: {
      pl: translate('pl', 'siteset.defaultStreamHeadline' as never),
      uk: translate('uk', 'siteset.defaultStreamHeadline' as never),
      en: translate('en', 'siteset.defaultStreamHeadline' as never),
      ru: '\u041f\u0440\u044f\u043c\u0430\u044f \u0442\u0440\u0430\u043d\u0441\u043b\u044f\u0446\u0438\u044f',
    },
    subtitle: {
      pl: translate('pl', 'siteset.defaultStreamSubtitle' as never),
      uk: translate('uk', 'siteset.defaultStreamSubtitle' as never),
      en: translate('en', 'siteset.defaultStreamSubtitle' as never),
      ru: '\u0421\u043c\u043e\u0442\u0440\u0435\u0442\u044c \u0441\u0435\u0439\u0447\u0430\u0441',
    },
  };
}

/** Edits `liveStream`; "Go live" (+N hours autoOffAt) and "Stop" save and publish at once. */
export function StreamEditor({ draft, mutate, readOnly, onSetLive, liveBusy = false }: StreamEditorProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [autoOffHours, setAutoOffHours] = useState(4);
  const stream = draft.liveStream ?? defaultStreamConfig();

  const badUrl = Boolean(stream.url.trim()) && !/^https:\/\//i.test(stream.url.trim());
  const autoOffDisplay = isoToWarsawInput(stream.autoOffAt);

  const goLive = () => {
    if (!/^https:\/\//i.test(stream.url.trim())) {
      toast('warn', t('siteContent.streamNeedHttpsUrl'));
      return;
    }
    onSetLive(true, autoOffHours);
  };

  const stopStream = () => {
    onSetLive(false, autoOffHours);
  };

  return (
    <section className="section">
      <div className="sc-section-head">
        <div>
          <h2>
            <Radio size={17} /> {t('siteContent.streamTitle')}
          </h2>
          <div className="hint">{t('siteContent.streamHint')}</div>
        </div>
        <span className={`badge ${stream.active ? 'st-online' : 'st-offline'}`}>
          <span className="dot" />
          {stream.active ? t('siteContent.streamOn') : t('siteContent.streamOff')}
        </span>
      </div>

      <div className="sc-stream-actions">
        <div className="field" style={{ width: 150 }}>
          <label>{t('siteContent.streamAutoOffHours')}</label>
          <input
            type="number"
            min={0.5}
            max={48}
            step={0.5}
            className="input mono"
            value={autoOffHours}
            disabled={readOnly}
            onChange={(e) => setAutoOffHours(Math.min(48, Math.max(0.5, Number(e.target.value) || 4)))}
          />
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {[2, 4, 6].map((h) => (
            <button
              key={h}
              type="button"
              className={`btn small ${autoOffHours === h ? 'primary' : ''}`}
              disabled={readOnly}
              onClick={() => setAutoOffHours(h)}
            >
              {h}h
            </button>
          ))}
          <button type="button" className="btn primary" disabled={readOnly || liveBusy} onClick={goLive}>
            {liveBusy ? <LoaderCircle size={15} className="spin" /> : <Radio size={15} />} {t('siteContent.streamGoLive')}
          </button>
          <button type="button" className="btn danger" disabled={readOnly || liveBusy || !stream.active} onClick={stopStream}>
            <StopCircle size={15} /> {t('siteContent.streamStop')}
          </button>
        </div>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>
        {t('siteContent.streamLiveHint')}
      </div>

      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field full">
          <label>{t('siteContent.streamUrl')}</label>
          <input
            className="input mono"
            value={stream.url}
            disabled={readOnly}
            placeholder="https://www.twitch.tv/vade_cyber"
            onChange={(e) =>
              mutate((d) => {
                d.liveStream = { ...(d.liveStream ?? defaultStreamConfig()), url: e.target.value };
              })
            }
          />
          {badUrl && <span className="hint" style={{ color: 'var(--warn)' }}>{t('siteContent.httpsOnlyWarn')}</span>}
        </div>
        <div className="field full">
          <label>{t('siteContent.streamAutoOffAt')}</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="datetime-local"
              className="input mono"
              value={autoOffDisplay}
              disabled={readOnly}
              onChange={(e) =>
                mutate((d) => {
                  d.liveStream = { ...(d.liveStream ?? defaultStreamConfig()), autoOffAt: warsawInputToIso(e.target.value) };
                })
              }
            />
            {stream.autoOffAt != null && (
              <button
                type="button"
                className="btn small"
                disabled={readOnly}
                onClick={() =>
                  mutate((d) => {
                    d.liveStream = { ...(d.liveStream ?? defaultStreamConfig()), autoOffAt: null };
                  })
                }
              >
                {t('siteContent.clearDate')}
              </button>
            )}
          </div>
        </div>
      </div>

      <div style={{ marginTop: 10 }}>
        <LocalizedInputs
          label={t('siteContent.streamHeadline')}
          value={stream.text}
          disabled={readOnly}
          maxLength={80}
          onChange={(val) =>
            mutate((d) => {
              d.liveStream = { ...(d.liveStream ?? defaultStreamConfig()), text: val };
            })
          }
        />
        <LocalizedInputs
          label={t('siteContent.streamSubtitle')}
          value={stream.subtitle}
          disabled={readOnly}
          maxLength={120}
          onChange={(val) =>
            mutate((d) => {
              d.liveStream = { ...(d.liveStream ?? defaultStreamConfig()), subtitle: val };
            })
          }
        />
      </div>
    </section>
  );
}
