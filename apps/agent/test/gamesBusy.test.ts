import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Agent } from '../src/agent';
import * as games from '../src/jobs/games';
import { Logger } from '../src/logger';
import { AgentStore } from '../src/store';
import { Sys } from '../src/sys';

vi.mock('../src/jobs/games', async (real) => ({ ...(await real<object>()), uninstallSteamGame: vi.fn() }));

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-gamesbusy-'))));
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('a PC that installs, moves or removes a game does not look idle', async () => {
  const log = new Logger(path.join(dir, 'logs'), false);
  const agent = new Agent({ sys: new Sys(true, log), log, store: new AgentStore(dir), dataDir: dir, presenceMode: 'off' });
  let during = '';
  vi.mocked(games.uninstallSteamGame).mockImplementation(async () => {
    during = agent.status().state;
    return {} as never;
  });
  await agent.uninstallGame({ appId: 730, libraryPath: 'C:\\x' });
  expect(during).toBe('updating');
  expect(agent.status().state).toBe('idle');
  await agent.shutdown();
});
