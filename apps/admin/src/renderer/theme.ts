import type { UiPalette } from '@vade/protocol';

export type PaletteColorField =
  | 'sidebarBg'
  | 'appBg'
  | 'surfaceBg'
  | 'elevatedBg'
  | 'borderColor'
  | 'accent'
  | 'textPrimary'
  | 'textSecondary';

export type PaletteColors = Record<PaletteColorField, string>;

export interface ThemePreset {
  id: string;
  labelKey: string;
  baseTheme: 'dark' | 'light';
  colors: PaletteColors;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'discord-cyan',
    labelKey: 'appearance.preset.discordCyan',
    baseTheme: 'dark',
    colors: {
      sidebarBg: '#1e1f22',
      appBg: '#313338',
      surfaceBg: '#2b2d31',
      elevatedBg: '#383a40',
      borderColor: '#3f4147',
      accent: '#0891b2',
      textPrimary: '#f2f3f5',
      textSecondary: '#b5bac1',
    },
  },
  {
    id: 'discord-blurple',
    labelKey: 'appearance.preset.discordBlurple',
    baseTheme: 'dark',
    colors: {
      sidebarBg: '#1e1f22',
      appBg: '#313338',
      surfaceBg: '#2b2d31',
      elevatedBg: '#383a40',
      borderColor: '#3f4147',
      accent: '#5865f2',
      textPrimary: '#f2f3f5',
      textSecondary: '#b5bac1',
    },
  },
  {
    id: 'onyx-cyan',
    labelKey: 'appearance.preset.onyxCyan',
    baseTheme: 'dark',
    colors: {
      sidebarBg: '#0d0e11',
      appBg: '#14161b',
      surfaceBg: '#191c22',
      elevatedBg: '#22262e',
      borderColor: '#2a2f3a',
      accent: '#06b6d4',
      textPrimary: '#f2f3f5',
      textSecondary: '#9fa6b2',
    },
  },
  {
    id: 'ash-emerald',
    labelKey: 'appearance.preset.ashEmerald',
    baseTheme: 'dark',
    colors: {
      sidebarBg: '#1a1d1f',
      appBg: '#262a2d',
      surfaceBg: '#202427',
      elevatedBg: '#2d3236',
      borderColor: '#383e43',
      accent: '#10b981',
      textPrimary: '#f2f3f5',
      textSecondary: '#aeb6bd',
    },
  },
  {
    id: 'graphite-amber',
    labelKey: 'appearance.preset.graphiteAmber',
    baseTheme: 'dark',
    colors: {
      sidebarBg: '#1c1b1a',
      appBg: '#2c2a28',
      surfaceBg: '#242220',
      elevatedBg: '#33302d',
      borderColor: '#423e3a',
      accent: '#d97706',
      textPrimary: '#f5f3ef',
      textSecondary: '#b8b1a6',
    },
  },
  {
    id: 'midnight-rose',
    labelKey: 'appearance.preset.midnightRose',
    baseTheme: 'dark',
    colors: {
      sidebarBg: '#16141a',
      appBg: '#221f29',
      surfaceBg: '#1c1922',
      elevatedBg: '#2a2633',
      borderColor: '#393446',
      accent: '#e11d48',
      textPrimary: '#f4f2f7',
      textSecondary: '#b5aec2',
    },
  },
  {
    id: 'light-cyan',
    labelKey: 'appearance.preset.lightCyan',
    baseTheme: 'light',
    colors: {
      sidebarBg: '#e3e5e8',
      appBg: '#ffffff',
      surfaceBg: '#f2f3f5',
      elevatedBg: '#ebedef',
      borderColor: '#d9dce0',
      accent: '#0891b2',
      textPrimary: '#060607',
      textSecondary: '#4e5058',
    },
  },
  {
    id: 'light-blurple',
    labelKey: 'appearance.preset.lightBlurple',
    baseTheme: 'light',
    colors: {
      sidebarBg: '#e3e5e8',
      appBg: '#ffffff',
      surfaceBg: '#f2f3f5',
      elevatedBg: '#ebedef',
      borderColor: '#d9dce0',
      accent: '#5865f2',
      textPrimary: '#060607',
      textSecondary: '#4e5058',
    },
  },
];

export const ACCENT_SWATCHES = ['#0891b2', '#5865f2', '#10b981', '#0284c7', '#7c3aed', '#e11d48', '#d97706', '#64748b'] as const;

export const DEFAULT_NAV_ITEMS: Array<{ id: string; labelKey: string }> = [
  { id: 'pcs', labelKey: 'nav.pcs' },
  { id: 'games', labelKey: 'nav.games' },
  { id: 'schedule', labelKey: 'nav.schedule' },
  { id: 'history', labelKey: 'nav.history' },
  { id: 'tv', labelKey: 'nav.tv' },
  { id: 'site', labelKey: 'nav.site' },
  { id: 'site-content', labelKey: 'nav.siteContent' },
  { id: 'media', labelKey: 'nav.media' },
  { id: 'tournaments', labelKey: 'nav.tournaments' },
  { id: 'rules', labelKey: 'nav.rules' },
  { id: 'settings', labelKey: 'nav.settings' },
];

