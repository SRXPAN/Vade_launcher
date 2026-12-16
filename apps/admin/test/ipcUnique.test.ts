import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSiteContentIpcHandlers } from '../src/main/siteContentIpc';
import { IPC } from '../src/shared/api';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.resolve(here, '../src/main/index.ts');

const srcDir = path.resolve(here, '../src');
const mainSrc = fs
  .readdirSync(path.join(srcDir, 'main'))
  .filter((f) => f.endsWith('.ts'))
  .map((f) => fs.readFileSync(path.join(srcDir, 'main', f), 'utf8'))
  .join('\n');
const preloadSrc = fs.readFileSync(path.join(srcDir, 'preload/index.ts'), 'utf8');
const keysOf = (src: string, re: RegExp) => new Set([...src.matchAll(re)].map((m) => m[1]));

describe('IPC wiring', () => {
  const invoked = keysOf(preloadSrc, /ipcRenderer\.invoke\(\s*IPC\.(\w+)/g);
  const subscribed = keysOf(preloadSrc, /subscribe(?:<[^>]*>)?\(\s*IPC\.(\w+)/g);
  // The site content handlers are registered from a map of channels: IPC.x: handler
  const handled = new Set([
    ...keysOf(mainSrc, /ipcMain\.handle\(\s*IPC\.(\w+)/g),
    ...keysOf(fs.readFileSync(path.join(srcDir, 'main/siteContentIpc.ts'), 'utf8'), /\[IPC\.(\w+)\]/g),
  ]);
  const sent = keysOf(mainSrc, /(?:sendToUi|\.send)\(\s*IPC\.(\w+)/g);
  const minus = (a: Set<string>, b: Set<string>) => [...a].filter((x) => !b.has(x));

  it('has a handler in the main process for every call of the preload', () => {
    expect(invoked.size).toBeGreaterThan(80);
    expect(minus(invoked, handled)).toEqual([]);
  });

  it('has no handler nobody can call', () => {
    expect(minus(handled, invoked)).toEqual([]);
  });

  it('sends every event the renderer waits for, and nothing it does not listen to', () => {
    expect(minus(subscribed, sent)).toEqual([]);
    expect(minus(sent, subscribed)).toEqual([]);
  });

  it('has no channel left without a use', () => {
    expect(minus(new Set(Object.keys(IPC)), new Set([...invoked, ...subscribed]))).toEqual([]);
  });

  it('covers the per-screen TV calls', () => {
    for (const key of ['tvForceScene', 'draftState']) {
      expect(invoked, key).toContain(key);
      expect(handled, key).toContain(key);
    }
  });
});

describe('IPC channel uniqueness', () => {
  it('assigns a unique channel string to every IPC key', () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];

    for (const [key, channel] of Object.entries(IPC)) {
      const prev = seen.get(channel);
      if (prev) {
        duplicates.push(`${channel} (${prev}, ${key})`);
      } else {
        seen.set(channel, key);
      }
    }

    expect(duplicates).toEqual([]);
  });

  it('registers every ipcMain.handle channel at most once across main/index.ts and siteContentIpc.ts', () => {
    const src = fs.readFileSync(indexPath, 'utf8');
    const seen = new Map<string, string[]>();
    const re = /ipcMain\.handle\(\s*IPC\.([A-Za-z0-9_]+)\s*,/g;

    for (const match of src.matchAll(re)) {
      const key = match[1] as keyof typeof IPC;
      const channel = IPC[key];
      expect(channel, `Unknown IPC key: IPC.${key}`).toBeTypeOf('string');
      const list = seen.get(channel) ?? [];
      list.push(`index.ts:IPC.${key}`);
      seen.set(channel, list);
    }

    const dummyDeps = {
      requireOwner: () => undefined,
      recordAudit: () => undefined,
      store: {
        get: () => ({}) as never,
        save: (c: never) => c,
        hasLocalFile: () => false,
      },
      publisher: {
        pull: async () => ({ ok: true as const }) as never,
        publish: async () => ({ ok: true as const }) as never,
        listVersions: async () => ({ ok: true as const, versions: [] }) as never,
        rollback: async () => ({ ok: true as const }) as never,
        status: () => ({}) as never,
        ensureBaseline: async () => null,
        checkRemote: async () => ({}) as never,
        markLocalChanged: () => undefined,
        baselinePulledAt: () => null,
      },
    };

    for (const channel of Object.keys(createSiteContentIpcHandlers(dummyDeps))) {
      const list = seen.get(channel) ?? [];
      list.push('siteContentIpc.ts');
      seen.set(channel, list);
    }

    const duplicates = [...seen.entries()]
      .filter(([, sources]) => sources.length > 1)
      .map(([channel, sources]) => `${channel}: ${sources.join(', ')}`);

    expect(duplicates).toEqual([]);
  });
});
