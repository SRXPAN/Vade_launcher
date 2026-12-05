import { LoaderCircle, Megaphone, Plus, Trash2, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  DEFAULT_ANNOUNCEMENT_TEMPLATES,
  resolveActiveAnnouncement,
  type PcRecord,
  type PcRuntime,
  type TvAnnouncementOverlay,
  type TvAnnouncementSeverity,
  type TvDisplayConfig,
} from '@vade/protocol';
import type { TvScreenStatus } from '../shared/api';
import { api, errorText } from './api';
import { occupancyOf } from './format';
import { useI18n } from './i18n';
import { Modal, Segmented, useToast } from './ui';

export interface AnnounceModalProps {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  tvConfig: TvDisplayConfig;
  screens: TvScreenStatus[];
  onConfigUpdated: (cfg: TvDisplayConfig) => void;
  onClose: () => void;
}

function previewAnnouncementText(ann: TvAnnouncementOverlay): string {
  if (typeof ann.text === 'string') return ann.text;
  return ann.text.ua || ann.text.pl || ann.text.en || '';
}

function formatIsoClock(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Warsaw',
  }).format(new Date(ms));
}

export function AnnounceModal({
  pcs,
  runtimes,
  tvConfig,
  screens,
  onConfigUpdated,
  onClose,
}: AnnounceModalProps) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();

  const [multiLang, setMultiLang] = useState(false);
  const [singleText, setSingleText] = useState('');
  const [textPl, setTextPl] = useState('');
  const [textUa, setTextUa] = useState('');
  const [textEn, setTextEn] = useState('');
  const [durationMin, setDurationMin] = useState(10);
  const [severity, setSeverity] = useState<TvAnnouncementSeverity>('urgent');
  const [allScreens, setAllScreens] = useState(true);
  const [selectedScreens, setSelectedScreens] = useState<string[]>([]);
  const [notifyPcs, setNotifyPcs] = useState(false);
  const [confirmOccupied, setConfirmOccupied] = useState(false);
  const [newTpl, setNewTpl] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const templates = useMemo(() => {
    const raw = tvConfig.announcementTemplates;
    return Array.isArray(raw) ? raw : [...DEFAULT_ANNOUNCEMENT_TEMPLATES];
  }, [tvConfig.announcementTemplates]);

  const screenOptions = useMemo(() => {
    const ids = new Set<string>(['default']);
    for (const s of tvConfig.screens ?? []) ids.add(s.id);
    for (const s of screens) ids.add(s.id);
    return [...ids].map((id) => {
      const configured = (tvConfig.screens ?? []).find((c) => c.id === id);
      return { id, label: configured?.name ? `${configured.name} (${id})` : id };
    });
  }, [tvConfig.screens, screens]);

  const activeAnn = useMemo(
    () => resolveActiveAnnouncement(tvConfig.announcement, 'default', Date.now()) ?? (tvConfig.announcement && Date.parse(tvConfig.announcement.until) > Date.now() ? tvConfig.announcement : null),
    [tvConfig.announcement],
  );

  const pcStats = useMemo(() => {
    let online = 0;
    let occupied = 0;
    for (const pc of pcs) {
      const rt = runtimes[pc.id];
      if (rt?.link === 'online') {
        online += 1;
        if (occupancyOf(rt) === 'occupied') occupied += 1;
      }
    }
    return { online, occupied };
  }, [pcs, runtimes]);

  const applyTemplate = (tpl: string) => {
    if (multiLang) {
      setTextUa((prev) => (prev ? prev : tpl));
      setTextPl((prev) => (prev ? prev : tpl));
    } else {
      setSingleText(tpl);
    }
  };

  const saveTemplates = async (nextList: string[]) => {
    try {
      const updated = await api.tvSaveAnnouncementTemplates(nextList);
      onConfigUpdated(updated);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleAddTemplate = () => {
    const clean = newTpl.trim() || (!multiLang ? singleText.trim() : textUa.trim() || textPl.trim());
    if (!clean || templates.includes(clean)) return;
    setNewTpl('');
    void saveTemplates([...templates, clean]);
  };

  const handleRemoveTemplate = (idx: number) => {
    void saveTemplates(templates.filter((_, i) => i !== idx));
  };

  const toggleScreen = (id: string) => {
    setSelectedScreens((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const clearAnnouncement = async () => {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await api.tvAnnounceClear();
      if (res.config) onConfigUpdated(res.config);
      toast('ok', tr('announce.clearedToast'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  };

  const sendAnnouncement = async () => {
    if (sending) return;
    setError(null);
    const textPayload = multiLang
      ? {
          ...(textPl.trim() ? { pl: textPl.trim() } : {}),
          ...(textUa.trim() ? { ua: textUa.trim() } : {}),
          ...(textEn.trim() ? { en: textEn.trim() } : {}),
        }
      : singleText.trim();

    if (notifyPcs && pcStats.occupied > 0 && !confirmOccupied) {
      setError(tr('announce.occupiedNeedConfirm', { ids: String(pcStats.occupied) }));
      return;
    }

    setSending(true);
    try {
      const res = await api.tvAnnounce({
        text: textPayload,
        durationMin,
        screens: allScreens ? [] : selectedScreens,
        severity,
        notifyPcs,
        confirmOccupied,
      });
      if (!res.ok) {
        if (res.needsConfirmOccupied && res.occupiedPcIds?.length) {
          setError(tr('announce.occupiedNeedConfirm', { ids: res.occupiedPcIds.join(', ') }));
        } else {
          setError(res.error || 'Error');
        }
        return;
      }
      if (res.config) onConfigUpdated(res.config);
      toast('ok', tr('announce.sentToast', { count: res.notifiedCount ?? 0 }));
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  };

  const hasText = multiLang
    ? Boolean(textPl.trim() || textUa.trim() || textEn.trim())
    : Boolean(singleText.trim());

  return (
    <Modal
      title={tr('announce.modalTitle')}
      icon={<Megaphone size={18} color="var(--warn)" />}
      wide
      onClose={onClose}
      footer={
        <>
          {activeAnn && (
            <button type="button" className="btn danger ghost" disabled={sending} onClick={() => void clearAnnouncement()}>
              <XCircle size={14} />
              {tr('announce.clearBtn')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" disabled={sending} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={sending || !hasText || (notifyPcs && pcStats.occupied > 0 && !confirmOccupied)}
            onClick={() => void sendAnnouncement()}
          >
            {sending && <LoaderCircle size={14} className="spin" />}
            <Megaphone size={14} />
            {tr('announce.sendBtn')}
          </button>
        </>
      }
    >
      {activeAnn && (
        <div className="announce-active-banner">
          <span>{tr('announce.activeBanner', { time: formatIsoClock(activeAnn.until), text: previewAnnouncementText(activeAnn) })}</span>
          <button type="button" className="btn small danger ghost" disabled={sending} onClick={() => void clearAnnouncement()}>
            {tr('announce.clearBtn')}
          </button>
        </div>
      )}

      {error && <div className="errors">{error}</div>}

      <div className="field" style={{ marginBottom: 10 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={multiLang} onChange={(e) => setMultiLang(e.target.checked)} />
          <span>{tr('announce.multiLangToggle')}</span>
        </label>
      </div>

      {!multiLang ? (
        <div className="field">
          <label>{tr('announce.singleTextLabel')}</label>
          <textarea
            className="input"
            rows={2}
            maxLength={500}
            value={singleText}
            onChange={(e) => setSingleText(e.target.value)}
            placeholder={tr('announce.singleTextPlaceholder')}
          />
        </div>
      ) : (
        <div className="form-grid">
          <div className="field">
            <label>{tr('announce.textPl')}</label>
            <input className="input" maxLength={500} value={textPl} onChange={(e) => setTextPl(e.target.value)} />
          </div>
          <div className="field">
            <label>{tr('announce.textUa')}</label>
            <input className="input" maxLength={500} value={textUa} onChange={(e) => setTextUa(e.target.value)} />
          </div>
          <div className="field">
            <label>{tr('announce.textEn')}</label>
            <input className="input" maxLength={500} value={textEn} onChange={(e) => setTextEn(e.target.value)} />
          </div>
        </div>
      )}

      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field">
          <label>{tr('announce.durationLabel')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="number"
              className="input"
              style={{ width: 80 }}
              min={1}
              max={30}
              value={durationMin}
              onChange={(e) => setDurationMin(Math.min(30, Math.max(1, Number(e.target.value) || 1)))}
            />
            {[5, 10, 15, 30].map((m) => (
              <button
                key={m}
                type="button"
                className={`btn small ${durationMin === m ? 'primary' : ''}`}
                onClick={() => setDurationMin(m)}
              >
                {m}m
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>{tr('announce.severityLabel')}</label>
          <Segmented<TvAnnouncementSeverity>
            value={severity}
            options={[
              { value: 'urgent', label: tr('announce.severity.urgent') },
              { value: 'warn', label: tr('announce.severity.warn') },
              { value: 'info', label: tr('announce.severity.info') },
            ]}
            onChange={setSeverity}
          />
        </div>
      </div>

      <div className="field" style={{ marginTop: 10 }}>
        <label>{tr('announce.templatesLabel')}</label>
        <div className="announce-templates">
          {templates.map((tpl, idx) => (
            <span key={`${tpl}-${idx}`} className="announce-tpl-chip">
              <button type="button" className="announce-tpl-chip__apply" onClick={() => applyTemplate(tpl)}>
                {tpl}
              </button>
              <button type="button" className="icon-btn" onClick={() => handleRemoveTemplate(idx)} aria-label={tr('trn.deleteBtn')}>
                <Trash2 size={12} />
              </button>
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <input
            className="input"
            maxLength={200}
            value={newTpl}
            onChange={(e) => setNewTpl(e.target.value)}
            placeholder={tr('announce.templateAddPlaceholder')}
          />
          <button type="button" className="btn small" onClick={handleAddTemplate}>
            <Plus size={13} />
            {tr('announce.templateAddBtn')}
          </button>
        </div>
      </div>

      <div className="field" style={{ marginTop: 10 }}>
        <label>{tr('announce.screensLabel')}</label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 6 }}>
          <input type="checkbox" checked={allScreens} onChange={(e) => setAllScreens(e.target.checked)} />
          <span>{tr('announce.screensAll')}</span>
        </label>
        {!allScreens && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {screenOptions.map((scr) => {
              const checked = selectedScreens.includes(scr.id);
              return (
                <button
                  key={scr.id}
                  type="button"
                  className={`btn small ${checked ? 'primary' : ''}`}
                  onClick={() => toggleScreen(scr.id)}
                >
                  {scr.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="announce-pcs-box">
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={notifyPcs}
            onChange={(e) => {
              setNotifyPcs(e.target.checked);
              setConfirmOccupied(false);
            }}
          />
          <span>{tr('announce.notifyPcsLabel')}</span>
        </label>
        <div className="hint" style={{ marginTop: 4 }}>
          {tr('announce.notifyPcsHint', { online: pcStats.online, occupied: pcStats.occupied })}
        </div>
        {notifyPcs && pcStats.occupied > 0 && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              marginTop: 8,
              color: 'var(--warn)',
              fontWeight: 600,
            }}
          >
            <input type="checkbox" checked={confirmOccupied} onChange={(e) => setConfirmOccupied(e.target.checked)} />
            <span>{tr('announce.confirmOccupiedLabel', { count: pcStats.occupied })}</span>
          </label>
        )}
      </div>
    </Modal>
  );
}
