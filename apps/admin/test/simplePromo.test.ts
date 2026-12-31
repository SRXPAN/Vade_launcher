import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type SiteContent, type SiteContentPromoBar } from '@vade/protocol';
import { isoToWarsawInput } from '../src/renderer/siteContent/helpers';
import { addDays, addMonths, daysFromToday, firstDay, monthCells, parseLink, parseTime, pickDay, pickTime, presetWindow, promoState, windowKind, writePromo, writePromoText, type PromoWindow } from '../src/renderer/siteContent/simple/promoModel';

const at = (iso: string) => Date.parse(iso);
/** Thursday, 31 December 2026, 15:00 in the club */
const NOW = at('2026-12-31T14:00:00Z');
const club = (w: PromoWindow) => [isoToWarsawInput(w.startAt), isoToWarsawInput(w.endAt)];
const promo = (patch: Partial<SiteContentPromoBar> = {}): SiteContentPromoBar => ({ enabled: true, text: { pl: 'Promo' }, url: '', startAt: null, endAt: null, ...patch });

describe('simple promo editor: dates', () => {
  it('buttons make dates on the club clock', () => {
    expect(presetWindow('always', NOW)).toEqual({ startAt: null, endAt: null });
    expect(presetWindow('today', NOW)).toEqual({ startAt: null, endAt: '2026-12-31T22:59:59.000Z' });
    expect(club(presetWindow('week', NOW))).toEqual(['', '2027-01-07T23:59']);
    expect(club(presetWindow('weekend', NOW))).toEqual(['2027-01-01T18:00', '2027-01-03T23:59']);
  });

  it('the weekend is the coming one, or the one that is going on', () => {
    const weekend = ['2027-01-08T18:00', '2027-01-10T23:59'];
    for (const day of ['04', '08', '09', '10']) expect(club(presetWindow('weekend', at(`2027-01-${day}T11:00:00Z`)))).toEqual(weekend);
    expect(club(presetWindow('weekend', at('2027-01-10T23:00:00Z')))[0]).toBe('2027-01-15T18:00'); // Monday 00:00 in the club
  });

  it('"today" is the day of the club around midnight', () => {
    expect(club(presetWindow('today', at('2026-06-10T21:59:59Z')))[1]).toBe('2026-06-10T23:59');
    expect(club(presetWindow('today', at('2026-06-10T22:00:00Z')))[1]).toBe('2026-06-11T23:59');
    const last = at('2026-06-10T21:59:30Z'); // 23:59:30: still today, still shown
    expect(promoState(promo(presetWindow('today', last)), last)).toBe('live');
  });

  it('the clock change does not move the end of the day', () => {
    // 28 March 2027 is 23 hours long, 25 October 2026 is 25 hours long
    expect(presetWindow('today', at('2027-03-28T00:30:00Z')).endAt).toBe('2027-03-28T21:59:59.000Z');
    expect(presetWindow('today', at('2026-10-24T22:30:00Z')).endAt).toBe('2026-10-25T22:59:59.000Z');
    expect(club(presetWindow('week', at('2027-03-25T12:00:00Z')))[1]).toBe('2027-04-01T23:59');
    expect(club(presetWindow('weekend', at('2027-03-25T12:00:00Z')))).toEqual(['2027-03-26T18:00', '2027-03-28T23:59']);
    expect(daysFromToday('2027-03-29T10:00:00Z', at('2027-03-27T23:30:00Z'))).toBe(1);
  });

  it('knows which button the dates belong to', () => {
    for (const p of ['always', 'today', 'weekend', 'week'] as const) expect(windowKind(presetWindow(p, NOW), NOW)).toBe(p);
    expect(windowKind({ startAt: null, endAt: '2026-12-31T22:59:00.000Z' }, NOW)).toBe('today'); // set in the detailed view
    expect(windowKind({ startAt: '2026-12-01T10:00:00.000Z', endAt: null }, NOW)).toBe('dates');
    expect(windowKind(presetWindow('week', NOW), NOW + 86_400_000)).toBe('dates');
  });

  it('a click on a day keeps the time and never crosses the dates', () => {
    const w = { startAt: '2027-01-02T17:00:00.000Z', endAt: '2027-01-04T21:00:00.000Z' }; // 18:00, 22:00
    expect(club(pickDay(w, 'start', '2027-01-03', NOW))).toEqual(['2027-01-03T18:00', '2027-01-04T22:00']);
    expect(club(pickDay(w, 'start', '2027-01-09', NOW))).toEqual(['2027-01-09T18:00', '2027-01-09T23:59']);
    expect(club(pickDay(w, 'end', '2027-01-06', NOW))).toEqual(['2027-01-02T18:00', '2027-01-06T22:00']);
    expect(pickDay(w, 'end', '2027-01-01', NOW)).toBe(w);
    expect(pickDay(w, 'start', '2026-12-30', NOW)).toBe(w);
    const open = { startAt: null, endAt: null };
    expect(club(pickDay(open, 'start', '2027-01-01', NOW))).toEqual(['2027-01-01T00:00', '']);
    expect(club(pickDay(open, 'end', '2027-01-01', NOW))).toEqual(['', '2027-01-01T23:59']);
    expect(club(pickDay({ startAt: null, endAt: '2027-01-01T09:00:00.000Z' }, 'end', '2026-12-31', NOW))[1]).toBe('2026-12-31T23:59'); // 10:00 today is over
    const late = pickDay({ startAt: '2027-01-02T22:59:59.000Z', endAt: '2027-01-05T10:00:00.000Z' }, 'start', '2027-01-08', NOW);
    expect(club(late)).toEqual(['2027-01-08T00:00', '2027-01-08T23:59']);
    expect(firstDay(w, 'end', NOW)).toBe('2027-01-02');
    expect(firstDay({ startAt: '2026-01-01T00:00:00Z', endAt: null }, 'end', NOW)).toBe('2026-12-31');
  });

  it('reads the time people type and refuses one that cannot work', () => {
    expect(['18', '18:00', '18.30', '1830', '9 05', ' 7:15 '].map((s) => parseTime(s, 'start'))).toEqual(['18:00', '18:00', '18:30', '18:30', '09:05', '07:15']);
    expect(['', '25', '18:75', '183', 'abc', '24:00'].map((s) => parseTime(s, 'start'))).toEqual(Array(6).fill(null));
    expect(['24', '24:00'].map((s) => parseTime(s, 'end'))).toEqual(['23:59', '23:59']);
    const w = { startAt: '2026-12-31T17:00:00.000Z', endAt: '2026-12-31T21:00:00.000Z' };
    expect(pickTime(w, 'end', '17:00', NOW)).toEqual({ problem: 'order' });
    expect(pickTime(w, 'start', '22:00', NOW)).toEqual({ problem: 'order' });
    expect(pickTime({ ...w, startAt: null }, 'end', '10:00', NOW)).toEqual({ problem: 'past' });
    expect(pickTime(w, 'end', '23:59', NOW)).toEqual({ window: { ...w, endAt: '2026-12-31T22:59:59.000Z' } });
    expect(pickTime({ startAt: null, endAt: null }, 'end', '10:00', NOW)).toEqual({ window: { startAt: null, endAt: null } });
  });

  it('draws months from Monday', () => {
    expect(monthCells('2027-01').slice(0, 5)).toEqual([null, null, null, null, '2027-01-01']);
    expect(monthCells('2027-02')).toHaveLength(28);
    expect(monthCells('2026-10').filter(Boolean)).toHaveLength(31);
    expect([addMonths('2026-12', 1), addMonths('2027-01', -1), addDays('2026-12-31', 1)]).toEqual(['2027-01', '2026-12', '2027-01-01']);
  });
});

