import { LoaderCircle, Plus, Radar, RefreshCw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AppSettings, PcRecord } from '@vade/protocol';
import type { NetworkStatus, ScanHost, ScanProgress } from '../shared/api';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { useRole } from './role';
import { Modal, useToast } from './ui';

interface Props {
  pcs: PcRecord[];
  settings: AppSettings;
  onClose: () => void;
  onAdd: (ip: string, mac: string) => void;
  onPcsChanged: (pcs: PcRecord[]) => void;
}

type Row = { host: ScanHost; byIp?: PcRecord; byMac?: PcRecord };

export function ScanDialog({ pcs, settings, onClose, onAdd, onPcsChanged }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const [hosts, setHosts] = useState<ScanHost[] | null>(null);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [net, setNet] = useState<NetworkStatus | null>(null);
  const [applying, setApplying] = useState(false);
  const { requireOwner } = useRole();

  useEffect(() => {
    void api.networkStatus().then(setNet);
  }, []);
  // After a router / provider change the scan covers the network this PC is in now.
  const subnet = net?.changed ? net.lans.map((l) => l.cidr).join(', ') : settings.network.subnet;

  const scan = async () => {
    setScanning(true);
    setError(null);
    setProgress(null);
    const off = api.onScanProgress(setProgress);
    try {
      setHosts(await api.scan());
    } catch (e) {
      setError(errorText(e));
    } finally {
      off();
      setScanning(false);
    }
  };

  useEffect(() => {
    void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows: Row[] = (hosts ?? []).map((host) => ({
    host,
    byIp: pcs.find((p) => p.ip === host.ip),
    byMac: host.mac ? pcs.find((p) => p.mac === host.mac) : undefined,
  }));

  const update = async (pc: PcRecord, patch: Partial<PcRecord>, what: string) => {
    const r = await api.savePc({ ...pc, ...patch }, pc.id);
    if (r.ok) {
      onPcsChanged(r.pcs);
      toast('ok', `${t('common.pcNum', { id: pc.id })}: ${what}`);
    } else toast('error', r.errors.join('\n'));
  };

  const newCount = rows.filter((r) => !r.byIp && !r.byMac && !r.host.self && r.host.mac).length;
  const movedCount = rows.filter((r) => !r.byIp && r.byMac && !r.host.self).length;

  /** Every PC found at a new IP by its MAC, in one go (also swaps two PCs' addresses). */
  const updateAll = () =>
    requireOwner(tr('pcui.scan.updateAllIpBtn', { count: movedCount }), () => {
      void (async () => {
        setApplying(true);
        try {
          const r = await api.relocatePcs(hosts ?? []);
          if (!r.ok) return toast('error', r.error ?? '');
          onPcsChanged(r.pcs);
          toast('ok', tr('pcui.scan.updatedAllToast', { count: r.moves.length }));
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setApplying(false);
        }
      })();
    });

  return (
    <Modal
      wide
      title={tr('pcui.scan.title', { subnet })}
      icon={<Radar size={18} color="var(--accent)" />}
      onClose={onClose}
      footer={
        <>
          <span className="dim" style={{ marginRight: 'auto', fontSize: 13 }}>
            {hosts && !scanning && tr('pcui.scan.summary', { total: hosts.length, newCount })}
          </span>
          {movedCount > 0 && !scanning && (
            <button className="btn" disabled={applying} onClick={updateAll}>
              {applying ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} {tr('pcui.scan.updateAllIpBtn', { count: movedCount })}
            </button>
          )}
          <button className="btn" disabled={scanning} onClick={() => void scan()}>
            <RefreshCw size={15} /> {tr('pcui.scan.rescanBtn')}
          </button>
          <button className="btn primary" onClick={onClose}>
            {t('common.done')}
          </button>
        </>
      }
    >
      <p className="hint" style={{ marginTop: 0 }}>
        {tr('pcui.scan.hint', { port: settings.network.agentPort })}
      </p>
      {error && <div className="errors">{error}</div>}
      {scanning && (
        <div style={{ margin: '14px 0' }}>
          <div className="muted" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <LoaderCircle size={15} className="spin" /> {tr('pcui.scan.scanning')} {progress ? `${progress.done} / ${progress.total}` : ''}
          </div>
          <div className="progress">
            <i style={{ width: progress ? `${(progress.done / progress.total) * 100}%` : '0%' }} />
          </div>
        </div>
      )}
      {hosts && !scanning && (
        <div style={{ maxHeight: 460, overflow: 'auto' }}>
          <table className="scan">
            <thead>
              <tr>
                <th>IP</th>
                <th>MAC</th>
                <th>Ping</th>
                <th>{tr('pcui.scan.colAgent')}</th>
                <th>{tr('pcui.scan.colState')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ host, byIp, byMac }) => {
                let state: ReactNode = <span className="s-running">{tr('pcui.scan.newDevice')}</span>;
                let action: ReactNode = host.mac ? (
                  <button className="btn small" onClick={() => onAdd(host.ip, host.mac!)}>
                    <Plus size={14} /> {tr('pcui.scan.addBtn')}
                  </button>
                ) : null;
                if (host.self) {
                  state = <span className="dim">{tr('pcui.scan.thisAdminPc')}</span>;
                  action = null;
                } else if (byIp) {
                  const macDiffers = !!host.mac && host.mac !== byIp.mac;
                  state = macDiffers ? (
                    <span className="s-error">{tr('pcui.scan.macDiffers', { id: byIp.id })}</span>
                  ) : (
                    <span className="s-ok">{t('common.pcNum', { id: byIp.id })}</span>
                  );
                  action = macDiffers ? (
                    <button className="btn small" onClick={() => void update(byIp, { mac: host.mac! }, tr('pcui.scan.macUpdatedToast', { mac: host.mac! }))}>
                      {tr('pcui.scan.updateMacBtn')}
                    </button>
                  ) : null;
                } else if (byMac) {
                  state = <span className="s-error">{tr('pcui.scan.ipChanged', { id: byMac.id, ip: byMac.ip })}</span>;
                  action = (
                    <button className="btn small" onClick={() => void update(byMac, { ip: host.ip }, tr('pcui.scan.ipUpdatedToast', { ip: host.ip }))}>
                      {tr('pcui.scan.updateIpBtn')}
                    </button>
                  );
                }
                return (
                  <tr key={host.ip}>
                    <td className="mono">{host.ip}</td>
                    <td className="mono">{host.mac ?? <span className="dim">—</span>}</td>
                    <td>{host.alive ? <span className="s-ok">{t('common.yes')}</span> : <span className="dim">{t('common.no')}</span>}</td>
                    <td>{host.agent ? <span className="s-ok">{t('common.yes')}</span> : <span className="dim">{t('common.no')}</span>}</td>
                    <td>{state}</td>
                    <td style={{ textAlign: 'right' }}>{action}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
