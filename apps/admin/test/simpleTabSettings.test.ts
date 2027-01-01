import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultSettings, type AppLanguage, type AppSettings, type PcRecord, type PcRuntime } from '@vade/protocol';
import type { AppInfo, AppUpdatePhase, BackupStatus, RelayStatus, SiteStatus } from '../src/shared/api';

vi.hoisted(() => void ((globalThis as { window?: unknown }).window = { vade: {} }));

import { DICTIONARIES, I18nProvider } from '../src/renderer/i18n';
import { SettingsSimple } from '../src/renderer/simple/SettingsSimple';
import { CopyCard, HealthCard, LookCard, NewPcCard } from '../src/renderer/simple/settingsParts';
import { activePreset, appLine, bridgeLine, copyLine, hasOwnColors, paletteForMode, pcsLine, pinProblem, presetsFor, siteLine } from '../src/renderer/simple/settingsModel';
import { THEME_PRESETS } from '../src/renderer/theme';

const NOW = Date.parse('2026-12-05T10:00:00Z');
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const time = (iso: string) => `<${iso}>`;

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `192.0.2.${id}`, mac: `02:00:00:00:00:0${id}`, zone: 'Regular', ...over });
const rt = (pcId: number, over: Partial<PcRuntime> = {}): PcRuntime => ({ pcId, link: 'online', info: null, status: null, sleeping: false, lastSeen: null, lastError: null, wolSentAt: null, ...over });
const relay = (over: Partial<RelayStatus> = {}): RelayStatus => ({ enabled: true, connected: false, agents: 0, limited: false, usage: null, ...over });
const site = (over: Partial<SiteStatus> = {}): SiteStatus => ({ enabled: true, day: '2026-12-05', sentToday: 1, dailyLimit: 900, limitReached: false, lastAttempt: null, lastOkAt: null, history: [], ...over });
const attempt = (ok: boolean, status?: number) => ({ at: daysAgo(0), event: 'change' as const, ok, ...(status ? { status } : {}), ms: 5 });
const copies = (over: Partial<BackupStatus> = {}): BackupStatus => ({ autoEnabled: true, dir: 'D:\\copies', keepCount: 7, lastAutoBackupAt: daysAgo(1), lastError: null, ...over });
const settings = (fn?: (s: AppSettings) => void): AppSettings => {
  const s = defaultSettings('test-secret-key');
  s.site = { ...s.site, enabled: true, url: 'https://club.example/api', token: 'test-site-token' };
  s.relay = { enabled: true, url: 'https://bridge.example' };
  s.backup = { ...s.backup, autoEnabled: true, dir: 'D:\\copies' };
  fn?.(s);
  return s;
};
const say = (l: { look: string; say: { key: string }; notes: Array<{ key: string }>; act?: string }) => [l.look, l.say.key, ...l.notes.map((n) => n.key), ...(l.act ? [l.act] : [])].map((k) => k.replace('ez.settings.', ''));