describe('simple promo editor: what guests get', () => {
  it('says the state like the website', () => {
    const [past, future] = ['2026-12-30T10:00:00Z', '2027-01-02T10:00:00Z'];
    expect(promoState(promo(), NOW)).toBe('live');
    expect(promoState(promo({ enabled: false }), NOW)).toBe('off');
    expect(promoState(promo({ text: { pl: '  ' } }), NOW)).toBe('noText');
    expect(promoState(promo({ startAt: future }), NOW)).toBe('later');
    expect(promoState(promo({ endAt: past }), NOW)).toBe('ended');
    expect(promoState(promo({ startAt: past, endAt: future }), NOW)).toBe('live');
    expect(promoState(promo({ startAt: future, endAt: past }), NOW)).toBe('mixed');
    expect(promoState(promo({ startAt: NOW, endAt: NOW + 1 }), NOW)).toBe('live');
    expect(promoState(promo({ startAt: 'rubbish', endAt: '' }), NOW)).toBe('live');
  });

  it('turns on with the first words and off without them, and keeps the rest', () => {
    const c: SiteContent = { ...defaultSiteContent(), promoBar: promo({ enabled: false, text: '', url: 'https://example.com/a', endAt: '2027-01-02T10:00:00.000Z' }) };
    writePromoText(c, { pl: 'Taniej\nwe wtorek', uk: '', en: '', ru: '' }, true);
    expect(c.promoBar).toEqual({ enabled: true, text: { pl: 'Taniej we wtorek', uk: '', en: '', ru: '' }, url: 'https://example.com/a', startAt: null, endAt: '2027-01-02T10:00:00.000Z' });
    expect(sanitizeSiteContent(c)?.promoBar).toEqual(c.promoBar);
    writePromoText(c, { pl: ' ' }, true);
    expect(c.promoBar?.enabled).toBe(false);
    writePromoText(c, 'Taniej', false);
    expect(c.promoBar).toMatchObject({ enabled: false, text: 'Taniej' });
  });

  it('what is saved comes back unchanged', () => {
    const c: SiteContent = { ...defaultSiteContent() };
    delete c.promoBar;
    writePromoText(c, { pl: 'Promo', uk: 'x' }, true);
    for (const p of ['always', 'today', 'weekend', 'week'] as const) {
      writePromo(c, presetWindow(p, NOW));
      expect(sanitizeSiteContent(c)?.promoBar).toEqual(c.promoBar);
    }
  });
});

describe('simple promo editor: link', () => {
  it('repairs the usual slips', () => {
    const ok = 'https://www.example.com/a';
    for (const s of [ok, 'www.example.com/a', 'http://www.example.com/a', ' https//www.example.com/a ', 'htps://www.example.com/a', 'ttps://www.example.com/a', 'https:/www.example.com/a', 'https://http://www.example.com/a', 'www.example,com/a']) expect(parseLink(s), s).toEqual({ kind: 'ok', url: ok });
    for (const url of ['https://example.com/@club?x=1,2#y', 'https://t.me/s', 'https://example.com']) expect(parseLink(url)).toEqual({ kind: 'ok', url });
  });

  it('explains what is not a page address', () => {
    expect(parseLink('  ')).toEqual({ kind: 'empty' });
    for (const s of ['tel:+48000000000', '+48 000 000 000', 'club@example.com', 'mailto:club@example.com']) expect(parseLink(s), s).toEqual({ kind: 'contact' });
    for (const s of ['https://', 'www.', 'www.example', 'promo', 'example.com/a b', 'javascript:alert(1)', 'https://user@example.com', `example.com/${'a'.repeat(600)}`]) expect(parseLink(s), s).toEqual({ kind: 'bad' });
  });
});
