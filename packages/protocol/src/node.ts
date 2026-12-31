/**
 * Node-only helpers shared by the agent and the admin main process: the encrypted relay channel
 * that looks like a WebSocket to the existing admin <-> agent code, and the Wake-on-LAN packet.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { relayChannelKey } from './auth';
import { CLOSE_PROTOCOL } from './messages';
import { normalizeMac } from './validate';

/** 6 x 0xFF followed by the MAC address 16 times; null for a malformed MAC. */
export function wolPacket(mac: string): Buffer | null {
  const norm = normalizeMac(mac);
  if (!norm) return null;
  const macBytes = Buffer.from(norm.replace(/:/g, ''), 'hex');
  const pkt = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) macBytes.copy(pkt, 6 + i * 6);
  return pkt;
}

export interface VirtualSocketEvents {
  message: [string];
  pong: [];
  close: [number, string];
  error: [Error];
}

/** The part of a `ws` WebSocket the link and the agent server use, backed by one relay channel. */
export class VirtualSocket extends EventEmitter<VirtualSocketEvents> {
  readonly OPEN = 1;
  readyState = 1;

  constructor(private readonly io: { data(text: string, low: boolean): void; close(code?: number): void }) {
    super();
  }

  send(text: string): void {
    if (this.readyState === this.OPEN) this.io.data(text, false);
  }

  /** Status / log frames: the relay drops these first when the daily budget runs out. */
  sendLow(text: string): void {
    if (this.readyState === this.OPEN) this.io.data(text, true);
  }

  /** Answered locally: a heartbeat must not cost relay messages. */
  ping(): void {
    queueMicrotask(() => {
      if (this.readyState === this.OPEN) this.emit('pong');
    });
  }

  close(code = 1000, reason = ''): void {
    this.finish(code, reason, true);
  }

  terminate(): void {
    this.finish(1006, '', true);
  }

  /** The other side or the relay ended the channel. */
  remoteClose(code = 1006): void {
    this.finish(code, '', false);
  }

  private finish(code: number, reason: string, notify: boolean): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    if (notify) this.io.close(code === 1006 ? undefined : code);
    queueMicrotask(() => this.emit('close', code, reason));
  }
}

/** Plaintext per frame: with base64 and the envelope it stays below the 1 MiB message limit of Workers. */
const CHUNK_BYTES = 512 * 1024;
const MAX_TEXT_BYTES = 16 * 1024 * 1024;
const HEADER_BYTES = 8;
const TAG_BYTES = 16;

/**
 * AES-256-GCM over one channel. Frame = header (seq u32, part u16, last u8, 0) | ciphertext | tag, base64url.
 * The key is fresh for every channel, so the counter is a safe nonce. Sequence numbers only grow: a replayed or
 * reordered frame is refused, a dropped one (the relay drops low priority frames) is not.
 */
export class RelayCipher {
  private sendSeq = 0;
  private recvSeq = 0;
  private parts: Buffer[] = [];
  private partBytes = 0;

  constructor(
    private readonly key: Buffer,
    private readonly side: 'admin' | 'agent',
  ) {}

  private iv(from: 'admin' | 'agent', seq: number): Buffer {
    const iv = Buffer.alloc(12);
    iv.write(from === 'admin' ? 'adm' : 'agt', 0, 'latin1');
    iv.writeUInt32BE(seq, 8);
    return iv;
  }

