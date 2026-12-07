// Runs the agent locally in DRY-RUN mode on 127.0.0.1:<port> (default 7420) and restarts it on every change.
// Supports optional --port <n>, --data <dir>, --role <gaming|display>, --screen <id> so multiple fake PCs run side-by-side.
// Nothing on this PC is deleted, killed or switched off. The club key is taken from the
// admin app's settings so "npm run dev" + "npm run agent:dev" work together out of the box.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { agentRoot, bundleWatch } from './bundle.mjs';
import { compileShotHelper, SHOT_HELPER_ASSET } from './shotHelper.mjs';

const argv = process.argv.slice(2);
let port = 7420;
let dataSubdir = 'dev-data';
let role = 'gaming';
let screenId = '';
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--port' && argv[i + 1]) port = Number(argv[++i]) || 7420;
  else if (a === '--data' && argv[i + 1]) dataSubdir = argv[++i];
  else if (a === '--role' && (argv[i + 1] === 'display' || argv[i + 1] === 'gaming')) role = argv[++i];
  else if (a === '--screen' && argv[i + 1]) screenId = argv[++i];
}

const dataDir = path.isAbsolute(dataSubdir) ? dataSubdir : path.join(agentRoot, dataSubdir);
const outfile = path.join(agentRoot, `dist-dev-${port}`, 'agent.cjs');
fs.mkdirSync(dataDir, { recursive: true });
// The dev agent is not a single executable, so it looks for the screenshot helper next to its bundle.
try {
  compileShotHelper(path.join(path.dirname(outfile), SHOT_HELPER_ASSET));
} catch (e) {
  console.log(`[agent:dev] screenshot helper not built (${e.message}) — diagnostics screenshots will fail`);
}

const adminSettings = path.join(process.env.APPDATA ?? '', 'Vade Launcher', 'data', 'settings.json');
let clubKey = 'dev-club-key';
try {
  clubKey = JSON.parse(fs.readFileSync(adminSettings, 'utf8')).security.clubKey || clubKey;
  console.log(`[agent:dev] club key from ${adminSettings}`);
} catch {
  console.log('[agent:dev] admin settings not found yet — using "dev-club-key" (start the admin app first, then restart this)');
}
fs.writeFileSync(
  path.join(dataDir, 'agent.json'),
  JSON.stringify(
    {
      clubKey,
      port,
      bind: '127.0.0.1',
      ...(role === 'display' ? { role: 'display' } : {}),
      ...(screenId ? { screenId } : {}),
    },
    null,
    2,
  ),
);

let child = null;
const restart = () => {
  if (child) child.kill();
  const args = [outfile, 'run', '--dry-run', '--data', dataDir, '--port', String(port)];
  if (role === 'display') args.push('--role', 'display');
  if (screenId) args.push('--screen', screenId);
  child = spawn(process.execPath, args, { stdio: 'inherit' });
};
const ctx = await bundleWatch(outfile, () => {
  console.log('[agent:dev] (re)start');
  restart();
});
await ctx.watch();
process.on('SIGINT', () => {
  child?.kill();
  process.exit(0);
});
