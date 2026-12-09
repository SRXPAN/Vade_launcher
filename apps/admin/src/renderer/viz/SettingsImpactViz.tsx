/**
 * Visual v2, Settings: "your unsaved change -> which PCs it touches on the hall map".
 * A panel next to (or above) the settings form lists every unsaved change that affects PCs; the selected one is
 * shown on the club's real floor plan with a before -> after sentence, when it takes effect, the risk and a
 * per-change revert. The same preview is used in the "regenerate club key" confirmation.
 * All numbers come from settingsPlan.ts (saved settings vs draft + the agents' last known status).
 */
import { ArrowRight, ChevronDown, ChevronUp, CircleCheck, MapPinned, RotateCcw, Save, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PcRecord } from '@vade/protocol';
import { useI18n, type I18nKey } from '../i18n';
import { Modal } from '../ui';
import { HallLegend, HallMini, type HallPcLook, type HallTone } from './HallMini';
import {
  affectedPcCount,
  type ImpactKind,
  type ImpactPair,
  type ImpactPc,
  type ImpactValue,
  type PairLabel,
  type PcLevel,
  type SettingImpact,
  type Unit,
} from './settingsPlan';
import './settings.css';

type T = (k: I18nKey, p?: Record<string, string | number>) => string;

/** Same breakpoint as settings.css: from here the panel is a side column next to the form. */
const WIDE_QUERY = '(min-width: 1500px)';

const UNIT_KEY: Record<Unit, I18nKey> = {
  gb: 'settingsViz.unit.gb',
  hz: 'settingsViz.unit.hz',
  c: 'settingsViz.unit.c',
  pct: 'settingsViz.unit.pct',
  sec: 'settingsViz.unit.sec',
};

const KIND_TITLE: Record<ImpactKind, I18nKey> = {
  clubKey: 'settingsViz.kind.clubKey',
  agentPort: 'settingsViz.kind.agentPort',
  subnet: 'settingsViz.kind.subnet',
  broadcast: 'settingsViz.kind.broadcast',
  wolPort: 'settingsViz.kind.wolPort',
  discovery: 'settingsViz.kind.discovery',
  discoveryPort: 'settingsViz.kind.discoveryPort',
  disk: 'settingsViz.kind.disk',
  minRam: 'settingsViz.kind.minRam',
  minHz: 'settingsViz.kind.minHz',
  maxGpuTemp: 'settingsViz.kind.maxGpuTemp',
  maxSsdWear: 'settingsViz.kind.maxSsdWear',
  zone: 'settingsViz.kind.zone',
  healthEnabled: 'settingsViz.kind.healthEnabled',
  collectTemps: 'settingsViz.kind.collectTemps',
  collectSmart: 'settingsViz.kind.collectSmart',
  pollInterval: 'settingsViz.kind.pollInterval',
  autostart: 'settingsViz.kind.autostart',
  closeToTray: 'settingsViz.kind.closeToTray',
};

const PAIR_LABEL: Record<PairLabel, I18nKey> = {
  warn: 'settingsViz.pair.warn',
  crit: 'settingsViz.pair.crit',
  minRam: 'settingsViz.pair.minRam',
  minHz: 'settingsViz.pair.minHz',
  maxGpuTemp: 'settingsViz.pair.maxGpuTemp',
  maxSsdWear: 'settingsViz.pair.maxSsdWear',
};

const LEVEL_TONE: Record<PcLevel, HallTone> = { crit: 'err', warn: 'warn', ok: 'ok', lost: 'err', info: 'accent' };
const LEVEL_LEGEND: Record<PcLevel, I18nKey> = {
  crit: 'settingsViz.legend.crit',
  warn: 'settingsViz.legend.warn',
  ok: 'settingsViz.legend.ok',
  lost: 'settingsViz.legend.lost',
  info: 'settingsViz.legend.info',
};
const LEVEL_ORDER: PcLevel[] = ['lost', 'crit', 'warn', 'info', 'ok'];

