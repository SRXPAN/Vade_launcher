import { Cloud } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RelayStatus } from '../shared/api';
import { api } from './api';
import { useI18n } from './i18n';

/** State of the cloud relay in the network settings: connected or resting, PCs on it, today's usage. */
export function RelayStatusLine() {
  const { t, locale } = useI18n();
  const [s, setS] = useState<RelayStatus | null>(null);

  useEffect(() => {
    let alive = true;
    void api.relayStatus().then((v) => alive && setS(v));
    const off = api.onRelayStatus(setS);
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (!s) return null;
  const state = !s.enabled ? t('relay.stateOff') : s.limited ? t('relay.stateLimited') : s.connected ? t('relay.stateConnected', { count: s.agents }) : t('relay.stateIdle');
  return (
    <div className={`notice ${s.limited ? 'warn' : ''}`} style={{ marginTop: 10 }}>
      <Cloud size={16} />
      <div>
        <div>{state}</div>
        {s.usage && (
          <div className="dim" style={{ marginTop: 2 }}>
            {t('relay.usage', { used: Math.ceil(s.usage.units).toLocaleString(locale), limit: s.usage.limit.toLocaleString(locale) })}
          </div>
        )}
      </div>
    </div>
  );
}
