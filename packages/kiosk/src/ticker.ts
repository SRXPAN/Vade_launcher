import type { TvTickerPayload } from './config';
import { esc } from './i18n';

let lastTickerSig = '';

/** Selects localized ticker text matching the active kiosk language (`pl` / `uk`→`ua` / `en`). */
export function pickTickerText(ticker: TvTickerPayload | undefined, lang: string): string {
  if (!ticker || !ticker.enabled || !ticker.text) return '';
  const norm = lang === 'uk' ? 'ua' : lang;
  const candidate =
    norm === 'pl'
      ? ticker.text.pl
      : norm === 'ua'
        ? ticker.text.ua
        : norm === 'en'
          ? ticker.text.en
          : undefined;
  const text = (candidate || ticker.text.pl || ticker.text.ua || ticker.text.en || '').trim();
  return text;
}

/** Updates the bottom running ticker bar via DOM + CSSOM `--ticker-duration` (zero inline `style=`). */
export function renderTicker(el: HTMLElement | null, ticker: TvTickerPayload | undefined, lang: string): void {
  const body = typeof document !== 'undefined' ? document.body : null;
  if (!el) return;

  const text = pickTickerText(ticker, lang);
  if (!text) {
    lastTickerSig = '';
    el.hidden = true;
    el.innerHTML = '';
    body?.classList?.remove('has-ticker');
    return;
  }

  const speed = Math.min(200, Math.max(20, Number(ticker?.speed) || 70));
  const sig = `${speed}:${text}`;
  el.hidden = false;
  body?.classList?.add('has-ticker');
  if (sig === lastTickerSig) return;
  lastTickerSig = sig;

  // Approximate visual width from character count so speed is consistent across text lengths
  const durationSec = Math.max(10, Math.min(90, Math.round((text.length * 14 + 900) / speed)));
  el.style?.setProperty('--ticker-duration', `${durationSec}s`);
  const chunk = `<span class="tv-ticker__item">${esc(text)}</span>`;
  const groupHtml = `${chunk}${chunk}${chunk}`;
  el.innerHTML = `<div class="tv-ticker__track"><div class="tv-ticker__group">${groupHtml}</div><div class="tv-ticker__group" aria-hidden="true">${groupHtml}</div></div>`;
}
