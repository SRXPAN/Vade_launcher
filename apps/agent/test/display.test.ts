import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildAgentConfig, defaultSettings, ERR_DISPLAY_ROLE } from '@vade/protocol';
import { Agent } from '../src/agent';
import { Logger } from '../src/logger';
import { AgentStore } from '../src/store';
import { Sys } from '../src/sys';
import {
  buildKioskLaunchTaskScript,
  buildMonitorPowerScript,
  buildUserKioskLaunchScript,
  DisplayController,
  validateDisplayUrl,
} from '../src/win/display';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-display-test-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function parsePowerShell(script: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const wrapped = `$errs = $null; $t = $null; [System.Management.Automation.Language.Parser]::ParseInput(@'
${script.replace(/'@/g, "' @")}
'@, [ref]$t, [ref]$errs) | Out-Null; $errs.Count`;
    const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
    execFile(
      path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 15_000 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(Number(stdout.trim()));
      },
    );
  });
}

describe('Task 18: DisplayController & display role', () => {
  it('validates kiosk URLs and rejects unsafe schemes or shell characters', () => {
    expect(validateDisplayUrl('http://10.70.4.10:7425/?screen=lobby')).toBe('http://10.70.4.10:7425/?screen=lobby');
    expect(validateDisplayUrl('https://vade.pl/tv?screen=wall-1')).toBe('https://vade.pl/tv?screen=wall-1');
    expect(() => validateDisplayUrl('')).toThrow();
    expect(() => validateDisplayUrl('javascript:alert(1)')).toThrow();
    expect(() => validateDisplayUrl('file:///C:/Windows/win.ini')).toThrow();
    expect(() => validateDisplayUrl('http://10.70.4.10:7425/?q=a"b')).toThrow();
  });

  it('operates cleanly in dry-run (open, reload, power, status) without touching host OS', async () => {
    const log = new Logger(path.join(tmp, 'logs'), false);
    const sys = new Sys(true, log);
    const ctl = new DisplayController({
      sys,
      log,
      getScreenId: () => 'lobby',
      detectBrowser: () => ({ kind: 'edge', exePath: 'C:\\Edge\\msedge.exe' }),
      detectCecClient: async () => null,
    });
    try {
      await ctl.init();
      const openRes = await ctl.open('http://10.70.4.10:7425/?screen=lobby');
      expect(openRes.ok).toBe(true);
      expect(openRes.method).toBe('dry-run');

      const st1 = ctl.status();
      expect(st1).toMatchObject({
        running: true,
        browser: 'edge',
        url: 'http://10.70.4.10:7425/?screen=lobby',
        screenId: 'lobby',
        power: 'on',
        cecAvailable: false,
        watchdogActive: true,
        restartCount: 0,
      });

      const reloadRes = await ctl.reload();
      expect(reloadRes.ok).toBe(true);
      expect(reloadRes.method).toBe('dry-run');

      const offRes = await ctl.power('off');
      expect(offRes.ok).toBe(true);
      expect(offRes.method).toBe('dry-run');
      expect(ctl.status().power).toBe('off');

      const onRes = await ctl.power('on');
      expect(onRes.ok).toBe(true);
      expect(onRes.method).toBe('dry-run');
      expect(ctl.status().power).toBe('on');
    } finally {
      ctl.stop();
    }
  });

  it('watchdog automatically relaunches missing kiosk browser and skips when TV power is off', async () => {
    const log = new Logger(path.join(tmp, 'logs'), false);
    const sys = new Sys(true, log);
    let alive = true;
    const launches: string[] = [];

    const ctl = new DisplayController({
      sys,
      log,
      detectBrowser: () => ({ kind: 'chrome', exePath: 'C:\\Chrome\\chrome.exe' }),
      detectCecClient: async () => null,
      launchBrowser: async (_b, url) => {
        launches.push(url);
        alive = true;
        return { pid: 9000 + launches.length };
      },
      isBrowserRunning: async () => ({ running: alive, pid: alive ? 9000 + launches.length : null }),
    });
    try {
      await ctl.open('http://10.70.4.10:7425/?screen=bar');
      expect(launches).toHaveLength(1);
      expect(ctl.status().restartCount).toBe(0);

      // Process still alive -> watchdog does nothing
      expect(await ctl.checkWatchdog()).toBe(false);
      expect(ctl.status().restartCount).toBe(0);

      // Process crashes -> watchdog relaunches and increments restartCount
      alive = false;
      expect(await ctl.checkWatchdog()).toBe(true);
      expect(launches).toHaveLength(2);
      expect(ctl.status().restartCount).toBe(1);
      expect(ctl.status().running).toBe(true);

      // When TV power is off, watchdog pauses relaunches even if process disappeared
      await ctl.power('off');
      alive = false;
      expect(await ctl.checkWatchdog()).toBe(false);
      expect(launches).toHaveLength(2);
      expect(ctl.status().restartCount).toBe(1);
    } finally {
      ctl.stop();
    }
  });

  it('prefers HDMI-CEC when cec-client succeeds and falls back to monitor signal when CEC fails or is absent', async () => {
    const log = new Logger(path.join(tmp, 'logs'), false);
    const sys = new Sys(false, log);
    const events: string[] = [];

    // 1. CEC present and succeeds
    const cecOkCtl = new DisplayController({
      sys,
      log,
      detectCecClient: async () => 'C:\\Program Files\\Pulse-Eight\\cec-client.exe',
      runCec: async (_exe, state) => {
        events.push(`cec:${state}`);
        return { ok: true, output: 'waiting for input' };
      },
      runMonitorPower: async (state) => {
        events.push(`monitor:${state}`);
        return { ok: true, output: 'ok' };
      },
    });
    const r1 = await cecOkCtl.power('off');
    expect(r1.ok).toBe(true);
    expect(r1.method).toBe('cec');
    expect(cecOkCtl.status().cecAvailable).toBe(true);
    expect(events).toEqual(['cec:off']);

    // 2. CEC present but fails -> falls back to monitor signal
    events.length = 0;
    const cecFailCtl = new DisplayController({
      sys,
      log,
      detectCecClient: async () => 'C:\\Program Files\\Pulse-Eight\\cec-client.exe',
      runCec: async (_exe, state) => {
        events.push(`cec_fail:${state}`);
        return { ok: false, output: 'no adapter attached' };
      },
      runMonitorPower: async (state) => {
        events.push(`monitor:${state}`);
        return { ok: true, output: 'ok' };
      },
    });
    const r2 = await cecFailCtl.power('on');
    expect(r2.ok).toBe(true);
    expect(r2.method).toBe('monitor');
    expect(events).toEqual(['cec_fail:on', 'monitor:on']);

    // 3. No cec-client -> uses monitor signal directly
    events.length = 0;
    const noCecCtl = new DisplayController({
      sys,
      log,
      detectCecClient: async () => null,
      runMonitorPower: async (state) => {
        events.push(`monitor:${state}`);
        return { ok: true, output: 'ok' };
      },
    });
    const r3 = await noCecCtl.power('off');
    expect(r3.ok).toBe(true);
    expect(r3.method).toBe('monitor');
    expect(noCecCtl.status().cecAvailable).toBe(false);
    expect(events).toEqual(['monitor:off']);
  });

  it('generates syntactically valid PowerShell scripts for kiosk launch and monitor power', async () => {
    const s1 = buildUserKioskLaunchScript('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'http://10.70.4.10:7425/?screen=tv-1', true);
    const s2 = buildKioskLaunchTaskScript('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'http://10.70.4.10:7425/?screen=tv-1', false);
    const s3 = buildMonitorPowerScript('on');
    const s4 = buildMonitorPowerScript('off');

    expect(s1).toContain('--kiosk');
    expect(s2).toContain('S-1-5-32-545');
    expect(s2).toContain('conhost.exe');
    expect(await parsePowerShell(s1)).toBe(0);
    expect(await parsePowerShell(s2)).toBe(0);
    expect(await parsePowerShell(s3)).toBe(0);
    expect(await parsePowerShell(s4)).toBe(0);
  }, 25_000);

  it('disables occupancy detector and night Steam maintenance when Agent runs in display role', async () => {
    const dataDir = path.join(tmp, 'agent-display');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'agent.json'),
      JSON.stringify({
        clubKey: 'test-club-key-0123456789abcdef',
        role: 'display',
        screenId: 'lobby-tv',
        kioskUrl: 'http://10.70.4.10:7425/?screen=lobby-tv',
      }),
    );

    const store = new AgentStore(dataDir);
    const log = new Logger(path.join(dataDir, 'logs'), false);
    const sys = new Sys(true, log);
    const agent = new Agent({
      sys,
      log,
      store,
      dataDir,
      presenceMode: 'off',
      displayDeps: {
        detectBrowser: () => ({ kind: 'edge', exePath: 'C:\\Edge\\msedge.exe' }),
        detectCecClient: async () => null,
      },
    });
    try {
      await agent.init();

      const info = agent.info();
      expect(info.role).toBe('display');
      expect(info.screenId).toBe('lobby-tv');

      const st = agent.status();
      expect(st.role).toBe('display');
      expect(st.screenId).toBe('lobby-tv');
      expect(st.occupancy).toBe('unknown');
      expect(st.occupancyReason).toBe('disabled');
      expect(st.nextRunAt).toBeNull();
      expect(st.display).toMatchObject({
        running: true,
        url: 'http://10.70.4.10:7425/?screen=lobby-tv',
        screenId: 'lobby-tv',
        power: 'on',
      });

      // Gaming maintenance actions are refused with ERR_DISPLAY_ROLE
      await expect(async () => agent.startJob('test')).rejects.toMatchObject({ code: ERR_DISPLAY_ROLE });
      await expect(agent.quickClean('manual')).rejects.toMatchObject({ code: ERR_DISPLAY_ROLE });
      await expect(agent.steamLogin('user', 'pass')).rejects.toMatchObject({ code: ERR_DISPLAY_ROLE });

      // Applying a config still keeps schedule/detector off
      const cfg = buildAgentConfig(defaultSettings('test-club-key-0123456789abcdef'), {
        id: 91,
        ip: '10.70.4.201',
        mac: 'aa:bb:cc:dd:ee:91',
        zone: 'Display',
        role: 'display',
        screenId: 'lobby-tv',
      });
      const res = await agent.applyConfig(cfg);
      expect(res.changed).toBe(true);
      expect(res.nextRunAt).toBeNull();

      // Display commands work in dry-run
      expect((await agent.displayReload()).ok).toBe(true);
      expect((await agent.displayPower('off')).method).toBe('dry-run');
      expect(agent.displayStatus().power).toBe('off');
    } finally {
      await agent.shutdown();
    }
  });
});