  seal(text: string): string[] {
    const plain = Buffer.from(text, 'utf8');
    const total = Math.max(1, Math.ceil(plain.length / CHUNK_BYTES));
    const out: string[] = [];
    for (let i = 0; i < total; i++) {
      const seq = ++this.sendSeq;
      const header = Buffer.alloc(HEADER_BYTES);
      header.writeUInt32BE(seq, 0);
      header.writeUInt16BE(i, 4);
      header[6] = i === total - 1 ? 1 : 0;
      const c = createCipheriv('aes-256-gcm', this.key, this.iv(this.side, seq));
      c.setAAD(header);
      const body = Buffer.concat([c.update(plain.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES)), c.final()]);
      out.push(Buffer.concat([header, body, c.getAuthTag()]).toString('base64url'));
    }
    return out;
  }

  /** The text once its last part arrived, null before that. Throws on a forged or replayed frame. */
  open(frame: string): string | null {
    const raw = Buffer.from(frame, 'base64url');
    if (raw.length < HEADER_BYTES + TAG_BYTES) throw new Error('relay frame: too short');
    const header = raw.subarray(0, HEADER_BYTES);
    const seq = header.readUInt32BE(0);
    if (seq <= this.recvSeq) throw new Error('relay frame: replayed');
    const d = createDecipheriv('aes-256-gcm', this.key, this.iv(this.side === 'admin' ? 'agent' : 'admin', seq), { authTagLength: TAG_BYTES });
    d.setAAD(header);
    d.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const body = Buffer.concat([d.update(raw.subarray(HEADER_BYTES, raw.length - TAG_BYTES)), d.final()]);
    this.recvSeq = seq;
    const part = header.readUInt16BE(4);
    if (part === 0) {
      this.parts = [];
      this.partBytes = 0;
    } else if (part !== this.parts.length) {
      // An earlier part was dropped on the way: the whole text is lost.
      this.parts = [];
      this.partBytes = 0;
      return null;
    }
    this.parts.push(body);
    this.partBytes += body.length;
    if (this.partBytes > MAX_TEXT_BYTES) throw new Error('relay frame: too large');
    if (header[6] !== 1) return null;
    const text = Buffer.concat(this.parts).toString('utf8');
    this.parts = [];
    this.partBytes = 0;
    return text;
  }
}

export interface RelayChannel {
  sock: VirtualSocket;
  /** `d` of a data envelope that arrived for this channel */
  onData(d: string | undefined): void;
}

export interface RelayChannelIo {
  data(d: string, low: boolean): void;
  close(code?: number): void;
}

const newSalt = () => randomBytes(18).toString('base64url');
const SALT_RE = /^[A-Za-z0-9_-]{24}$/;

/**
 * Admin side. `salt` travels in the open envelope; the agent's first frame carries its own salt
 * ("<salt>.<frame>"), so neither side can be fed a recording of an older channel.
 */
export function createAdminChannel(clubKey: string, io: RelayChannelIo): RelayChannel & { salt: string } {
  const salt = newSalt();
  let cipher: RelayCipher | null = null;
  const sock = new VirtualSocket({
    data: (text, low) => {
      if (cipher) for (const f of cipher.seal(text)) io.data(f, low);
    },
    close: (code) => io.close(code),
  });
  return {
    sock,
    salt,
    onData: (d) => {
      if (sock.readyState !== sock.OPEN) return;
      try {
        let frame = d ?? '';
        if (!cipher) {
          const dot = frame.indexOf('.');
          const agentSalt = frame.slice(0, Math.max(0, dot));
          if (!SALT_RE.test(agentSalt)) throw new Error('relay channel: no agent salt');
          cipher = new RelayCipher(relayChannelKey(clubKey, salt, agentSalt), 'admin');
          frame = frame.slice(dot + 1);
        }
        const text = cipher.open(frame);
        if (text !== null) sock.emit('message', text);
      } catch {
        sock.close(CLOSE_PROTOCOL, 'bad relay frame');
      }
    },
  };
}

/** Agent side of the channel; null when the open envelope has no valid salt. */
export function createAgentChannel(clubKey: string, adminSalt: string | undefined, io: RelayChannelIo): RelayChannel | null {
  if (!adminSalt || !SALT_RE.test(adminSalt)) return null;
  const salt = newSalt();
  const cipher = new RelayCipher(relayChannelKey(clubKey, adminSalt, salt), 'agent');
  let first = true;
  const sock = new VirtualSocket({
    data: (text, low) => {
      for (const f of cipher.seal(text)) {
        io.data(first ? `${salt}.${f}` : f, low);
        first = false;
      }
    },
    close: (code) => io.close(code),
  });
  return {
    sock,
    onData: (d) => {
      if (sock.readyState !== sock.OPEN) return;
      let text: string | null;
      try {
        text = cipher.open(d ?? '');
      } catch {
        sock.close(CLOSE_PROTOCOL, 'bad relay frame');
        return;
      }
      if (text !== null) sock.emit('message', text);
    },
  };
}

/** `d` of a close envelope: the WebSocket close code of the other side, if it is a real one. */
export function parseCloseCode(d: string | undefined): number | undefined {
  const n = Number(d);
  return d && Number.isInteger(n) && n >= 1000 && n <= 4999 ? n : undefined;
}
