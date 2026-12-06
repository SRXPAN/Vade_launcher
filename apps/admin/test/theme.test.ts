import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdminStore, sanitizeNavLabels, sanitizeUiPalette } from '../src/main/store';
import { computePaletteCssVars, resolvePaletteColors, THEME_PRESETS } from '../src/renderer/theme';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-theme-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Discord theme & custom color palette', () => {
  it('computes empty CSS vars when no palette or opposite-theme preset is used without manual hex', () => {
    expect(computePaletteCssVars(undefined, 'dark')).toEqual({});
    expect(computePaletteCssVars({ preset: 'light-cyan' }, 'dark')).toEqual({});
  });

  it('resolves preset colors and allows partial manual overrides including buttons and text', () => {
    const vars = computePaletteCssVars(
      {
        preset: 'discord-blurple',
        appBg: '#202225',
        accent: '#E11D48',
      },
      'dark',
    );

    expect(vars['--bg-sidebar']).toBe('#1e1f22');
    expect(vars['--bg-app']).toBe('#202225');
    expect(vars['--accent']).toBe('#e11d48');
    expect(vars['--accent-soft']).toBe('rgba(225, 29, 72, 0.16)');
    expect(vars['--map-bg']).toBe('#1e1f22');

    const resolved = resolvePaletteColors({ preset: 'onyx-cyan', textPrimary: '#FAFAFA' }, 'dark');
    expect(resolved.sidebarBg).toBe('#0d0e11');
    expect(resolved.textPrimary).toBe('#fafafa');
    expect(THEME_PRESETS.length).toBe(8);
  });

  it('sanitizes ui.palette strictly to 6-digit hex values and valid preset IDs', () => {
    expect(
      sanitizeUiPalette({
        preset: 'discord-cyan',
        accent: ' #5865F2 ',
        appBg: 'not-a-hex',
        sidebarBg: 'rgb(0,0,0)',
        textPrimary: '#F2F3F5',
      }),
    ).toEqual({
      preset: 'discord-cyan',
      accent: '#5865f2',
      textPrimary: '#f2f3f5',
    });

    expect(sanitizeUiPalette({ appBg: 'invalid', preset: 'bad preset!' })).toBeUndefined();
  });

  it('persists and clears ui.palette in settings.json across AdminStore restarts and saveSettings', () => {
    const store = new AdminStore(tmpDir);
    expect(store.settings.ui.palette).toBeUndefined();

    const updated = store.setPaletteOnly({
      preset: 'ash-emerald',
      accent: '#10B981',
      surfaceBg: '#222629',
    });
    expect(updated.ui.palette).toEqual({
      preset: 'ash-emerald',
      accent: '#10b981',
      surfaceBg: '#222629',
    });

    // Reload from disk to verify mergeDefaults does not strip ui.palette
    const reloaded = new AdminStore(tmpDir);
    expect(reloaded.settings.ui.palette).toEqual({
      preset: 'ash-emerald',
      accent: '#10b981',
      surfaceBg: '#222629',
    });

    // saveSettings preserves sanitized ui.palette
    const nextSettings = structuredClone(reloaded.settings);
    nextSettings.ui.palette = { preset: 'discord-blurple', accent: '#5865F2' };
    const saved = reloaded.saveSettings(nextSettings);
    expect(saved.ui.palette).toEqual({ preset: 'discord-blurple', accent: '#5865f2' });

    // Clearing palette removes ui.palette cleanly
    const cleared = reloaded.setPaletteOnly(null);
    expect(cleared.ui.palette).toBeUndefined();
    const afterClear = new AdminStore(tmpDir);
    expect(afterClear.settings.ui.palette).toBeUndefined();
  });

  it('sanitizes, persists, and clears custom sidebar navLabels in settings.json', () => {
    expect(
      sanitizeNavLabels({
        pcs: '  Ігрові місця  ',
        tv: '   ',
        unknownTab: 'Hack',
        rules: 'Авто',
      }),
    ).toEqual({
      pcs: 'Ігрові місця',
      rules: 'Авто',
    });
    expect(sanitizeNavLabels({ unknown: 'x', empty: '' })).toBeUndefined();

    const store = new AdminStore(tmpDir);
    const updated = store.setNavLabelsOnly({ pcs: 'Зал (ПК)', settings: 'Параметри' });
    expect(updated.ui.navLabels).toEqual({ pcs: 'Зал (ПК)', settings: 'Параметри' });

    const reloaded = new AdminStore(tmpDir);
    expect(reloaded.settings.ui.navLabels).toEqual({ pcs: 'Зал (ПК)', settings: 'Параметри' });

    const cleared = reloaded.setNavLabelsOnly(null);
    expect(cleared.ui.navLabels).toBeUndefined();
    expect(new AdminStore(tmpDir).settings.ui.navLabels).toBeUndefined();
  });
});
