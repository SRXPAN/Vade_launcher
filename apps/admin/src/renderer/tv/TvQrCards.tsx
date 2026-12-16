import { ChevronDown, Globe, LoaderCircle, Palette, QrCode, Share2, Trash2, Upload, Wifi } from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import { isForScreen, isWifiQrText, TV_LIMITS, type TvQrBgType, type TvQrCard, type TvQrScope, type TvQrSource } from '@vade/protocol';
import { errorText } from '../api';
import { buildWifiQrString, optimizeQrBgImage, optimizeQrCodeImage, type WifiSecurity } from '../imageOpt';
import { Segmented, Switch } from '../ui';
import { ScreenTargetPicker } from './ScreenTargetPicker';
import { isClubWebsiteHttpUrl, kbOf, nextUniqueId, QR_BG_PRESETS, safeQrDataUrl } from './tvHelpers';
import type { TvStudio } from './useTvStudio';

type Preset = 'wifi' | 'site' | 'social' | 'upload';

const PRESETS: Array<{ id: Preset; icon: typeof Wifi; title: string; desc: string; bg: string }> = [
  { id: 'wifi', icon: Wifi, title: 'tv.qrPresetWifi', desc: 'tv.qrPresetWifiDesc', bg: '#132238' },
  { id: 'site', icon: Globe, title: 'tv.qrPresetSite', desc: 'tv.qrPresetSiteDesc', bg: '#0f242c' },
  { id: 'social', icon: Share2, title: 'tv.qrPresetSocial', desc: 'tv.qrPresetSocialDesc', bg: '#221536' },
  { id: 'upload', icon: Upload, title: 'tv.qrPresetUpload', desc: 'tv.qrPresetUploadDesc', bg: '#161b26' },
];

function QrThumb({ card, emptyText }: { card: TvQrCard; emptyText: string }) {
  const src = card.qrSource === 'upload' ? card.qrImageDataUrl : safeQrDataUrl(card.qrText ?? '').dataUrl;
  const style: CSSProperties = { backgroundColor: card.bgColor };
  if (card.bgType === 'image' && card.bgImageDataUrl) style.backgroundImage = `url("${card.bgImageDataUrl}")`;
  return (
    <div className="tv-qr-mini" style={style}>
      <span className="tv-qr-mini-code">{src ? <img src={src} alt={card.label || 'QR'} /> : emptyText}</span>
      <strong>{card.label}</strong>
      {card.sublabel && <span>{card.sublabel}</span>}
    </div>
  );
}