const ALERT_HEAD: Record<string, I18nKey> = {
  more: 'settingsViz.head.alertsMore',
  less: 'settingsViz.head.alertsLess',
  mixed: 'settingsViz.head.alertsMixed',
  none: 'settingsViz.head.alertsNone',
};

const ALERT_KINDS: ReadonlySet<ImpactKind> = new Set<ImpactKind>(['disk', 'minRam', 'minHz', 'maxGpuTemp', 'maxSsdWear', 'zone']);

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatch(e.matches);
    setMatch(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return match;
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const fmtUnit = (t: T, n: number, unit?: Unit) => (unit ? t(UNIT_KEY[unit], { n: fmtNum(n) }) : fmtNum(n));

function fmtValue(t: T, v: ImpactValue): string {
  switch (v.t) {
    case 'text':
      return v.s || '—';
    case 'num':
      return fmtUnit(t, v.n, v.unit);
    case 'bool':
      return t(v.on ? 'settingsViz.val.on' : 'settingsViz.val.off');
    case 'newKey':
      return t('settingsViz.val.newKey');
  }
}

function kindTitle(t: T, imp: SettingImpact): string {
  return t(KIND_TITLE[imp.kind], { zone: imp.zone ?? '' });
}

function headline(t: T, imp: SettingImpact): string {
  if (imp.variant === 'invalid') return t('settingsViz.head.invalid');
  const on = imp.variant === 'on';
  switch (imp.kind) {
    case 'clubKey':
      return t('settingsViz.head.clubKey');
    case 'agentPort':
      return t('settingsViz.head.agentPort');
    case 'subnet':
      return t(imp.variant === 'out' ? 'settingsViz.head.subnetOut' : 'settingsViz.head.subnetIn');
    case 'broadcast':
      return t(imp.variant === 'out' ? 'settingsViz.head.broadcastOut' : 'settingsViz.head.broadcastIn');
    case 'wolPort':
      return t('settingsViz.head.wolPort');
    case 'discovery':
      return t(on ? 'settingsViz.head.discoveryOn' : 'settingsViz.head.discoveryOff');
    case 'discoveryPort':
      return t(imp.variant === 'std' ? 'settingsViz.head.discoveryPortStd' : 'settingsViz.head.discoveryPortOdd');
    case 'healthEnabled':
      return t(on ? 'settingsViz.head.healthOn' : 'settingsViz.head.healthOff');
    case 'collectTemps':
      return t(on ? 'settingsViz.head.tempsOn' : 'settingsViz.head.tempsOff');
    case 'collectSmart':
      return t(on ? 'settingsViz.head.smartOn' : 'settingsViz.head.smartOff');
    case 'pollInterval':
      return t(imp.variant === 'faster' ? 'settingsViz.head.pollFaster' : 'settingsViz.head.pollSlower');
    case 'autostart':
      return t(on ? 'settingsViz.head.autostartOn' : 'settingsViz.head.autostartOff');
    case 'closeToTray':
      return t(on ? 'settingsViz.head.trayOn' : 'settingsViz.head.trayOff');
    default:
      return t(ALERT_HEAD[imp.variant] ?? 'settingsViz.head.alertsNone');
  }
}

/** "Before -> after" in plain words, with numbers. */
function baLines(t: T, imp: SettingImpact, regen: boolean): string[] {
  const f = imp.facts;
  const to = imp.pairs[0] ? fmtValue(t, imp.pairs[0].to) : '';
  const from = imp.pairs[0] ? fmtValue(t, imp.pairs[0].from) : '';
  const n = imp.affected.length;
  const lines: string[] = [];
  if (imp.variant === 'invalid') {
    if (imp.kind === 'clubKey') lines.push(t('settingsViz.ba.keyInvalid'));
    else if (imp.kind === 'subnet') lines.push(t('settingsViz.ba.subnetInvalid', { to }));
    else lines.push(t('settingsViz.ba.broadcastInvalid', { to }));
    return lines;
  }
  const off = imp.variant === 'off';
  switch (imp.kind) {
    case 'clubKey':
      lines.push(t('settingsViz.ba.connected', { online: f.online ?? 0, total: imp.total }));
      lines.push(t(regen ? 'settingsViz.ba.regenAfter' : 'settingsViz.ba.keyAfter'));
      break;
    case 'agentPort':
      lines.push(t('settingsViz.ba.connected', { online: f.online ?? 0, total: imp.total }));
      lines.push(t('settingsViz.ba.portAfter', { from, to }));
      break;
    case 'subnet':
      lines.push(t('settingsViz.ba.subnet', { from, to, before: f.before ?? 0, after: f.after ?? 0 }));
      break;
    case 'broadcast':
      lines.push(t('settingsViz.ba.broadcast', { from, to, before: f.before ?? 0, after: f.after ?? 0 }));
      break;
    case 'wolPort':
      lines.push(t('settingsViz.ba.wolPort', { from, to, n }));
      break;
    case 'discovery':
      lines.push(t(off ? 'settingsViz.ba.discoveryOff' : 'settingsViz.ba.discoveryOn', { n }));
      break;
    case 'discoveryPort':
      lines.push(t('settingsViz.ba.discoveryPort', { def: f.def ?? 0, from, to }));
      break;
    case 'disk':
      lines.push(
        t('settingsViz.ba.disk', {
          warnBefore: f.warnBefore ?? 0,
          critBefore: f.critBefore ?? 0,
          warnAfter: f.warnAfter ?? 0,
          critAfter: f.critAfter ?? 0,
        }),
      );
      break;
    case 'zone':
      lines.push(t('settingsViz.ba.zoneAlerts', { zone: imp.zone ?? '', before: f.before ?? 0, after: f.after ?? 0 }));
      break;
    case 'minRam':
    case 'minHz':
    case 'maxGpuTemp':
    case 'maxSsdWear':
      lines.push(t('settingsViz.ba.alerts', { what: kindTitle(t, imp), before: f.before ?? 0, after: f.after ?? 0 }));
      break;
    case 'healthEnabled':
    case 'collectTemps':
    case 'collectSmart':
      if (!off) lines.push(t('settingsViz.ba.collectOn', { online: f.online ?? 0, total: imp.total }));
      else {
        const p = { n: f.before ?? 0, issues: f.issues ?? 0 };
        lines.push(
          imp.kind === 'healthEnabled'
            ? t('settingsViz.ba.healthOff', p)
            : imp.kind === 'collectTemps'
              ? t('settingsViz.ba.tempsOff', p)
              : t('settingsViz.ba.smartOff', p),
        );
      }
      break;
    case 'pollInterval':
      lines.push(t('settingsViz.ba.poll', { from, to, n }));
      break;
    case 'autostart':
      lines.push(t(off ? 'settingsViz.ba.autostartOff' : 'settingsViz.ba.autostartOn', { n: f.before ?? 0 }));
      break;
    case 'closeToTray':
      lines.push(t(off ? 'settingsViz.ba.trayOff' : 'settingsViz.ba.trayOn', { n: f.before ?? 0 }));
      break;
  }
  if (f.min != null && f.max != null && imp.unit) {
    lines.push(
      f.min === f.max
        ? t('settingsViz.ba.rangeOne', { v: fmtUnit(t, f.min, imp.unit) })
        : t('settingsViz.ba.range', { min: fmtUnit(t, f.min, imp.unit), max: fmtUnit(t, f.max, imp.unit) }),
    );
  }
  if (f.stale) lines.push(t('settingsViz.ba.stale', { n: f.stale }));
  return lines;
}

function whenText(t: T, imp: SettingImpact, regen: boolean): string {
  if (imp.variant === 'invalid') return t('settingsViz.when.invalid');
  if (regen) return t('settingsViz.when.regen');
  switch (imp.kind) {
    case 'clubKey':
    case 'agentPort':
      return t('settingsViz.when.reconnect');
    case 'subnet':
      return t('settingsViz.when.scan');
    case 'broadcast':
    case 'wolPort':
      return imp.facts.time ? t('settingsViz.when.wakeAt', { time: imp.facts.time }) : t('settingsViz.when.wake');
    case 'discovery':
    case 'discoveryPort':
      return t('settingsViz.when.now');
    case 'healthEnabled':
    case 'collectTemps':
    case 'collectSmart':
    case 'pollInterval':
      return t('settingsViz.when.push');
    case 'autostart':
      return t('settingsViz.when.autostart');
    case 'closeToTray':
      return t('settingsViz.when.tray');
    default:
      return t('settingsViz.when.alerts');
  }
}

function adviceLines(t: T, imp: SettingImpact): string[] {
  const f = imp.facts;
  const v = imp.variant;
  const out: string[] = [];
  if (v === 'invalid') {
    out.push(
      imp.kind === 'clubKey'
        ? t('settingsViz.adv.keyInvalid')
        : imp.kind === 'subnet'
          ? t('settingsViz.adv.subnetInvalid')
          : t('settingsViz.adv.broadcastInvalid'),
    );
    return out;
  }
  switch (imp.kind) {
    case 'clubKey':
      out.push(t('settingsViz.adv.clubKey'));
      break;
    case 'agentPort':
      out.push(t('settingsViz.adv.agentPort', { from: f.from ?? '' }));
      break;
    case 'subnet':
      out.push(t(v === 'out' ? 'settingsViz.adv.subnetOut' : 'settingsViz.adv.subnetIn'));
      break;
    case 'broadcast':
      out.push(t(v === 'out' ? 'settingsViz.adv.broadcastOut' : 'settingsViz.adv.broadcastIn'));
      break;
    case 'wolPort':
      out.push(t(v === 'std' ? 'settingsViz.adv.wolStd' : 'settingsViz.adv.wolOdd'));
      break;
    case 'discovery':
      out.push(t(v === 'off' ? 'settingsViz.adv.discoveryOff' : 'settingsViz.adv.discoveryOn'));
      break;
    case 'discoveryPort':
      out.push(v === 'odd' ? t('settingsViz.adv.discoveryPortOdd', { def: f.def ?? 0 }) : t('settingsViz.adv.discoveryPortStd'));
      break;
    case 'disk':
      out.push(t(v === 'less' ? 'settingsViz.adv.diskLess' : v === 'none' ? 'settingsViz.adv.alertsNone' : 'settingsViz.adv.diskMore'));
      break;
    case 'minRam':
    case 'minHz':
    case 'maxGpuTemp':
    case 'maxSsdWear':
    case 'zone':
      out.push(t(v === 'less' ? 'settingsViz.adv.alertsLess' : v === 'none' ? 'settingsViz.adv.alertsNone' : 'settingsViz.adv.alertsMore'));
      break;
    case 'healthEnabled':
    case 'collectTemps':
    case 'collectSmart':
      out.push(
        v === 'on'
          ? t('settingsViz.adv.collectOn')
          : imp.kind === 'healthEnabled'
            ? t('settingsViz.adv.healthOff')
            : imp.kind === 'collectTemps'
              ? t('settingsViz.adv.tempsOff')
              : t('settingsViz.adv.smartOff'),
      );
      break;
    case 'pollInterval':
      out.push(v === 'faster' ? t('settingsViz.adv.pollFaster') : t('settingsViz.adv.pollSlower', { to: fmtUnit(t, f.sec ?? 0, 'sec') }));
      break;
    case 'autostart':
      out.push(t(v === 'off' ? 'settingsViz.adv.autostartOff' : 'settingsViz.adv.appRunOn'));
      break;
    case 'closeToTray':
      out.push(t(v === 'off' ? 'settingsViz.adv.trayOff' : 'settingsViz.adv.appRunOn'));
      break;
  }
  for (const note of imp.notes) {
    if (note === 'critAboveWarn') out.push(t('settingsViz.adv.critAboveWarn', { warn: fmtUnit(t, f.warn ?? 0, 'gb') }));
    if (note === 'broadcastMismatch') out.push(t('settingsViz.adv.broadcastMismatch', { subnet: f.subnet ?? '', expected: f.expected ?? '' }));
    if (note === 'zeroOff') out.push(t('settingsViz.adv.zeroOff'));
    if (note === 'queueMode' && v === 'off') out.push(t('settingsViz.adv.queueMode'));
    if (note === 'noData') out.push(t('settingsViz.adv.noData'));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Map                                                                 */
/* ------------------------------------------------------------------ */

function badgeOf(a: ImpactPc, unit?: Unit): string | undefined {
  if (a.level === 'lost') return '×';
  if (a.value == null) return undefined;
  const n = unit === 'gb' && a.value < 10 ? a.value.toFixed(1) : String(Math.round(a.value));
  return unit === 'c' ? `${n}°` : unit === 'pct' ? `${n}%` : n;
}

function hallLooks(t: T, imp: SettingImpact, pcs: PcRecord[]): Record<number, HallPcLook> {
  const looks: Record<number, HallPcLook> = {};
  for (const p of pcs) looks[p.id] = { tone: 'muted', dim: true };
  for (const a of imp.affected) {
    const tone = LEVEL_TONE[a.level];
    looks[a.id] = {
      tone,
      badge: badgeOf(a, imp.unit),
      badgeTone: tone,
      dashed: !a.online,
      ...(a.value != null ? { title: t('settingsViz.pcTitle', { id: a.id, value: fmtUnit(t, a.value, imp.unit) }) } : {}),
    };
  }
  return looks;
}

function legendItems(t: T, imp: SettingImpact, pcs: PcRecord[]): Array<{ tone: HallTone; label: string; dashed?: boolean }> {
  const levels = new Set(imp.affected.map((a) => a.level));
  const items: Array<{ tone: HallTone; label: string; dashed?: boolean }> = LEVEL_ORDER.filter((l) => levels.has(l)).map((l) => ({
    tone: LEVEL_TONE[l],
    label: t(LEVEL_LEGEND[l]),
  }));
  if (imp.affected.length < pcs.length) items.push({ tone: 'muted', label: t('settingsViz.legend.same') });
  if (imp.affected.some((a) => !a.online)) items.push({ tone: 'muted', label: t('settingsViz.legend.offline'), dashed: true });
  return items;
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function PairChips({ t, pairs }: { t: T; pairs: ImpactPair[] }) {
  return (
    <span className="sviz-pairs">
      {pairs.map((p, i) => (
        <span key={`${p.label ?? ''}${i}`} className="sviz-pair">
          {p.label && <span className="sviz-pair-label">{t(PAIR_LABEL[p.label])}</span>}
          <span className="sviz-from">{fmtValue(t, p.from)}</span>
          <ArrowRight size={13} className="sviz-arrow" />
          <span className="sviz-to">{fmtValue(t, p.to)}</span>
        </span>
      ))}
    </span>
  );
}

function BaSide({ t, pairs, side }: { t: T; pairs: ImpactPair[]; side: 'from' | 'to' }) {
  return (
    <div className={`viz-ba-side${side === 'to' ? ' after' : ''}`}>
      <span className="viz-ba-cap">{t(side === 'from' ? 'settingsViz.before' : 'settingsViz.after')}</span>
      {pairs.map((p, i) => (
        <span key={`${p.label ?? ''}${i}`} className="viz-ba-value sviz-ba-value">
          {p.label && <small>{t(PAIR_LABEL[p.label])} </small>}
          {fmtValue(t, side === 'from' ? p.from : p.to)}
        </span>
      ))}
    </div>
  );
}

const RISK_CLASS: Record<SettingImpact['severity'], 'err' | 'warn' | 'ok'> = { err: 'err', warn: 'warn', info: 'ok', ok: 'ok' };
const RISK_TITLE: Record<SettingImpact['severity'], I18nKey> = {
  err: 'settingsViz.risk.err',
  warn: 'settingsViz.risk.warn',
  info: 'settingsViz.risk.ok',
  ok: 'settingsViz.risk.ok',
};

function ImpactDetail(props: { impact: SettingImpact; pcs: PcRecord[]; regen?: boolean; extra?: ReactNode; actions?: ReactNode }) {
  const { impact: imp, pcs, regen = false } = props;
  const { t } = useI18n();
  const looks = useMemo(() => hallLooks(t, imp, pcs), [t, imp, pcs]);
  const risky = imp.severity === 'err' || imp.severity === 'warn';
  return (
    <div className="sviz-detail">
      <div className={`sviz-headline sev-${imp.severity}`}>
        <div className="sviz-headline-text">
          <span className="sviz-headline-cap">{kindTitle(t, imp)}</span>
          <strong>{headline(t, imp)}</strong>
        </div>
        <div className="sviz-count">
          <b>{imp.affected.length}</b>
          <span>{t('settingsViz.countOf', { total: imp.total })}</span>
        </div>
      </div>

      <div className="viz-card sviz-map">
        <HallMini looks={looks} maxHeight={330} ariaLabel={t('settingsViz.mapAria')} />
        <HallLegend items={legendItems(t, imp, pcs)} />
      </div>

      <div className="viz-card">
        <div className="viz-card-cap">{t('settingsViz.ba')}</div>
        {imp.pairs.length > 0 && (
          <div className="viz-ba sviz-ba">
            <BaSide t={t} pairs={imp.pairs} side="from" />
            <ArrowRight size={20} className="viz-ba-arrow" />
            <BaSide t={t} pairs={imp.pairs} side="to" />
          </div>
        )}
        {baLines(t, imp, regen).map((line) => (
          <p key={line} className="sviz-line">
            {line}
          </p>
        ))}
      </div>

      <div className="viz-card">
        <div className="viz-card-cap">{t('settingsViz.when')}</div>
        <p className="sviz-line">{whenText(t, imp, regen)}</p>
      </div>

      <div className={`viz-risk ${RISK_CLASS[imp.severity]}`}>
        <div className="viz-risk-title sviz-risk-title">
          {risky ? <TriangleAlert size={14} /> : <CircleCheck size={14} />}
          {t(RISK_TITLE[imp.severity])}
          {imp.estimate && <span className="viz-tag">{t('settingsViz.estimate')}</span>}
        </div>
        {adviceLines(t, imp).map((line) => (
          <span key={line}>{line}</span>
        ))}
        {props.extra}
        {props.actions}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

interface PanelProps {
  impacts: SettingImpact[];
  pcs: PcRecord[];
  saving: boolean;
  onSave: () => void;
  onRevert: (impact: SettingImpact) => void;
  /** Bumped by the save bar chip: open the panel and scroll it into view */
  revealTick: number;
}

/** Side column (wide windows) or a block above the form (narrow windows, folded by default). */
export function SettingsImpactPanel({ impacts, pcs, saving, onSave, onRevert, revealTick }: PanelProps) {
  const { t } = useI18n();
  const wide = useMediaQuery(WIDE_QUERY);
  const [selId, setSelId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const cur = impacts.find((i) => i.id === selId) ?? impacts[0];

  useEffect(() => {
    if (revealTick <= 0) return;
    setOpen(true);
    rootRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [revealTick]);

  if (!cur) return null;
  const expanded = wide || open;

  return (
    <aside ref={rootRef} className={`sviz${wide ? ' wide' : ''}`} aria-label={t('settingsViz.title')}>
      <div className="sviz-head">
        <div className="sviz-head-text">
          <div className="sviz-title">
            <MapPinned size={16} /> {t('settingsViz.title')}
          </div>
          <div className="sviz-sub">{t('settingsViz.hint')}</div>
        </div>
        {!wide && (
          <button type="button" className="btn small" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {t(open ? 'settingsViz.collapse' : 'settingsViz.expand')}
          </button>
        )}
      </div>

      {!expanded && (
        <div className="sviz-chips">
          {impacts.map((i) => (
            <button
              key={i.id}
              type="button"
              className={`viz-chip sev-${i.severity}`}
              onClick={() => {
                setSelId(i.id);
                setOpen(true);
              }}
            >
              <i className="sviz-dot" />
              {kindTitle(t, i)}
              <b>{t('settingsViz.countPcs', { n: i.affected.length })}</b>
            </button>
          ))}
        </div>
      )}

      {expanded && (
        <div className="sviz-grid">
          <div className="sviz-list" role="radiogroup" aria-label={t('settingsViz.listTitle')}>
            <div className="sviz-list-head">
              {t('settingsViz.listTitle')} <span className="viz-tag">{impacts.length}</span>
            </div>
            {impacts.map((i) => (
              <button
                key={i.id}
                type="button"
                role="radio"
                aria-checked={i.id === cur.id}
                className={`viz-option sviz-item sev-${i.severity}${i.id === cur.id ? ' active' : ''}`}
                onClick={() => setSelId(i.id)}
              >
                <span className="sviz-item-top">
                  <i className="sviz-dot" />
                  <span className="sviz-item-title">{kindTitle(t, i)}</span>
                  <span className="sviz-item-count">{t('settingsViz.countPcs', { n: i.affected.length })}</span>
                </span>
                <PairChips t={t} pairs={i.pairs} />
              </button>
            ))}
            <div className="sviz-list-foot">{t('settingsViz.listFoot')}</div>
          </div>

          <ImpactDetail
            impact={cur}
            pcs={pcs}
            actions={
              <div className="viz-actions sviz-actions">
                <button type="button" className="btn" onClick={() => onRevert(cur)}>
                  <RotateCcw size={14} /> {t('settingsViz.revert')}
                </button>
                <button type="button" className={`btn ${cur.severity === 'err' ? 'danger solid' : 'primary'}`} disabled={saving} onClick={onSave}>
                  <Save size={14} /> {t('common.save')}
                </button>
              </div>
            }
          />
        </div>
      )}
    </aside>
  );
}

/** "Who is touched: N PCs" in the save bar; opens the panel. */
export function ImpactSaveChip({ impacts, onClick }: { impacts: SettingImpact[]; onClick: () => void }) {
  const { t } = useI18n();
  if (!impacts.length) return null;
  return (
    <button type="button" className={`sviz-savechip sev-${impacts[0].severity}`} onClick={onClick}>
      <MapPinned size={14} /> {t('settingsViz.saveChip', { n: affectedPcCount(impacts) })}
    </button>
  );
}

/** Confirmation of "regenerate club key" with the same preview: every agent drops off until it gets the new key. */
export function ClubKeyRegenDialog(props: { impact: SettingImpact; pcs: PcRecord[]; dirty: boolean; onConfirm: () => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal
      wide
      title={t('siteset.regenConfirmTitle')}
      icon={<TriangleAlert size={18} color="var(--err)" />}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={props.onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn danger solid"
            autoFocus
            onClick={() => {
              props.onConfirm();
              props.onClose();
            }}
          >
            {t('siteset.regenConfirmBtn')}
          </button>
        </>
      }
    >
      <div className="sviz-regen">
        <div className="muted">{t('siteset.regenConfirmText')}</div>
        <ImpactDetail impact={props.impact} pcs={props.pcs} regen extra={props.dirty ? <span>{t('settingsViz.regenDirty')}</span> : null} />
      </div>
    </Modal>
  );
}
