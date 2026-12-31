import { LoaderCircle, Network, Radar } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppSettings, PcRecord, PcRuntime } from '@vade/protocol';
import type { NetworkStatus, RelocateResult, ScanProgress } from '../shared/api';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { useRole } from './role';
import { useToast } from './ui';

interface Props {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  /** The cloud relay is set up: PCs of another network may still come online through it */
  relayOn: boolean;
  onPcsChanged: (pcs: PcRecord[]) => void;
  onSettingsSaved: (s: AppSettings) => void;
}

const DISMISS_KEY = 'vade.netBannerDismissed';
/** The relay needs two failed direct attempts first; until then "the PCs are not connected" would be a false alarm. */
const RELAY_WAIT_MS = 45_000;

function readDismissed(): string {
  try {
    return localStorage.getItem(DISMISS_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * Shown on the PCs page when this admin PC left the club subnet from the settings (a new router
 * or provider renumbered the LAN), or most saved PC IPs are outside its network. One click finds
 * the PCs by MAC and moves the settings to the new network. Not shown while PCs are online anyway (cloud relay), and
 * "Hide" is remembered until the network changes again.
 */
export function NetworkBanner({ pcs, runtimes, relayOn, onPcsChanged, onSettingsSaved }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const { requireOwner } = useRole();
  const [status, setStatus] = useState<NetworkStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [result, setResult] = useState<RelocateResult | null>(null);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), RELAY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    void api.networkStatus().then((s) => alive && setStatus(s));
    const off = api.onNetworkStatus(setStatus);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const lan = status?.suggestion ?? status?.lans[0] ?? null;
  // Half of the list outside this PC's network is a renumbered LAN, not one odd PC.
  const outside = !!status && !status.changed && pcs.length > 0 && status.pcsOutside * 2 >= pcs.length;
  if (!status || !lan || (!status.changed && !outside && !result)) return null;
  // The same pair of networks was hidden before: only another change is news.
  const situation = `${status.savedSubnet}|${lan.cidr}`;
  if (dismissed === situation) return null;
  const online = pcs.some((p) => runtimes[p.id]?.link === 'online');
  if (!busy && !result && (online || (relayOn && !waited))) return null;

  const dismiss = () => {
    setDismissed(situation);
    try {
      localStorage.setItem(DISMISS_KEY, situation);
    } catch {
      // hidden until the page is opened again
    }
  };

  const refreshSettings = async () => onSettingsSaved(await api.getSettings());

  const find = () =>
    requireOwner(tr('net.findBtn'), () => {
      void (async () => {
        setBusy(true);
        setResult(null);
        setProgress(null);
        const off = api.onScanProgress(setProgress);
        try {
          const r = await api.relocatePcs();
          if (!r.ok) {
            toast('error', r.error ?? '');
            return;
          }
          setResult(r);
          onPcsChanged(r.pcs);
          await refreshSettings();
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          off();
          setBusy(false);
        }
      })();
    });

  const adopt = () =>
    requireOwner(tr('net.adoptBtn', { cidr: lan.cidr }), () => {
      void api.networkAdopt().then((r) => {
        if (!r.ok || !r.settings) return toast('error', r.error ?? '');
        onSettingsSaved(r.settings);
        toast('ok', tr('net.adoptedToast', { cidr: lan.cidr }));
      });
    });

  const found = result ? result.moves.length + result.unchanged.length + result.blocked.length : 0;
  const ids = (list: number[]) => list.map((id) => t('common.pcNum', { id })).join(', ');

  return (
    <div className={`notice ${status.changed || (result && found === 0) ? 'warn' : ''}`} style={{ margin: '0 0 12px' }}>
      <Network size={16} />
      <div style={{ flex: 1, minWidth: 0 }}>
        {(status.changed || outside) && (
          <>
            <strong>{tr(status.changed ? 'net.changedTitle' : 'net.outsideTitle')}</strong>
            <div style={{ marginTop: 2 }}>
              {status.changed
                ? tr('net.changedBody', { saved: status.savedSubnet, ip: lan.ip, cidr: lan.cidr })
                : tr('net.outsideBody', { cidr: lan.cidr, count: status.pcsOutside })}
            </div>
          </>
        )}
        {busy && (
          <div style={{ marginTop: 8 }}>
            <div className="muted" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
              <LoaderCircle size={14} className="spin" /> {tr('net.searching', { cidr: lan.cidr })} {progress ? `${progress.done} / ${progress.total}` : ''}
            </div>
            <div className="progress">
              <i style={{ width: progress ? `${(progress.done / progress.total) * 100}%` : '0%' }} />
            </div>
          </div>
        )}
        {result && !busy && (
          <div style={{ marginTop: 8 }}>
            {found === 0 ? (
              tr('net.resultNone', { cidr: result.scanned.join(', ') || lan.cidr, devices: result.devices })
            ) : (
              <>
                <div>{tr('net.resultFound', { found, total: pcs.length, moved: result.moves.length })}</div>
                {result.notFound.length > 0 && <div className="dim">{tr('net.resultNotFound', { ids: ids(result.notFound) })}</div>}
                {result.blocked.length > 0 && (
                  <div className="dim">
                    {tr('net.resultBlocked', { list: result.blocked.map((b) => `${t('common.pcNum', { id: b.id })} → ${b.to}`).join(', ') })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button className="btn small primary" disabled={busy} onClick={find}>
            <Radar size={14} /> {tr('net.findBtn')}
          </button>
          {status.changed && (
            <button className="btn small" disabled={busy} onClick={adopt}>
              {tr('net.adoptBtn', { cidr: lan.cidr })}
            </button>
          )}
          <button className="btn small ghost" disabled={busy} onClick={dismiss}>
            {tr('net.dismiss')}
          </button>
        </div>
      </div>
    </div>
  );
}
