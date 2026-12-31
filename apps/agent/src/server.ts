import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ipInCidr,
  lanInterfaces,
  type LanInterface,
  CLOSE_AUTH_FAILED,
  CLOSE_AUTH_TIMEOUT,
  CLOSE_NOT_ALLOWED,
  CLOSE_NOT_CONFIGURED,
  CLOSE_PROTOCOL,
  PROTOCOL_VERSION,
  type AgentStatus,
  type AgentToAdmin,
  type LogLine,
  type CommandName,
  type EventName,
  type Events,
  type MsgAuth,
  type MsgRequest,
  type PowerAction,
  type RestartLauncherApp,
} from '@vade/protocol';
import { agentProof, authMac, newNonce, safeEqual, sessionKey, unseal } from '@vade/protocol/auth';
import type { VirtualSocket } from '@vade/protocol/node';
import type { Agent } from './agent';
import { AgentError, errMsg } from './util';

const AUTH_TIMEOUT_MS = 5000;
const HEARTBEAT_MS = 15_000;
/** Through the cloud relay every frame counts: at most one status per 30 s, or per 5 s while a job runs. */
const RELAY_STATUS_MS = 30_000;
const RELAY_JOB_STATUS_MS = 5000;
const POWER_ACTIONS: PowerAction[] = ['sleep', 'hibernate', 'shutdown', 'restart'];

export interface ServerOptions {
  port: number;
  bind: string;
  clubKey: string;
  /** Extra admin addresses outside this PC's subnet (a routed office network). */
  allowFrom: string[];
  /** This PC's subnets right now; injectable for tests. */
  localLans?: () => LanInterface[];
  /** Tests shorten the status intervals of relay clients. */
  relayStatusMs?: { idle: number; job: number };
}

/**
 * Who may open a connection (the club key handshake follows anyway): anyone when allowFrom is
 * empty; otherwise loopback, the listed addresses and every PC of this PC's own subnet.
 * The subnet is read live, so a new router / provider (10.70.4.x -> 10.70.2.x) never locks the
 * admin out the way a pinned admin IP did.
 */
export function peerAllowed(ip: string, allowFrom: string[], lans: LanInterface[]): boolean {
  if (allowFrom.length === 0 || ip === '127.0.0.1' || allowFrom.includes(ip)) return true;
  return lans.some((l) => ipInCidr(ip, l.cidr));
}

interface Client {
  ws: WebSocket | VirtualSocket;
  /** Set for a client that came through the cloud relay */
  relay: RelayGate | null;
  ip: string;
  authed: boolean;
  alive: boolean;
  sessKey: Buffer | null;
}

/** Holds back status frames of a relay client; the last one is always sent. */
interface RelayGate {
  sock: VirtualSocket;
  sentAt: number;
  sentJob: boolean;
  next: AgentStatus | null;
  timer: NodeJS.Timeout | null;
}

function cleanIp(addr: string | undefined): string {
  return (addr ?? '').replace(/^::ffff:/, '');
}

/** WebSocket server the admin app connects to. Every command requires the club key handshake. */
export class AgentServer {
  private wss: WebSocketServer | null = null;
  private readonly clients = new Set<Client>();
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(
    private readonly agent: Agent,
    private readonly opts: ServerOptions,
  ) {
    agent.on('status', (s) => this.broadcast('status', s));
    agent.on('log', (l) => this.broadcast('log', l));
    agent.on('power.pending', (p) => this.broadcast('power.pending', p));
  }