function QrCardEditor({ s, card, idx, startWifi }: { s: TvStudio; card: TvQrCard; idx: number; startWifi: boolean }) {
  const { tr } = s;
  const [styleOpen, setStyleOpen] = useState(false);
  const [wifiOpen, setWifiOpen] = useState(startWifi);
  const [wifi, setWifi] = useState<{ ssid: string; password: string; security: WifiSecurity }>({ ssid: '', password: '', security: 'WPA' });
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const bgRef = useRef<HTMLInputElement>(null);
  const patch = (fn: (c: TvQrCard) => void) =>
    s.mutateDraft((d) => {
      const item = d.qrCards.find((x) => x.id === card.id);
      if (item) fn(item);
    });
  const upload = async (file: File | undefined, optimize: (f: File) => Promise<{ dataUrl: string }>, apply: (c: TvQrCard, ref: string) => void) => {
    if (!file) return;
    setBusy(true);
    try {
      const { dataUrl } = await optimize(file);
      patch((c) => apply(c, dataUrl));
    } catch (e) {
      s.toast('error', `${tr('tv.imageOptError')}: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const scope = card.scope ?? 'both';
  const tooLong = card.qrSource === 'generate' && safeQrDataUrl(card.qrText ?? '').tooLong;

  return (
    <article className={`tv-item${card.enabled ? '' : ' is-disabled'}`}>
      <input
        ref={codeRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void upload(e.target.files?.[0], optimizeQrCodeImage, (c, ref) => {
            c.qrSource = 'upload';
            c.qrImageDataUrl = ref;
          });
          e.target.value = '';
        }}
      />
      <input
        ref={bgRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void upload(e.target.files?.[0], optimizeQrBgImage, (c, ref) => {
            c.bgType = 'image';
            c.bgImageDataUrl = ref;
          });
          e.target.value = '';
        }}
      />
      <div className="tv-item-media is-narrow">
        <QrThumb card={card} emptyText={tr('tv.qrPreviewEmpty')} />
      </div>
      <div className="tv-item-body">
        <div className="tv-card-head">
          <strong>{tr('tv.qrCardNum', { num: idx + 1 })}</strong>
          <span className="spacer" />
          <Switch on={card.enabled} label={tr('tv.qrEnabled')} onChange={(v) => patch((c) => void (c.enabled = v))} />
          <button type="button" className="icon-btn is-danger" title={tr('tv.qrDelete')} onClick={() => s.mutateDraft((d) => void (d.qrCards = d.qrCards.filter((x) => x.id !== card.id)))}>
            <Trash2 size={14} />
          </button>
        </div>

        <ScreenTargetPicker
          screens={s.screens}
          value={card.screens}
          tr={tr}
          onChange={(next) =>
            patch((c) => {
              if (next) c.screens = next;
              else delete c.screens;
            })
          }
        />

        <div className="form-grid">
          <div className="field">
            <label>{tr('tv.qrLabel')}</label>
            <input className="input" maxLength={40} placeholder={tr('tv.qrLabelPlaceholder')} value={card.label} onChange={(e) => patch((c) => void (c.label = e.target.value))} />
          </div>
          <div className="field">
            <label>{tr('tv.qrSublabel')}</label>
            <input className="input" maxLength={60} placeholder={tr('tv.qrSublabelPlaceholder')} value={card.sublabel ?? ''} onChange={(e) => patch((c) => void (c.sublabel = e.target.value))} />
          </div>
        </div>

        <div className="tv-inline">
          <Segmented<TvQrSource>
            value={card.qrSource}
            options={[
              { value: 'generate', label: tr('tv.qrSourceGenerate') },
              { value: 'upload', label: tr('tv.qrSourceUpload') },
            ]}
            onChange={(v) => patch((c) => void (c.qrSource = v))}
          />
          {card.qrSource === 'generate' ? (
            <button type="button" className={`btn small${wifiOpen ? ' is-active' : ''}`} onClick={() => setWifiOpen((v) => !v)}>
              <Wifi size={14} /> {tr('tv.wifiToggle')}
            </button>
          ) : (
            <>
              <button type="button" className="btn small" disabled={busy} onClick={() => s.requireOwner(tr('tv.unlockHint'), () => codeRef.current?.click())}>
                {busy ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />} {tr('tv.qrUploadBtn')}
              </button>
              <span className="hint">{card.qrImageDataUrl ? tr('tv.imageSizeKb', { kb: kbOf(card.qrImageDataUrl) }) : tr('tv.qrNoImage')}</span>
            </>
          )}
        </div>

        {card.qrSource === 'generate' && (
          <div className="field">
            <input
              className="input mono"
              maxLength={500}
              spellCheck={false}
              aria-label={tr('tv.qrText')}
              placeholder={tr('tv.qrTextPlaceholder')}
              value={card.qrText ?? ''}
              onChange={(e) =>
                patch((c) => {
                  c.qrText = e.target.value;
                  // Wi-Fi payloads carry the password: keep such cards in the hall only.
                  if (isWifiQrText(c.qrText)) c.scope = 'lan';
                })
              }
            />
            {tooLong && <span className="hint is-err">{tr('tv.qrTooLong')}</span>}
            {isClubWebsiteHttpUrl(card.qrText, s.settings.site.url) && <span className="hint">{tr('tv.qrUtmNote')}</span>}
          </div>
        )}
        {card.qrSource === 'generate' && wifiOpen && (
          <div className="tv-spoiler-panel">
            <div className="form-grid">
              <div className="field">
                <label>{tr('tv.wifiSsid')}</label>
                <input className="input" placeholder={tr('tv.wifiSsidPlaceholder')} value={wifi.ssid} onChange={(e) => setWifi({ ...wifi, ssid: e.target.value })} />
              </div>
              <div className="field">
                <label>{tr('tv.wifiPassword')}</label>
                <input className="input" disabled={wifi.security === 'nopass'} placeholder={tr('tv.wifiPasswordPlaceholder')} value={wifi.password} onChange={(e) => setWifi({ ...wifi, password: e.target.value })} />
              </div>
            </div>
            <div className="tv-inline">
              <Segmented<WifiSecurity>
                value={wifi.security}
                options={[
                  { value: 'WPA', label: tr('tv.wifiSecWpa') },
                  { value: 'WEP', label: tr('tv.wifiSecWep') },
                  { value: 'nopass', label: tr('tv.wifiSecNopass') },
                ]}
                onChange={(security) => setWifi({ ...wifi, security })}
              />
              <button
                type="button"
                className="btn small primary"
                disabled={!wifi.ssid.trim()}
                onClick={() => {
                  patch((c) => {
                    c.qrText = buildWifiQrString(wifi.ssid.trim(), wifi.password, wifi.security);
                    c.scope = 'lan';
                  });
                  setWifiOpen(false);
                }}
              >
                {tr('tv.wifiApply')}
              </button>
            </div>
          </div>
        )}

        <div className="tv-spoiler-bar">
          <button type="button" aria-expanded={styleOpen} className={`tv-spoiler-btn${styleOpen ? ' open' : ''}`} onClick={() => setStyleOpen((v) => !v)}>
            <Palette size={13} /> <span>{tr('tv.qrSpoilerStyle')}</span>
            <ChevronDown size={13} className="tv-spoiler-chev" />
          </button>
        </div>
        {styleOpen && (
          <div className="tv-spoiler-panel">
            <div className="field">
              <label>{tr('tv.qrScope')}</label>
              <Segmented<TvQrScope>
                value={scope}
                options={[
                  { value: 'lan', label: tr('tv.qrScopeLan') },
                  { value: 'public', label: tr('tv.qrScopePublic') },
                  { value: 'both', label: tr('tv.qrScopeBoth') },
                ]}
                onChange={(v) => patch((c) => void (c.scope = v))}
              />
              {isWifiQrText(card.qrText) && scope !== 'lan' && <span className="hint is-warn">{tr('tv.wifiLanOnlyNote')}</span>}
              {card.qrSource === 'upload' && scope !== 'lan' && <span className="hint">{tr('tv.qrUploadScopeHint')}</span>}
            </div>
            <div className="field">
              <label>{tr('tv.qrBgType')}</label>
              <div className="tv-inline">
                <Segmented<TvQrBgType>
                  value={card.bgType}
                  options={[
                    { value: 'color', label: tr('tv.qrBgColor') },
                    { value: 'image', label: tr('tv.qrBgImage') },
                  ]}
                  onChange={(v) => patch((c) => void (c.bgType = v))}
                />
                {card.bgType === 'color' ? (
                  <>
                    <input type="color" className="tv-color" aria-label={tr('tv.qrBgColor')} value={card.bgColor || '#161b26'} onChange={(e) => patch((c) => void (c.bgColor = e.target.value))} />
                    {QR_BG_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        title={preset}
                        aria-pressed={card.bgColor.toLowerCase() === preset}
                        className="tv-swatch"
                        style={{ background: preset }}
                        onClick={() => patch((c) => void (c.bgColor = preset))}
                      />
                    ))}
                  </>
                ) : (
                  <button type="button" className="btn small" disabled={busy} onClick={() => s.requireOwner(tr('tv.unlockHint'), () => bgRef.current?.click())}>
                    <Upload size={14} /> {tr('tv.qrBgUploadBtn')}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

/** QR cards under the banner of the "map + promo" scene; every TV shows at most four. */
export function TvQrCards({ s }: { s: TvStudio }) {
  const { tr, draft } = s;
  const [wifiCard, setWifiCard] = useState<string | null>(null);
  const full = draft.qrCards.length >= TV_LIMITS.maxQrCards;
  const onTv = draft.qrCards.filter((c) => c.enabled && c.scope !== 'public' && isForScreen(c, s.tvId)).length;

  const add = (preset: (typeof PRESETS)[number]) => {
    const id = nextUniqueId('qr', draft.qrCards.map((c) => c.id));
    s.mutateDraft((d) => {
      if (d.qrCards.length >= TV_LIMITS.maxQrCards) return;
      d.qrCards.push({
        id,
        enabled: true,
        label: tr(preset.title),
        sublabel: '',
        qrSource: preset.id === 'upload' ? 'upload' : 'generate',
        qrText: preset.id === 'site' ? s.settings.site.url.trim() : '',
        bgType: 'color',
        bgColor: preset.bg,
        scope: preset.id === 'wifi' || preset.id === 'upload' ? 'lan' : 'both',
      });
    });
    if (preset.id === 'wifi') setWifiCard(id);
  };

  return (
    <>
      {!full && (
        <div className="tv-qr-presets-grid">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="tv-qr-preset-btn" onClick={() => add(p)}>
              <p.icon size={16} />
              <div>
                <strong>{tr(p.title)}</strong>
                <span>{tr(p.desc)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="tv-list-bar">
        <span className="dim">{tr('tv.qrCounter', { count: draft.qrCards.length, max: TV_LIMITS.maxQrCards })}</span>
        {onTv > TV_LIMITS.maxQrCardsPerScreen && (
          <span className="hint is-warn">{tr('tv.qrTooManyOnTv', { name: s.labelOf(s.tvId), count: onTv, max: TV_LIMITS.maxQrCardsPerScreen })}</span>
        )}
      </div>
      {draft.qrCards.length === 0 ? (
        <div className="empty-state">
          <QrCode size={24} />
          <span>{tr('tv.qrEmpty')}</span>
        </div>
      ) : (
        draft.qrCards.map((card, idx) => <QrCardEditor key={card.id} s={s} card={card} idx={idx} startWifi={card.id === wifiCard} />)
      )}
    </>
  );
}
