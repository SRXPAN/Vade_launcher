import { CloudAlert, Link2, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PcRecord, PcRuntime } from '@vade/protocol';
import type { RelayStranger } from '../shared/api';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { useRole } from './role';
import { useToast } from './ui';

interface Props {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  onPcsChanged: (pcs: PcRecord[]) => void;
  onAdd: (ip: string, mac: string) => void;
}

/** Agents that work through the cloud relay but are not in the list by MAC: give them their number, or add a new PC. */
export function RelayStrangers({ pcs, runtimes, onPcsChanged, onAdd }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const { requireOwner } = useRole();
  const [list, setList] = useState<RelayStranger[]>([]);
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void api.relayStrangers().then((v) => alive && setList(v));
    const off = api.onRelayStrangers(setList);
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (list.length === 0) return null;
  // Only a PC that is not connected can be this one.
  const free = pcs.filter((p) => runtimes[p.id]?.link !== 'online');

  const link = (s: RelayStranger, id: number) =>
    requireOwner(tr('relay.strangerLink'), () => {
      const pc = pcs.find((p) => p.id === id);
      if (!pc) return;
      setBusy(true);
      void api
        .savePc({ ...pc, ip: s.ip, mac: s.mac }, pc.id)
        .then((r) => {
          if (!r.ok) return toast('error', r.errors.join('\n'));
          onPcsChanged(r.pcs);
          toast('ok', tr('relay.strangerLinked', { id }));
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setBusy(false));
    });

  return (
    <div className="notice warn" style={{ margin: '0 0 12px' }}>
      <CloudAlert size={16} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong>{tr('relay.strangerTitle', { count: list.length })}</strong>
        <div style={{ marginTop: 2 }}>{tr('relay.strangerBody')}</div>
        {list.map((s) => {
          const id = chosen[s.mac] ?? 0;
          return (
            <div key={s.mac} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 10 }}>
              <span>
                <strong>{s.hostname}</strong> <span className="mono dim">{s.ip} · {s.mac}</span>
              </span>
              {free.length > 0 && (
                <>
                  <select className="input" style={{ width: 'auto' }} aria-label={tr('relay.strangerPick')} value={id} disabled={busy} onChange={(e) => setChosen({ ...chosen, [s.mac]: Number(e.target.value) })}>
                    <option value={0}>{tr('relay.strangerPick')}</option>
                    {free.map((p) => (
                      <option key={p.id} value={p.id}>
                        {t('common.pcNum', { id: p.id })}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn small primary" disabled={busy || !free.some((p) => p.id === id)} onClick={() => link(s, id)}>
                    <Link2 size={14} /> {tr('relay.strangerLink')}
                  </button>
                </>
              )}
              <button type="button" className="btn small" disabled={busy} onClick={() => onAdd(s.ip, s.mac)}>
                <Plus size={14} /> {tr('relay.strangerAdd')}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