describe('simple settings: is everything connected', () => {
  it('counts gaming PCs, and those that come over the bridge', () => {
    const pcs = [pc(1), pc(2), pc(3), pc(9, { role: 'display' })];
    const l = pcsLine(pcs, { 1: rt(1), 2: rt(2, { via: 'relay' }), 3: rt(3, { link: 'offline' }), 9: rt(9, { via: 'relay' }) }, 'PCs');
    expect(say(l)).toEqual(['ok', 'pcsOnline', 'pcsBridge', 'pcsRest']);
    expect(l.say.params).toEqual({ n: 2, total: 3 });
    expect(l.notes[0].params).toEqual({ n: 1 });
    expect(say(pcsLine(pcs.slice(0, 1), { 1: rt(1) }, 'PCs'))).toEqual(['ok', 'pcsOnline']);
    expect(say(pcsLine(pcs, { 9: rt(9) }, 'PCs'))).toEqual(['idle', 'pcsZero', 'pcsZeroDo']);
    expect(say(pcsLine([pcs[3]], {}, 'PCs'))).toEqual(['idle', 'pcsNone']);
  });

  it('knows a resting bridge from a broken one', () => {
    expect([null, relay({ enabled: false }), relay(), relay({ connected: true }), relay({ limited: true })].map((s) => say(bridgeLine(s)).slice(0, 2))).toEqual([
      ['wait', 'wait'],
      ['idle', 'bridgeOff'],
      ['idle', 'bridgeRest'],
      ['ok', 'bridgeOn'],
      ['warn', 'bridgeLimit'],
    ]);
  });

  it('explains the website, with a button only when it helps', () => {
    const at = { url: 'https://club.example/api' };
    const line = (s: SiteStatus | null, w = at) => say(siteLine(s, w, time));
    expect(line(null)).toEqual(['wait', 'wait']);
    expect(line(site({ enabled: false }))).toEqual(['idle', 'siteOff']);
    expect(line(site(), { url: ' ' })).toEqual(['warn', 'siteUnset', 'tellOwner']);
    expect(line(site({ lastAttempt: attempt(false) }), { url: 'http://club.example/api' })).toEqual(['warn', 'siteUnset', 'tellOwner']);
    expect(line(site({ lastAttempt: attempt(false) }), { url: 'club' })).toEqual(['warn', 'siteUnset', 'tellOwner']);
    expect(line(site({ limitReached: true }))).toEqual(['warn', 'siteLimit', 'siteLimitDo']);
    expect(line(site())).toEqual(['idle', 'siteSoon']);
    expect(line(site({ lastAttempt: attempt(true, 200) }))).toEqual(['ok', 'siteOk', 'siteLast']);
    expect(line(site({ lastAttempt: attempt(false, 401) }))).toEqual(['warn', 'siteBad', 'siteKey', 'site']);
    expect(line(site({ lastAttempt: attempt(false, 500) }))).toEqual(['warn', 'siteBad', 'siteBroken', 'site']);
    expect(line(site({ lastAttempt: attempt(false) }))).toEqual(['warn', 'siteBad', 'siteNoNet', 'site']);
  });

  it('offers to install only what is downloaded', () => {
    const phases: AppUpdatePhase[] = ['idle', 'checking', 'available', 'downloading', 'downloaded', 'not-available', 'error'];
    expect(phases.map((phase) => appLine({ phase, currentVersion: '1.0.0', availableVersion: '1.1.0' }, '1.0.0').act)).toEqual(['check', undefined, undefined, undefined, 'install', 'check', 'check']);
    expect(appLine(null, '1.0.0').look).toBe('wait');
    expect(appLine({ phase: 'downloading', currentVersion: '1', availableVersion: '2', percent: 0 }, undefined).notes[0]).toEqual({ key: 'ez.settings.appPercent', params: { n: 0 } });
  });
});

describe('simple settings: safety copy', () => {
  const line = (s: BackupStatus | null, b: Partial<AppSettings['backup']> = {}) => say(copyLine(s, { ...settings().backup, ...b }, NOW, time, 'Full'));
  it('says when a person has to act', () => {
    expect(line(copies())).toEqual(['ok', 'copyLast', 'copyDaily']);
    expect(line(copies({ lastAutoBackupAt: daysAgo(3) }))).toEqual(['warn', 'copyLast', 'copyOld']);
    expect(line(copies({ lastAutoBackupAt: null }))).toEqual(['idle', 'copyNone', 'copySoon']);
    expect(line(copies({ lastError: 'ENOENT' }))).toEqual(['warn', 'copyLast', 'copyFailed']);
    expect(line(copies(), { autoEnabled: false })).toEqual(['warn', 'copyLast', 'copyOff']);
    expect(line(null, { dir: ' ' })).toEqual(['warn', 'copyNone', 'copyOff']);
    expect(line(null, { lastAutoBackupAt: daysAgo(1) })).toEqual(['ok', 'copyLast', 'copyDaily']);
  });
});

describe('simple settings: colours', () => {
  it('finds the ready theme in use', () => {
    for (const p of THEME_PRESETS) expect(activePreset({ preset: p.id }, p.baseTheme)).toBe(p.id);
    expect(activePreset(undefined, 'dark')).toBe('discord-cyan');
    expect(activePreset(undefined, 'light')).toBe('light-cyan');
    expect(activePreset({ preset: 'light-cyan' }, 'dark')).toBeNull();
    expect(activePreset({ preset: 'onyx-cyan', accent: '#123456' }, 'dark')).toBeNull();
    expect(hasOwnColors({ preset: 'onyx-cyan', accent: '#123456' }, 'dark')).toBe(true);
    expect(hasOwnColors({ preset: 'onyx-cyan' }, 'dark')).toBe(false);
    expect(hasOwnColors(undefined, 'dark')).toBe(false);
    expect([...presetsFor('dark'), ...presetsFor('light')]).toHaveLength(THEME_PRESETS.length);
  });

  it('drops colours that would be unreadable in the other mode', () => {
    expect(paletteForMode(undefined, 'light')).toBeUndefined();
    expect(paletteForMode({ preset: 'onyx-cyan' }, 'dark')).toBeUndefined();
    expect(paletteForMode({ preset: 'onyx-cyan' }, 'light')).toBeNull();
    expect(paletteForMode({ preset: 'onyx-cyan', accent: '#123456' }, 'light')).toEqual({ preset: 'light-cyan', accent: '#123456' });
    expect(paletteForMode({ accent: '#123456' }, 'light')).toBeUndefined();
    expect(paletteForMode({ appBg: '#101010' }, 'light')).toBeNull();
  });
});

