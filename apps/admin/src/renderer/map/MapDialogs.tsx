/** Modals used by the club map editor (pick existing PC, reserve slot, label, zone box). */
import { Monitor, Search, Square, SquareDashed, Type } from 'lucide-react';
import { useState } from 'react';
import { MAP_LIMITS, ZONE_COLORS, type PcRecord } from '@vade/protocol';
import { useI18n } from '../i18n';
import { Modal } from '../ui';

/* ------------------------------------------------------------------ */
/* Pick an existing unplaced PC from pcs.json                          */
/* ------------------------------------------------------------------ */

export function ExistingPcDialog(props: {
  title: string;
  hint: string;
  pcs: PcRecord[];
  onPick: (pc: PcRecord) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const list = props.pcs.filter((p) => {
    if (!term) return true;
    return [String(p.id), p.zone, p.ip, p.mac, p.name ?? ''].some((v) => v.toLowerCase().includes(term));
  });

  return (
    <Modal
      title={props.title}
      icon={<Monitor size={18} color="var(--accent)" />}
      onClose={props.onClose}
      footer={
        <button className="btn" onClick={props.onClose}>
          {t('common.close')}
        </button>
      }
    >
      <p className="hint" style={{ marginTop: 0 }}>
        {props.hint}
      </p>
      {props.pcs.length === 0 ? (
        <div className="notice">{tr('mapui.allPcsPlaced')}</div>
      ) : (
        <>
          {props.pcs.length > 6 && (
            <div className="search" style={{ width: '100%' }}>
              <Search size={15} />
              <input
                className="input"
                style={{ width: '100%' }}
                autoFocus
                placeholder={tr('mapui.searchExistingPc')}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          )}
          <div className="pc-picker">
            {list.length === 0 ? (
              <div className="dim" style={{ padding: '12px 4px' }}>
                {t('pcs.empty')}
              </div>
            ) : (
              list.map((pc) => (
                <button key={pc.id} type="button" className="pc-picker-row" onClick={() => props.onPick(pc)}>
                  <span className="pc-picker-num">№{pc.id}</span>
                  <span className={`tag zone-${pc.zone}`}>{pc.zone}</span>
                  <span className="ellipsis muted">{pc.name || pc.ip}</span>
                  <span className="mono dim">{pc.ip}</span>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Add an empty reserve slot                                           */
/* ------------------------------------------------------------------ */

export function EmptySlotDialog(props: {
  suggestedId: number;
  usedOnMap: Set<number>;
  existingPcIds: Set<number>;
  onDone: (id: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const [val, setVal] = useState(String(props.suggestedId));
  const id = Number(val);
  const validInt = Number.isInteger(id) && id >= 1 && id <= 999;
  const onMap = validInt && props.usedOnMap.has(id);
  const inDb = validInt && props.existingPcIds.has(id);
  const canSubmit = validInt && !onMap && !inDb;

  const submit = () => {
    if (canSubmit) props.onDone(id);
  };

  return (
    <Modal
      title={tr('mapui.emptySlotTitle')}
      icon={<SquareDashed size={18} color="var(--accent)" />}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={!canSubmit} onClick={submit}>
            {tr('mapui.placeOnMap')}
          </button>
        </>
      }
    >
      <p className="hint" style={{ marginTop: 0 }}>
        {tr('mapui.emptySlotHint')}
      </p>
      <div className="field">
        <label>{tr('mapui.futureTableNum')}</label>
        <input
          className={`input ${val && !canSubmit ? 'invalid' : ''}`}
          type="number"
          min={1}
          max={999}
          autoFocus
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        {onMap && <span className="hint" style={{ color: 'var(--err)' }}>{tr('mapui.slotAlreadyOnMap', { id })}</span>}
        {!onMap && inDb && (
          <span className="hint" style={{ color: 'var(--warn)' }}>
            {tr('mapui.pcAlreadyInDb', { id })}
          </span>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Label create / edit dialog                                          */
/* ------------------------------------------------------------------ */

export function LabelDialog(props: {
  initial?: { text: string; zone?: string };
  onClose: () => void;
  onDone: (text: string, zone: string | undefined) => void;
}) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const [text, setText] = useState(props.initial?.text ?? '');
  const [zone, setZone] = useState(props.initial ? (props.initial.zone ?? '') : 'Regular');
  const ok = text.trim().length > 0;
  const submit = () => ok && props.onDone(text.trim(), zone || undefined);

  return (
    <Modal
      title={props.initial ? tr('mapui.editLabelTitle') : tr('mapui.newLabelTitle')}
      icon={<Type size={18} color="var(--accent)" />}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={!ok} onClick={submit}>
            {props.initial ? t('common.save') : tr('mapui.placeOnMap')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label>{tr('mapui.labelText')}</label>
          <input
            className="input"
            autoFocus
            maxLength={MAP_LIMITS.maxLabelLength}
            value={text}
            placeholder={tr('mapui.labelPlaceholder')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </div>
        <div className="field">
          <label>{tr('mapui.labelColor')}</label>
          <select className="input" value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="Regular">{tr('mapui.colorRegular')}</option>
            <option value="Stream">{tr('mapui.colorStream')}</option>
            <option value="">{tr('mapui.colorNeutral')}</option>
          </select>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Zone box create / edit dialog                                       */
/* ------------------------------------------------------------------ */

const ZONE_PRESETS = [
  { name: 'Regular', color: '#4f8cff' },
  { name: 'Stream', color: '#9a8bff' },
  { name: 'VIP', color: '#eab308' },
  { name: 'Bootcamp', color: '#10b981' },
  { name: 'Lounge', color: '#06b6d4' },
];

const ZONE_COLOR_KEY: Record<string, string> = {
  '#4f8cff': 'mapui.zoneColorBlue',
  '#9a8bff': 'mapui.zoneColorPurple',
  '#eab308': 'mapui.zoneColorGold',
  '#10b981': 'mapui.zoneColorEmerald',
  '#f97316': 'mapui.zoneColorOrange',
  '#ef4444': 'mapui.zoneColorRed',
  '#06b6d4': 'mapui.zoneColorCyan',
  '#64748b': 'mapui.zoneColorSlate',
};

export function ZoneBoxDialog(props: {
  initial?: { name: string; color: string };
  onClose: () => void;
  onDone: (name: string, color: string) => void;
}) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const [name, setName] = useState(props.initial?.name ?? 'VIP');
  const [color, setColor] = useState(props.initial?.color ?? ZONE_COLORS[2].value);
  const ok = name.trim().length > 0;
  const submit = () => ok && props.onDone(name.trim(), color);

  return (
    <Modal
      title={props.initial ? tr('mapui.editZoneTitle') : tr('mapui.newZoneTitle')}
      icon={<Square size={18} color={color} />}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={!ok} onClick={submit}>
            {props.initial ? t('common.save') : tr('mapui.drawOnMap')}
          </button>
        </>
      }
    >
      {!props.initial && (
        <p className="hint" style={{ marginTop: 0 }}>
          {tr('mapui.zoneDrawHint')}
        </p>
      )}
      <div className="form-grid">
        <div className="field full">
          <label>{tr('mapui.zoneNameLabel')}</label>
          <input
            className="input"
            autoFocus
            maxLength={MAP_LIMITS.maxZoneNameLength}
            value={name}
            placeholder={tr('mapui.zoneNamePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <div className="zone-presets">
            {ZONE_PRESETS.map((pr) => (
              <button
                key={pr.name}
                type="button"
                className={`chip ${name === pr.name ? 'active' : ''}`}
                onClick={() => {
                  setName(pr.name);
                  setColor(pr.color);
                }}
              >
                {pr.name}
              </button>
            ))}
          </div>
        </div>
        <div className="field full">
          <label>{tr('mapui.zoneHighlightColor')}</label>
          <div className="color-swatches">
            {ZONE_COLORS.map((c) => {
              const colorKey = ZONE_COLOR_KEY[c.value];
              return (
                <button
                  key={c.value}
                  type="button"
                  className={`color-swatch ${color.toLowerCase() === c.value ? 'active' : ''}`}
                  style={{ background: c.value }}
                  title={colorKey ? tr(colorKey) : c.value}
                  onClick={() => setColor(c.value)}
                />
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}
