import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type {
  DisplayActionResult,
  DisplayPowerMethod,
  DisplayPowerState,
  DisplayStatusResult,
} from '@vade/protocol';
import type { Logger } from '../logger';
import type { Sys } from '../sys';
import { errMsg } from '../util';

export const DISPLAY_TASK_PATH = '\\VadeAgent\\';
export const DISPLAY_LAUNCH_TASK_NAME = 'VadeAgent Display Kiosk';
export const DISPLAY_POWER_TASK_NAME = 'VadeAgent Display Power';
export const DEFAULT_WATCHDOG_MS = 15_000;
const USERS_SID = 'S-1-5-32-545';

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const CEC_CANDIDATES = [
  'C:\\Program Files (x86)\\Pulse-Eight\\USB-CEC Adapter\\cec-client.exe',
  'C:\\Program Files\\Pulse-Eight\\USB-CEC Adapter\\cec-client.exe',
  'C:\\Program Files (x86)\\libCEC\\cec-client.exe',
  'C:\\Program Files\\libCEC\\cec-client.exe',
];

const psQuote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

export interface DetectedBrowser {
  kind: 'edge' | 'chrome';
  exePath: string;
}

/** Validates a TV kiosk URL (HTTP/HTTPS only, no whitespace/quotes/control chars). */
export function validateDisplayUrl(raw: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > 1024) {
    throw new Error('Некоректний URL для кіоску');
  }
  if (/[\s"'`<>\\]/.test(trimmed)) {
    throw new Error('URL кіоску містить недопустимі символи');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Некоректний URL для кіоску');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL кіоску має починатися з http:// або https://');
  }
  return parsed.toString();
}

export function detectBrowserExe(existsSync: (p: string) => boolean = fs.existsSync): DetectedBrowser | null {
  for (const p of EDGE_CANDIDATES) {
    if (existsSync(p)) return { kind: 'edge', exePath: p };
  }
  for (const p of CHROME_CANDIDATES) {
    if (existsSync(p)) return { kind: 'chrome', exePath: p };
  }
  return null;
}