describe('simple settings: PIN', () => {
  const typed = (cur: string, next = '', again = next) => ({ cur, next, again });
  it('catches slips before anything is sent', () => {
    expect(pinProblem('set', false, typed('', '2580'))).toBeNull();
    expect(pinProblem('set', false, typed('', '25 '))).toBe('settings.pinMinLen');
    expect(pinProblem('set', false, typed('', '2580', '2508'))).toBe('settings.pinMismatch');
    expect(pinProblem('set', false, typed('', '1'.repeat(33)))).toBe('ez.settings.pinLong');
    expect(pinProblem('set', true, typed(' ', '2580'))).toBe('ez.settings.pinNeedCur');
    expect(pinProblem('off', true, typed('2580'))).toBeNull();
    expect(pinProblem('off', true, typed(''))).toBe('ez.settings.pinNeedCur');
  });
});

describe('simple settings: the screen', () => {
  const info: AppInfo = { version: '1.0.0', dataDir: 'C:\\data', localIps: ['192.0.2.50'], agentPackageAvailable: true };
  const nothing = () => undefined;
  const html = (lang: AppLanguage, ...nodes: Parameters<typeof I18nProvider>[0]['children'][]) => renderToStaticMarkup(createElement(I18nProvider, { lang, children: nodes }));
  const screen = (lang: AppLanguage, s: AppSettings, pcs: PcRecord[], runtimes: Record<number, PcRuntime>, i: AppInfo | null = info) =>
    html(lang, createElement(SettingsSimple, { key: 1, settings: s, onSaved: nothing, info: i, pcs, runtimes }));
  let shown: string[] = [];

  beforeAll(() => {
    const day = { 1: rt(1), 2: rt(2, { via: 'relay' }) };
    const s = settings();
    const cards = (lang: AppLanguage, bad: boolean) =>
      html(
        lang,
        createElement(HealthCard, {
          key: 1,
          busy: null,
          onSite: nothing,
          onCheck: nothing,
          onInstall: nothing,
          lines: {
            pcs: pcsLine([pc(1), pc(2), pc(3)], bad ? {} : day, 'PCs'),
            bridge: bridgeLine(relay({ limited: bad })),
            site: siteLine(site({ lastAttempt: attempt(!bad, bad ? undefined : 200) }), s.site, () => '12:00'),
            app: appLine({ phase: bad ? 'error' : 'downloaded', currentVersion: '1.0.0', availableVersion: '1.1.0' }, '1.0.0'),
          },
        }),
        createElement(LookCard, { key: 2, settings: settings((x) => bad && (x.ui.palette = { accent: '#123456' })), language: bad ? 'pl' : 'uk', resolved: 'dark', onLanguage: nothing, onMode: nothing, onPreset: nothing }),
        createElement(NewPcCard, { key: 3, available: !bad, busy: false, tab: 'PCs', onSave: nothing }),
        createElement(CopyCard, { key: 4, line: copyLine(bad ? copies({ lastError: 'ENOENT' }) : copies(), s.backup, NOW, () => '12:00', 'Full'), busy: false, asksWhere: bad, onCopy: nothing }),
      );
    shown = (['uk', 'pl', 'en'] as const).flatMap((lang) => [
      screen(lang, defaultSettings('test-secret-key'), [], {}, null),
      screen(lang, settings((x) => (x.security.pinHash = 'aa:bb')), [pc(1), pc(2)], day),
      cards(lang, false),
      cards(lang, true),
    ]);
  });

  it('fills every text and leaves no secret, address or folder on the screen', () => {
    for (const h of shown) {
      expect(h).not.toMatch(/\{\w+\}|savebar|ez\.settings\./);
      expect(h).not.toMatch(/test-secret-key|test-site-token|aa:bb|example|192\.0\.2|D:\\|C:\\|ENOENT/);
    }
  });

  it('shows the button that helps, and only then', () => {
    const [, , fine, bad] = shown;
    const uk = DICTIONARIES.uk;
    expect(fine).toContain(uk['ez.settings.appInstall']);
    expect(fine).not.toContain(uk['ez.settings.siteCheck']);
    expect(bad).toContain(uk['ez.settings.siteCheck']);
    expect(bad).toContain(uk['ez.settings.noFile']);
    expect(bad).toMatch(/disabled=""[^>]*>(?:(?!<\/button>).)*Зберегти файл/);
  });

  it('offers to change or turn off a PIN only when there is one', () => {
    const uk = DICTIONARIES.uk;
    expect(shown[0]).toContain(uk['ez.settings.pinSet']);
    expect(shown[0]).not.toContain(uk['settings.pinDisable']);
    expect(shown[1]).toContain(uk['ez.settings.pinChange']);
    expect(shown[1]).toContain(uk['settings.pinDisable']);
    expect(shown[1]).not.toContain('type="password"');
  });
});
