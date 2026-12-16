import { Monitor, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  AFTER_ACTION_TITLES,
  DEFAULT_TV_SCREEN_ID,
  normalizeMac,
  parseAppIds,
  sanitizeTvScreenId,
  validatePc,
  type AfterAction,
  type AgentRole,
  type PcRecord,
} from '@vade/protocol';
import { localizeMessage } from '../shared/l10n';
import { api, errorText } from './api';
import { afterActionTitle } from './format';
import { useI18n } from './i18n';
import { ConfirmDialog, Modal, Segmented, Switch, useToast } from './ui';

interface Props {
  initial: PcRecord;
  originalId: number | null;
  pcs: PcRecord[];
  zones: string[];
  onClose: () => void;
  onSaved: (pcs: PcRecord[], savedPc?: PcRecord) => void;
}

export function PcEditor({ initial, originalId, pcs, zones, onClose, onSaved }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const [id, setId] = useState(String(initial.id));
  const [ip, setIp] = useState(initial.ip);
  const [mac, setMac] = useState(initial.mac);
  const [role, setRole] = useState<AgentRole>(initial.role === 'display' ? 'display' : 'gaming');
  const [screenId, setScreenId] = useState(initial.screenId ?? DEFAULT_TV_SCREEN_ID);
  const [zone, setZone] = useState(initial.zone);
  const [name, setName] = useState(initial.name ?? '');
  const [scheduled, setScheduled] = useState(initial.overrides?.scheduleEnabled !== false);
  const [after, setAfter] = useState<AfterAction | ''>(initial.overrides?.afterAction ?? '');
  const [appIds, setAppIds] = useState((initial.overrides?.updateAppIds ?? []).join(', '));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [customZone, setCustomZone] = useState(!zones.includes(initial.zone));

  const build = (): PcRecord | string[] => {
    const ids = role === 'display' ? [] : parseAppIds(appIds);
    if (ids == null) return [tr('pcui.pcEditor.invalidAppIds')];
    const pc: PcRecord = {
      id: Number(id),
      ip: ip.trim(),
      mac: normalizeMac(mac) ?? mac.trim(),
      zone: zone.trim() || (role === 'display' ? 'Display' : ''),
      ...(role === 'display' ? { role: 'display' as const, screenId: sanitizeTvScreenId(screenId) } : {}),
    };
    if (name.trim()) pc.name = name.trim();
    if (role !== 'display') {
      const overrides: PcRecord['overrides'] = {};
      if (!scheduled) overrides.scheduleEnabled = false;
      if (after) overrides.afterAction = after;
      if (ids.length) overrides.updateAppIds = ids;
      if (Object.keys(overrides).length) pc.overrides = overrides;
    }
    const errs = validatePc(pc, pcs, originalId);
    return errs.length ? errs.map(localizeMessage) : pc;
  };

  const save = async () => {
    const pc = build();
    if (Array.isArray(pc)) return setErrors(pc);
    setSaving(true);
    try {
      const r = await api.savePc(pc, originalId);
      if (!r.ok) return setErrors(r.errors);
      toast('ok', originalId == null ? tr('pcui.pcEditor.addedToast', { id: pc.id }) : tr('pcui.pcEditor.savedToast', { id: pc.id }));
      onSaved(r.pcs, pc);
    } catch (e) {
      setErrors([errorText(e)]);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (originalId == null) return;
    try {
      const list = await api.deletePcs([originalId]);
      toast('ok', tr('pcui.pcEditor.deletedToast', { id: originalId }));
      onSaved(list);
    } catch (e) {
      setErrors([errorText(e)]);
    }
  };

  return (
    <Modal
      title={originalId == null ? tr('pcui.pcEditor.newTitle') : t('common.pcNum', { id: originalId })}
      icon={<Monitor size={18} color="var(--accent)" />}
      onClose={onClose}
      footer={
        <>
          {originalId != null && (
            <button className="btn danger" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={15} /> {t('common.delete')}
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={saving} onClick={() => void save()}>
            {t('common.save')}
          </button>
        </>
      }
    >
      {errors.length > 0 && <div className="errors">{errors.join('\n')}</div>}
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="field full">
          <label>{t('pcEditor.roleLabel')}</label>
          <div>
            <Segmented<AgentRole>
              value={role}
              options={[
                { value: 'gaming', label: t('pcEditor.roleGaming') },
                { value: 'display', label: t('pcEditor.roleDisplay') },
              ]}
              onChange={(nextRole) => {
                setRole(nextRole);
                if (nextRole === 'display' && (!zone.trim() || zone === 'Regular')) {
                  setZone('Display');
                  setCustomZone(!zones.includes('Display'));
                } else if (nextRole === 'gaming' && zone === 'Display') {
                  setZone('Regular');
                  setCustomZone(!zones.includes('Regular'));
                }
              }}
            />
          </div>
        </div>

        <div className="field">
          <label>{tr('pcui.pcEditor.deskNumber')}</label>
          <input className="input" type="number" min={1} max={999} value={id} onChange={(e) => setId(e.target.value)} autoFocus />
          <span className="hint">{tr('pcui.pcEditor.deskNumberHint')}</span>
        </div>
        <div className="field">
          <label>{tr('pcui.pcEditor.zone')}</label>
          {customZone ? (
            <input className="input" value={zone} onChange={(e) => setZone(e.target.value)} placeholder={tr('pcui.pcEditor.zonePlaceholder')} />
          ) : (
            <select
              className="input"
              value={zone}
              onChange={(e) => {
                if (e.target.value === '__new') {
                  setCustomZone(true);
                  setZone('');
                } else setZone(e.target.value);
              }}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
              <option value="__new">{tr('pcui.pcEditor.newZoneOption')}</option>
            </select>
          )}
        </div>
        <div className="field">
          <label>{tr('pcui.pcEditor.ipLabel')}</label>
          <input className="input mono" value={ip} onChange={(e) => setIp(e.target.value)} placeholder="10.70.4.130" />
        </div>
        <div className="field">
          <label>{tr('pcui.pcEditor.macLabel')}</label>
          <input className="input mono" value={mac} onChange={(e) => setMac(e.target.value)} onBlur={() => setMac((m) => normalizeMac(m) ?? m)} placeholder="30:56:0f:3e:00:00" />
        </div>
        <div className="field full">
          <label>{tr('pcui.pcEditor.nameLabel')}</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('pcui.pcEditor.namePlaceholder')} />
        </div>

        {role === 'display' ? (
          <div className="field full">
            <label>{t('pcEditor.screenIdLabel')}</label>
            <input
              className="input mono"
              maxLength={32}
              value={screenId}
              onChange={(e) => setScreenId(e.target.value)}
              placeholder={DEFAULT_TV_SCREEN_ID}
            />
            <span className="hint">{t('pcEditor.screenIdHint')}</span>
          </div>
        ) : (
          <>
            <div className="field full" style={{ marginTop: 6 }}>
              <div className="label">{tr('pcui.pcEditor.overridesHeading')}</div>
            </div>
            <div className="field full" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Switch on={scheduled} onChange={setScheduled} label={tr('pcui.pcEditor.inNightSchedule')} />
              <span>{tr('pcui.pcEditor.includeInNightSchedule')}</span>
            </div>
            <div className="field">
              <label>{tr('pcui.pcEditor.afterAction')}</label>
              <select className="input" value={after} onChange={(e) => setAfter(e.target.value as AfterAction | '')}>
                <option value="">{tr('pcui.pcEditor.afterGlobal')}</option>
                {(Object.keys(AFTER_ACTION_TITLES) as AfterAction[]).map((a) => (
                  <option key={a} value={a}>
                    {afterActionTitle(a, tr)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>{tr('pcui.pcEditor.onlyAppIds')}</label>
              <input className="input mono" value={appIds} onChange={(e) => setAppIds(e.target.value)} placeholder={tr('pcui.pcEditor.onlyAppIdsPlaceholder')} />
            </div>
          </>
        )}
        <button type="submit" hidden />
      </form>
      {confirmDelete && originalId != null && (
        <ConfirmDialog
          title={tr('pcui.pcEditor.deleteTitle', { id: originalId })}
          text={tr('pcui.pcEditor.deleteText')}
          confirmLabel={t('common.delete')}
          danger
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </Modal>
  );
}