export function findCecClientOnDisk(existsSync: (p: string) => boolean = fs.existsSync): string | null {
  for (const p of CEC_CANDIDATES) {
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * PowerShell script run inside the interactive user session (or launched via Task Scheduler from Session 0)
 * to start Edge/Chrome in --kiosk mode with an isolated profile folder under %LOCALAPPDATA%.
 */
export function buildUserKioskLaunchScript(browserExe: string, url: string, closeExisting = false): string {
  return `$ErrorActionPreference = 'Stop'
$exe = ${psQuote(browserExe)}
$url = ${psQuote(url)}
$profileDir = Join-Path $env:LOCALAPPDATA 'VadeAgent\\kiosk-profile'
if (-not (Test-Path $profileDir)) { New-Item -ItemType Directory -Path $profileDir -Force | Out-Null }
${closeExisting ? `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*VadeAgent*kiosk-profile*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }` : ''}
$argList = @('--kiosk', $url, ('--user-data-dir=' + $profileDir), '--no-first-run', '--no-default-browser-check', '--disable-infobars', '--disable-session-crashed-bubble', '--autoplay-policy=no-user-gesture-required')
Start-Process -FilePath $exe -ArgumentList $argList | Out-Null
`;
}

/**
 * Task Scheduler wrapper run as SYSTEM in Session 0 to spawn the kiosk browser inside the interactive Users session.
 * Mirrors the conhost --headless + GroupId S-1-5-32-545 pattern used by PresenceReporter.
 */
export function buildKioskLaunchTaskScript(
  browserExe: string,
  url: string,
  closeExisting = false,
  taskName = DISPLAY_LAUNCH_TASK_NAME,
): string {
  const inner = buildUserKioskLaunchScript(browserExe, url, closeExisting);
  const encoded = Buffer.from(inner, 'utf16le').toString('base64');
  return `$ErrorActionPreference = 'Stop'
$ps = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
$arguments = '--headless "' + $ps + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' + ${psQuote(encoded)}
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\\conhost.exe') -Argument $arguments
$principal = New-ScheduledTaskPrincipal -GroupId '${USERS_SID}' -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskPath '${DISPLAY_TASK_PATH}' -TaskName ${psQuote(taskName)} -Action $action -Principal $principal -Settings $settings -Force | Out-Null
try { Start-ScheduledTask -TaskPath '${DISPLAY_TASK_PATH}' -TaskName ${psQuote(taskName)} } catch {}
Start-Sleep -Milliseconds 500
Unregister-ScheduledTask -TaskPath '${DISPLAY_TASK_PATH}' -TaskName ${psQuote(taskName)} -Confirm:$false -ErrorAction SilentlyContinue
`;
}

/**
 * PowerShell script for monitor DPMS standby / wake inside the interactive user session (fallback when no HDMI-CEC).
 */
export function buildMonitorPowerScript(state: DisplayPowerState): string {
  if (state === 'off') {
    return `$ErrorActionPreference = 'Stop'
$native = '
[DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
'
Add-Type -Namespace VadeDisplay -Name MonitorOff -MemberDefinition $native -ErrorAction SilentlyContinue
[void][VadeDisplay.MonitorOff]::SendMessageW([IntPtr]0xFFFF, 0x0112, [IntPtr]0xF170, [IntPtr]2)
`;
  }
  return `$ErrorActionPreference = 'Stop'
$native = '
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
[DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
'
Add-Type -Namespace VadeDisplay -Name MonitorOn -MemberDefinition $native -ErrorAction SilentlyContinue
[void][VadeDisplay.MonitorOn]::SetThreadExecutionState(0x80000003)
[VadeDisplay.MonitorOn]::mouse_event(0x0001, 0, 0, 0, [UIntPtr]::Zero)
[void][VadeDisplay.MonitorOn]::SendMessageW([IntPtr]0xFFFF, 0x0112, [IntPtr]0xF170, [IntPtr](-1))
`;
}

function buildUserTaskRunnerScript(innerScript: string, taskName: string): string {
  const encoded = Buffer.from(innerScript, 'utf16le').toString('base64');
  return `$ErrorActionPreference = 'Stop'
$ps = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
$arguments = '--headless "' + $ps + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' + ${psQuote(encoded)}
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\\conhost.exe') -Argument $arguments
$principal = New-ScheduledTaskPrincipal -GroupId '${USERS_SID}' -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskPath '${DISPLAY_TASK_PATH}' -TaskName ${psQuote(taskName)} -Action $action -Principal $principal -Settings $settings -Force | Out-Null
try { Start-ScheduledTask -TaskPath '${DISPLAY_TASK_PATH}' -TaskName ${psQuote(taskName)} } catch {}
Start-Sleep -Milliseconds 600
Unregister-ScheduledTask -TaskPath '${DISPLAY_TASK_PATH}' -TaskName ${psQuote(taskName)} -Confirm:$false -ErrorAction SilentlyContinue
`;
}

function isRunningAsSystem(): boolean {
  return process.env.USERNAME?.toUpperCase() === 'SYSTEM' || !!process.env.USERPROFILE?.toLowerCase().includes('system32');
}

export interface DisplayControllerDeps {
  sys: Sys;
  log: Logger;
  getScreenId?: () => string | undefined;
  onChange?: () => void;
  watchdogIntervalMs?: number;
  /** Optional injectable hooks for unit testing CEC / monitor fallback / watchdog without touching the host OS. */
  detectBrowser?: () => DetectedBrowser | null;
  detectCecClient?: () => Promise<string | null>;
  launchBrowser?: (browser: DetectedBrowser, url: string, closeExisting: boolean) => Promise<{ pid: number | null }>;
  isBrowserRunning?: (browser: DetectedBrowser) => Promise<{ running: boolean; pid: number | null }>;
  runCec?: (cecExe: string, state: DisplayPowerState) => Promise<{ ok: boolean; output: string }>;
  runMonitorPower?: (state: DisplayPowerState) => Promise<{ ok: boolean; output: string }>;
}

/**
 * Controls a TV kiosk browser (`Edge`/`Chrome --kiosk`), monitors it with a watchdog timer,
 * and toggles TV power via `cec-client` (libCEC) with Windows monitor signal fallback.
 */
export class DisplayController {
  private desiredUrl: string | null = null;
  private desiredRunning = false;
  private running = false;
  private browserKind: 'edge' | 'chrome' | null = null;
  private pid: number | null = null;
  private powerState: 'on' | 'off' | 'unknown' = 'unknown';
  private cecAvailable = false;
  private restartCount = 0;
  private lastLaunchAt: string | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private watchdogBusy = false;
  private cecProbed = false;
  private cachedCecPath: string | null = null;

  constructor(private readonly d: DisplayControllerDeps) {}

  async init(): Promise<void> {
    await this.probeCecPath();
    this.d.onChange?.();
  }

  private async probeCecPath(): Promise<string | null> {
    if (this.cecProbed) return this.cachedCecPath;
    this.cecProbed = true;
    if (this.d.detectCecClient) {
      this.cachedCecPath = await this.d.detectCecClient();
    } else {
      let found = findCecClientOnDisk();
      if (!found && !this.d.sys.dryRun) {
        const whereRes = await this.d.sys.exec('where.exe', ['cec-client.exe'], 5_000).catch(() => ({ code: 1, stdout: '', stderr: '' }));
        if (whereRes.code === 0) {
          const line = whereRes.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
          if (line && fs.existsSync(line)) found = line;
        }
      }
      this.cachedCecPath = found;
    }
    this.cecAvailable = Boolean(this.cachedCecPath);
    return this.cachedCecPath;
  }

  private resolveBrowser(): DetectedBrowser {
    const found = this.d.detectBrowser ? this.d.detectBrowser() : detectBrowserExe();
    if (found) return found;
    if (this.d.sys.dryRun) {
      return { kind: 'edge', exePath: EDGE_CANDIDATES[0] };
    }
    throw new Error('На ПК не знайдено Microsoft Edge або Google Chrome');
  }

  private startWatchdog(): void {
    if (this.watchdogTimer) return;
    const ms = Math.max(50, this.d.watchdogIntervalMs ?? DEFAULT_WATCHDOG_MS);
    this.watchdogTimer = setInterval(() => {
      void this.checkWatchdog();
    }, ms);
    this.watchdogTimer.unref();
  }

  stop(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  status(): DisplayStatusResult {
    return {
      running: this.running,
      browser: this.browserKind,
      pid: this.pid,
      url: this.desiredUrl,
      ...(this.d.getScreenId?.() ? { screenId: this.d.getScreenId() } : {}),
      power: this.powerState,
      cecAvailable: this.cecAvailable,
      watchdogActive: this.watchdogTimer !== null,
      restartCount: this.restartCount,
      lastLaunchAt: this.lastLaunchAt,
    };
  }

  private async execLaunch(browser: DetectedBrowser, url: string, closeExisting: boolean): Promise<{ pid: number | null }> {
    if (this.d.launchBrowser) {
      return this.d.launchBrowser(browser, url, closeExisting);
    }
    if (this.d.sys.dryRun) {
      return { pid: 42000 };
    }
    const script = isRunningAsSystem()
      ? buildKioskLaunchTaskScript(browser.exePath, url, closeExisting)
      : buildUserKioskLaunchScript(browser.exePath, url, closeExisting);
    const res = await this.d.sys.powershell(script, { mutating: true, timeoutMs: 15_000 });
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || `Не вдалося запустити браузер (код ${res.code})`);
    }
    const check = await this.execIsBrowserRunning(browser);
    return { pid: check.pid };
  }

  private async execIsBrowserRunning(browser: DetectedBrowser): Promise<{ running: boolean; pid: number | null }> {
    if (this.d.isBrowserRunning) {
      return this.d.isBrowserRunning(browser);
    }
    if (this.d.sys.dryRun) {
      return { running: this.running, pid: this.pid };
    }
    const ps = `$p = Get-CimInstance Win32_Process -Filter "Name='${browser.kind === 'edge' ? 'msedge.exe' : 'chrome.exe'}'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*VadeAgent*kiosk-profile*' } | Select-Object -First 1
if ($p) { Write-Output $p.ProcessId }`;
    const r = await this.d.sys.powershell(ps, { mutating: false, timeoutMs: 8_000 });
    if (r.code !== 0) return { running: false, pid: null };
    const pid = Number(r.stdout.trim());
    return Number.isInteger(pid) && pid > 0 ? { running: true, pid } : { running: false, pid: null };
  }

  private async execCec(cecExe: string, state: DisplayPowerState): Promise<{ ok: boolean; output: string }> {
    if (this.d.runCec) {
      return this.d.runCec(cecExe, state);
    }
    const cmd = state === 'on' ? 'on 0\n' : 'standby 0\n';
    return new Promise((resolve) => {
      const child = spawn(cecExe, ['-s', '-d', '1'], { windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill();
        resolve({ ok: false, output: 'cec-client timeout' });
      }, 10_000);
      child.stdout.on('data', (b: Buffer) => {
        out += b.toString('utf8');
      });
      child.stderr.on('data', (b: Buffer) => {
        err += b.toString('utf8');
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ ok: false, output: errMsg(e) });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ ok: code === 0, output: (out || err || `code ${code ?? -1}`).trim() });
      });
      child.stdin.write(cmd);
      child.stdin.end();
    });
  }

  private async execMonitorPower(state: DisplayPowerState): Promise<{ ok: boolean; output: string }> {
    if (this.d.runMonitorPower) {
      return this.d.runMonitorPower(state);
    }
    const inner = buildMonitorPowerScript(state);
    const script = isRunningAsSystem() ? buildUserTaskRunnerScript(inner, DISPLAY_POWER_TASK_NAME) : inner;
    const r = await this.d.sys.powershell(script, { mutating: true, timeoutMs: 12_000 });
    return {
      ok: r.code === 0,
      output: r.code === 0 ? `monitor_${state}_ok` : r.stderr.trim() || `код ${r.code}`,
    };
  }

  async open(rawUrl: string): Promise<DisplayActionResult> {
    const url = validateDisplayUrl(rawUrl);
    const browser = this.resolveBrowser();
    await this.probeCecPath();

    const closeExisting = Boolean(this.desiredUrl && this.running);
    this.desiredUrl = url;
    this.desiredRunning = true;
    this.powerState = 'on';

    const { pid } = await this.execLaunch(browser, url, closeExisting);
    this.running = true;
    this.browserKind = browser.kind;
    this.pid = pid;
    this.lastLaunchAt = new Date().toISOString();
    this.startWatchdog();
    this.d.onChange?.();

    const method: DisplayPowerMethod = this.d.sys.dryRun && !this.d.launchBrowser ? 'dry-run' : 'none';
    const message =
      method === 'dry-run'
        ? `[dry-run] Кіоск (${browser.kind}) відкрито: ${url}`
        : `Кіоск (${browser.kind}) відкрито: ${url}`;
    this.d.log.info(message);
    return { ok: true, method, message };
  }

  async reload(): Promise<DisplayActionResult> {
    if (!this.desiredUrl) {
      throw new Error('URL кіоску ще не задано — спочатку відкрийте кіоск');
    }
    const browser = this.resolveBrowser();
    const { pid } = await this.execLaunch(browser, this.desiredUrl, true);
    this.running = true;
    this.desiredRunning = true;
    this.browserKind = browser.kind;
    this.pid = pid;
    this.lastLaunchAt = new Date().toISOString();
    this.startWatchdog();
    this.d.onChange?.();

    const method: DisplayPowerMethod = this.d.sys.dryRun && !this.d.launchBrowser ? 'dry-run' : 'none';
    const message =
      method === 'dry-run'
        ? `[dry-run] Кіоск перезавантажено: ${this.desiredUrl}`
        : `Кіоск перезавантажено: ${this.desiredUrl}`;
    this.d.log.info(message);
    return { ok: true, method, message };
  }

  async power(state: DisplayPowerState): Promise<DisplayActionResult> {
    const cecExe = await this.probeCecPath();
    this.powerState = state;
    const isDryRunSimulated = this.d.sys.dryRun && !this.d.runCec && !this.d.runMonitorPower;

    if (isDryRunSimulated) {
      const hint = cecExe ? 'HDMI-CEC (cec-client)' : 'сигнал монітора';
      const message = `[dry-run] Живлення TV -> ${state === 'on' ? 'УВІМК' : 'ВИМК'} (використав би ${hint})`;
      this.d.log.info(message);
      this.d.onChange?.();
      return { ok: true, method: 'dry-run', message };
    }

    if (cecExe) {
      const cecRes = await this.execCec(cecExe, state);
      if (cecRes.ok) {
        const message = `Живлення TV (${state === 'on' ? 'увімкнено' : 'вимкнено'}) через HDMI-CEC (cec-client)`;
        this.d.log.info(message);
        this.d.onChange?.();
        return { ok: true, method: 'cec', message };
      }
      this.d.log.warn(`cec-client не спрацював (${cecRes.output}) — переходимо на сигнал монітора`);
    }

    const monRes = await this.execMonitorPower(state);
    this.d.onChange?.();
    if (monRes.ok) {
      const message = `Живлення TV (${state === 'on' ? 'увімкнено' : 'вимкнено'}) через сигнал монітора`;
      this.d.log.info(message);
      return { ok: true, method: 'monitor', message };
    }
    const errMessage = `Не вдалося змінити живлення монітора: ${monRes.output}`;
    this.d.log.error(errMessage);
    return { ok: false, method: 'monitor', message: errMessage };
  }

  /** Checks kiosk browser liveness and restarts it automatically if it closed unexpectedly. */
  async checkWatchdog(): Promise<boolean> {
    if (this.watchdogBusy || !this.desiredRunning || !this.desiredUrl || this.powerState === 'off') {
      return false;
    }
    this.watchdogBusy = true;
    try {
      const browser = this.resolveBrowser();
      const probe = await this.execIsBrowserRunning(browser);
      if (probe.running) {
        if (probe.pid !== this.pid || !this.running) {
          this.running = true;
          this.pid = probe.pid;
          this.d.onChange?.();
        }
        return false;
      }

      this.restartCount += 1;
      this.d.log.warn(`Вочдог дисплея: браузер кіоску зник — перезапуск (#${this.restartCount})`);
      const { pid } = await this.execLaunch(browser, this.desiredUrl, false);
      this.running = true;
      this.browserKind = browser.kind;
      this.pid = pid;
      this.lastLaunchAt = new Date().toISOString();
      this.d.onChange?.();
      return true;
    } catch (e) {
      this.d.log.error(`Вочдог дисплея: помилка перезапуску: ${errMsg(e)}`);
      return false;
    } finally {
      this.watchdogBusy = false;
    }
  }
}