  get port(): number {
    const addr = this.wss?.address();
    return addr && typeof addr === 'object' ? addr.port : this.opts.port;
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ port: this.opts.port, host: this.opts.bind, maxPayload: 8 * 1024 * 1024 });
      wss.once('error', reject);
      wss.once('listening', () => {
        wss.off('error', reject);
        wss.on('error', (e) => this.agent.log.error(`WebSocket: ${e.message}`));
        resolve();
      });
      wss.on('connection', (ws, req) => this.onConnection(ws, req));
      this.wss = wss;
      this.heartbeat = setInterval(() => {
        for (const c of this.clients) {
          if (!c.alive) {
            c.ws.terminate();
            continue;
          }
          c.alive = false;
          c.ws.ping();
        }
      }, HEARTBEAT_MS);
    });
  }

  close(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const c of this.clients) c.ws.terminate();
    return new Promise((resolve) => (this.wss ? this.wss.close(() => resolve()) : resolve()));
  }

  private send(ws: Client['ws'], msg: AgentToAdmin): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  broadcast<E extends EventName>(ev: E, data: Events[E]): void {
    const frame = JSON.stringify({ t: 'evt', ev, data });
    for (const c of this.clients) {
      if (!c.authed || c.ws.readyState !== c.ws.OPEN) continue;
      if (!c.relay || ev === 'power.pending') c.ws.send(frame);
      else if (ev === 'status') this.relayStatus(c.relay, data as AgentStatus);
      else if (['warn', 'error'].includes((data as LogLine).level)) c.relay.sock.sendLow(frame);
    }
  }

  private relayStatus(g: RelayGate, s: AgentStatus): void {
    g.next = s;
    if (g.timer) clearTimeout(g.timer);
    const every = this.opts.relayStatusMs ?? { idle: RELAY_STATUS_MS, job: RELAY_JOB_STATUS_MS };
    // The end of a job is news too, so the short interval applies to the first status after it.
    const wait = g.sentAt + (s.job || g.sentJob ? every.job : every.idle) - Date.now();
    const flush = () => {
      g.timer = null;
      if (!g.next) return;
      g.sentAt = Date.now();
      g.sentJob = !!g.next.job;
      g.sock.sendLow(JSON.stringify({ t: 'evt', ev: 'status', data: g.next }));
      g.next = null;
    };
    if (wait <= 0) flush();
    else g.timer = setTimeout(flush, wait);
  }

  /** A channel of the cloud relay. No peer address to check, but the club key handshake is the same. */
  attachVirtual(sock: VirtualSocket): void {
    this.accept(sock, 'relay', { sock, sentAt: Date.now(), sentJob: false, next: null, timer: null });
  }

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    const ip = cleanIp(req.socket.remoteAddress);
    const { allowFrom } = this.opts;
    const lans = allowFrom.length > 0 ? (this.opts.localLans ?? (() => lanInterfaces(os.networkInterfaces())))() : [];
    if (!peerAllowed(ip, allowFrom, lans)) {
      this.agent.log.warn(`Відхилено з'єднання з ${ip}: не з підмережі цього ПК і не в allowFrom`);
      ws.close(CLOSE_NOT_ALLOWED, 'not allowed');
      return;
    }
    this.accept(ws, ip, null);
  }

  private accept(ws: Client['ws'], ip: string, relay: RelayGate | null): void {
    const { clubKey } = this.opts;
    const client: Client = { ws, relay, ip, authed: false, alive: true, sessKey: null };
    this.clients.add(client);
    const nonce = newNonce();
    const authTimer = setTimeout(() => ws.close(CLOSE_AUTH_TIMEOUT, 'auth timeout'), AUTH_TIMEOUT_MS);

    // ws and VirtualSocket have the same events, but TypeScript cannot call `on` of the union.
    const sock = ws as WebSocket;
    sock.on('pong', () => (client.alive = true));
    sock.on('close', () => {
      clearTimeout(authTimer);
      if (relay?.timer) clearTimeout(relay.timer);
      this.clients.delete(client);
    });
    sock.on('error', () => undefined);
    sock.on('message', (raw) => {
      let msg: MsgAuth | MsgRequest;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        ws.close(CLOSE_PROTOCOL, 'bad json');
        return;
      }
      if (!client.authed) {
        clearTimeout(authTimer);
        if (msg.t !== 'auth' || typeof msg.nonce !== 'string' || typeof msg.mac !== 'string') {
          ws.close(CLOSE_PROTOCOL, 'auth expected');
          return;
        }
        if (!clubKey) {
          ws.close(CLOSE_NOT_CONFIGURED, 'agent has no club key');
          return;
        }
        if (!safeEqual(msg.mac, authMac(clubKey, nonce, msg.nonce))) {
          this.agent.log.warn(`Невдала автентифікація з ${ip} (невірний ключ клубу)`);
          ws.close(CLOSE_AUTH_FAILED, 'auth failed');
          return;
        }
        client.authed = true;
        client.sessKey = sessionKey(clubKey, nonce, msg.nonce);
        this.send(ws, { t: 'hello', proof: agentProof(clubKey, nonce, msg.nonce), info: this.agent.info(), status: this.agent.status() });
        return;
      }
      if (msg.t !== 'req' || typeof msg.id !== 'string' || typeof msg.cmd !== 'string') return;
      void this.dispatch(client, msg);
    });

    this.send(ws, { t: 'challenge', nonce, protocol: PROTOCOL_VERSION });
  }

  private async dispatch(client: Client, req: MsgRequest): Promise<void> {
    try {
      const result = await this.handle(client, req.cmd, (req.args ?? {}) as Record<string, unknown>);
      this.send(client.ws, { t: 'res', id: req.id, ok: true, result });
    } catch (e) {
      const code = e instanceof AgentError ? e.code : undefined;
      this.send(client.ws, { t: 'res', id: req.id, ok: false, error: errMsg(e), ...(code ? { code } : {}) });
    }
  }

  private async handle(client: Client, cmd: CommandName, args: Record<string, unknown>): Promise<unknown> {
    const a = this.agent;
    switch (cmd) {
      case 'status.get':
        return a.status();
      case 'config.apply':
        return a.applyConfig(args as never);
      case 'job.start': {
        const mode = args.mode;
        if (mode !== 'test' && mode !== 'manual' && mode !== 'scheduled') throw new Error('mode');
        return { jobId: a.startJob(mode, args.force === true) };
      }
      case 'job.cancel':
        return { cancelled: a.cancelJob() };
      case 'power': {
        const action = args.action as PowerAction;
        if (!POWER_ACTIONS.includes(action)) throw new Error('action');
        return a.power(action, Number(args.delaySec) || 0);
      }
      case 'power.cancel':
        return { cancelled: a.cancelPower() };
      case 'steam.login': {
        if (!client.sessKey) throw new Error('no session');
        const password = unseal(client.sessKey, args.password as never);
        const guard = typeof args.guardCode === 'string' && args.guardCode.trim() ? args.guardCode.trim() : undefined;
        return a.steamLogin(String(args.user ?? ''), password, guard);
      }
      case 'log.history':
        return a.log.history(Number(args.limit) || 300);
      case 'session.clean':
        return a.quickClean('manual', args.force === true);
      case 'agent.selfUpdate':
        return a.selfUpdate({ url: String(args.url ?? ''), sha256: String(args.sha256 ?? ''), version: String(args.version ?? '') });
      case 'time.sync':
        return a.syncTime();
      case 'wol.send':
        return a.sendWol(String(args.mac ?? ''));
      case 'games.list':
        return a.listGames();
      case 'games.libraries':
        return a.listLibraries();
      case 'games.uninstall':
        return a.uninstallGame({ appId: Number(args.appId), libraryPath: String(args.libraryPath ?? '') });
      case 'games.install':
        return a.installGame({
          appId: Number(args.appId),
          libraryPath: typeof args.libraryPath === 'string' && args.libraryPath ? args.libraryPath : undefined,
        });
      case 'games.move':
        return a.moveGame({
          appId: Number(args.appId),
          fromLibrary: String(args.fromLibrary ?? ''),
          toLibrary: String(args.toLibrary ?? ''),
          force: args.force === true,
        });
      case 'diag.processes':
        return a.diagProcesses();
      case 'diag.killProcess':
        return a.diagKillProcess(Number(args.pid));
      case 'diag.restartExplorer':
        return a.diagRestartExplorer();
      case 'diag.screenshot':
        return a.diagScreenshot();
      case 'diag.bundle':
        return a.diagBundle();
      case 'diag.notify':
        return a.diagNotify({
          title: typeof args.title === 'string' ? args.title : '',
          message: typeof args.message === 'string' ? args.message : '',
          timeoutSec: args.timeoutSec === undefined ? undefined : Number(args.timeoutSec),
        });
      case 'diag.restoreRefreshRate':
        return a.diagRestoreRefreshRate(Number(args.targetHz));
      case 'diag.restartLauncher':
        return a.diagRestartLauncher({ app: String(args.app ?? '') as RestartLauncherApp });
      case 'deploy.exec':
        return a.deployExec({
          shell: args.shell === 'cmd' ? 'cmd' : 'powershell',
          script: String(args.script ?? ''),
          timeoutSec: Number(args.timeoutSec) || 60,
        });
      case 'deploy.file':
        return a.deployFile({
          url: String(args.url ?? ''),
          sha256: String(args.sha256 ?? ''),
          targetPath: String(args.targetPath ?? ''),
        });
      case 'display.open':
        return a.displayOpen(typeof args.url === 'string' ? args.url : '');
      case 'display.reload':
        return a.displayReload();
      case 'display.power': {
        const state = args.state;
        if (state !== 'on' && state !== 'off') throw new Error('state');
        return a.displayPower(state);
      }
      case 'display.status':
        return a.displayStatus();
      default:
        throw new Error(`Невідома команда: ${String(cmd)}`);
    }
  }
}
