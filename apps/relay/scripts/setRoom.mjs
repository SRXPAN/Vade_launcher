// Allows this club on the relay: node scripts/setRoom.mjs [settings.json] (run it again after changing the club key).
// Reads the club key of the installed admin app, sends Cloudflare only the room name (a one-way hash of the key)
// as the secret RELAY_ROOMS and prints neither. The settings file is only read.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const relayRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const settings = process.argv[2] ?? path.join(process.env.APPDATA ?? '', 'Vade Launcher', 'data', 'settings.json');

const clubKey = JSON.parse(fs.readFileSync(settings, 'utf8')).security?.clubKey;
if (typeof clubKey !== 'string' || !clubKey) throw new Error('No club key in the settings file');

const out = await build({
  entryPoints: [path.join(relayRoot, '../../packages/protocol/src/auth.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { relayRoom } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].contents).toString('base64')}`);

const r = spawnSync('npx --yes wrangler@4 secret put RELAY_ROOMS', {
  cwd: relayRoot,
  shell: true,
  input: relayRoom(clubKey),
  stdio: ['pipe', 'inherit', 'inherit'],
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
});
process.exit(r.status ?? 1);