export const PALETTE_COLOR_FIELDS: PaletteColorField[] = [
  'sidebarBg',
  'appBg',
  'surfaceBg',
  'elevatedBg',
  'borderColor',
  'accent',
  'textPrimary',
  'textSecondary',
];

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHex(value: unknown): value is string {
  return typeof value === 'string' && HEX6_RE.test(value.trim());
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const w = Math.max(0, Math.min(1, weightB));
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  return toHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function findPreset(id?: string): ThemePreset | undefined {
  if (!id) return undefined;
  return THEME_PRESETS.find((p) => p.id === id);
}

export function defaultPresetForTheme(resolvedTheme: 'dark' | 'light'): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === (resolvedTheme === 'light' ? 'light-cyan' : 'discord-cyan'))!;
}

export function resolvePaletteColors(palette: UiPalette | undefined, resolvedTheme: 'dark' | 'light'): PaletteColors {
  const preset = findPreset(palette?.preset);
  const base = preset && preset.baseTheme === resolvedTheme ? preset.colors : defaultPresetForTheme(resolvedTheme).colors;
  const resolved: PaletteColors = { ...base };
  if (palette) {
    for (const key of PALETTE_COLOR_FIELDS) {
      const val = palette[key];
      if (isValidHex(val)) resolved[key] = val.trim().toLowerCase();
    }
  }
  return resolved;
}

const MANAGED_CSS_VARS = [
  '--bg-sidebar',
  '--bg-sidebar-footer',
  '--bg-app',
  '--bg-surface',
  '--bg-card',
  '--bg-elevated',
  '--bg-hover',
  '--border',
  '--border-strong',
  '--accent',
  '--accent-2',
  '--accent-text',
  '--accent-soft',
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  '--map-bg',
  '--map-floor',
  '--map-border',
  '--map-floor-border',
  '--map-overlay-bg',
  '--map-pc-screen',
  '--map-pc-num',
  '--map-pc-sel-fill',
  '--map-pc-sel-stroke',
] as const;

export function computePaletteCssVars(palette: UiPalette | undefined, resolvedTheme: 'dark' | 'light'): Record<string, string> {
  if (!palette) return {};
  const hasAnyHex = PALETTE_COLOR_FIELDS.some((k) => isValidHex(palette[k]));
  const matchedPreset = findPreset(palette.preset);
  if (!hasAnyHex && (!matchedPreset || matchedPreset.baseTheme !== resolvedTheme)) {
    return {};
  }

  const c = resolvePaletteColors(palette, resolvedTheme);
  const dark = resolvedTheme === 'dark';
  const accent2 = mixHex(c.accent, dark ? '#ffffff' : '#000000', 0.16);
  const accentText = mixHex(c.accent, dark ? '#ffffff' : '#000000', dark ? 0.35 : 0.18);
  const accentSoft = hexToRgba(c.accent, dark ? 0.16 : 0.14);

  return {
    '--bg-sidebar': c.sidebarBg,
    '--bg-sidebar-footer': mixHex(c.sidebarBg, c.surfaceBg, 0.35),
    '--bg-app': c.appBg,
    '--bg-surface': c.surfaceBg,
    '--bg-card': c.surfaceBg,
    '--bg-elevated': c.elevatedBg,
    '--bg-hover': mixHex(c.elevatedBg, c.borderColor, 0.45),
    '--border': c.borderColor,
    '--border-strong': mixHex(c.borderColor, c.textPrimary, dark ? 0.14 : 0.18),
    '--accent': c.accent,
    '--accent-2': accent2,
    '--accent-text': accentText,
    '--accent-soft': accentSoft,
    '--text-primary': c.textPrimary,
    '--text-secondary': c.textSecondary,
    '--text-muted': mixHex(c.textSecondary, c.appBg, 0.36),
    '--map-bg': c.sidebarBg,
    '--map-floor': c.surfaceBg,
    '--map-border': c.borderColor,
    '--map-floor-border': c.borderColor,
    '--map-overlay-bg': c.surfaceBg,
    '--map-pc-screen': c.surfaceBg,
    '--map-pc-num': c.textPrimary,
    '--map-pc-sel-fill': hexToRgba(c.accent, 0.16),
    '--map-pc-sel-stroke': dark ? accentText : c.accent,
  };
}

export function applyPaletteToDocument(palette: UiPalette | undefined, resolvedTheme: 'dark' | 'light'): void {
  if (typeof document === 'undefined') return;
  const rootStyle = document.documentElement.style;
  const vars = computePaletteCssVars(palette, resolvedTheme);
  for (const key of MANAGED_CSS_VARS) {
    const val = vars[key];
    if (val) rootStyle.setProperty(key, val);
    else rootStyle.removeProperty(key);
  }
}
