import { resolveTickerLines } from '../../protocol/src/tv';
import { DEFAULT_SCREEN_ID, type TvTickerPayload } from './config';
import { esc } from './i18n';

/** Between two lines that run on the same TV */
const LINE_SEPARATOR = '   •   ';

let lastTickerSig = '';

/** The ticker text of this TV in the active kiosk language (`pl` / `uk`→`ua` / `en`): its lines one after another. */
export function pickTickerText(ticker: TvTickerPayload | undefined, lang: string, screenId: string = DEFAULT_SCREEN_ID): string {
  return resolveTickerLines(ticker, screenId, lang).join(LINE_SEPARATOR);
}

/** Updates the bottom running ticker bar via DOM + CSSOM `--ticker-duration` (zero inline `style=`). */
export function renderTicker(
  el: HTMLElement | null,
  ticker: TvTickerPayload | undefined,
  lang: string,
  screenId: string = DEFAULT_SCREEN_ID,
): void {
  const body = typeof document !== 'undefined' ? document.body : null;
  if (!el) return;

  const text = pickTickerText(ticker, lang, screenId);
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
  const durationSec = Math.max(10, Math.min(240, Math.round((text.length * 14 + 900) / speed)));
  el.style?.setProperty('--ticker-duration', `${durationSec}s`);
  const chunk = `<span class="tv-ticker__item">${esc(text)}</span>`;
  const groupHtml = `${chunk}${chunk}${chunk}`;
  el.innerHTML = `<div class="tv-ticker__track"><div class="tv-ticker__group">${groupHtml}</div><div class="tv-ticker__group" aria-hidden="true">${groupHtml}</div></div>`;
}
