import { isValidIPv4 } from '@vade/protocol';
import type { Logger } from './logger';
import type { Sys } from './sys';

export const FIREWALL_RULE = 'Vade Agent';

/**
 * PowerShell that widens an older "Vade Agent" firewall rule pinned to one admin IP
 * (RemoteAddress 10.70.4.195) to LocalSubnet plus that IP. A rule that already allows
 * LocalSubnet or Any is left alone; a missing rule is reported, never created here.
 */
export function firewallRelaxScript(allowFrom: string[]): string {
  const pins = allowFrom.filter((ip) => isValidIPv4(ip)).map((ip) => `'${ip}'`);
  return [
    `$r = Get-NetFirewallRule -DisplayName '${FIREWALL_RULE}' -ErrorAction SilentlyContinue`,
    `if (-not $r) { 'missing'; exit 0 }`,
    `$have = @($r | Get-NetFirewallAddressFilter | ForEach-Object { $_.RemoteAddress })`,
    `if ($have -contains 'Any' -or $have -contains 'LocalSubnet') { 'ok'; exit 0 }`,
    `$r | Set-NetFirewallRule -RemoteAddress (@('LocalSubnet') + @(${pins.join(', ')}))`,
    `'updated'`,
  ].join('\n');
}

/** Runs once at start when agent.json pins admin IPs. Skipped in dry-run (it changes the system). */
export async function relaxFirewallPin(sys: Sys, log: Logger, allowFrom: string[]): Promise<void> {
  if (allowFrom.length === 0) return;
  const r = await sys.powershell(firewallRelaxScript(allowFrom), { mutating: true, timeoutMs: 30_000 });
  const out = r.stdout.trim().split(/\r?\n/).pop() ?? '';
  if (out === 'updated') log.info('Брандмауер: порт агента тепер відкритий для всієї підмережі ПК (раніше лише для одного IP адмін-ПК)');
  else if (out === 'missing') log.warn(`Брандмауер: правило «${FIREWALL_RULE}» не знайдено — перевстановіть агент, якщо адмін-панель не підключається`);
  else if (r.code !== 0) log.warn(`Брандмауер: не вдалося перевірити правило «${FIREWALL_RULE}»: ${r.stderr.trim().slice(0, 200)}`);
}
