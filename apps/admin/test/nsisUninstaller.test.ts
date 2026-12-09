import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

type Integrity = { ok: boolean; stored?: number; actual?: number; crcAt?: number; reason?: string };
type UninstallerModule = {
  peStubSize: (buf: Buffer) => number;
  nsisIntegrity: (buf: Buffer) => Integrity;
  parseIconPatches: (block: Buffer, stubSize: number) => Array<{ offset: number; bytes: Buffer }> | null;
  buildUninstaller: (installer: Buffer) => { bytes: Buffer; method: 'as-is' | 'icon-patched' | 'crc-rewritten' };
};

const here = path.dirname(fileURLToPath(import.meta.url));
const load = async () => (await import(pathToFileURL(path.resolve(here, '../scripts/nsisUninstaller.mjs')).href)) as UninstallerModule;

const STUB = 1024;
const ICON_AT = 0x300;
const ICON_LEN = 16;

/** Minimal PE stub: one section whose raw data ends at STUB; an "icon" filled with `icon` at ICON_AT. */
function stub(icon: number): Buffer {
  const b = Buffer.alloc(STUB);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(0x80, 0x3c);
  b.write('PE\0\0', 0x80, 'latin1');
  b.writeUInt16LE(1, 0x80 + 6);
  b.writeUInt16LE(0xe0, 0x80 + 20);
  const section = 0x80 + 24 + 0xe0;
  b.write('.rsrc\0\0\0', section, 'latin1');
  b.writeUInt32LE(STUB - 0x200, section + 16);
  b.writeUInt32LE(0x200, section + 20);
  b.fill(icon, ICON_AT, ICON_AT + ICON_LEN);
  return b;
}

function firstHeader(flags: number, length: number): Buffer {
  const h = Buffer.alloc(28);
  h.writeUInt32LE(flags, 0);
  h.writeUInt32LE(0xdeadbeef, 4);
  h.write('NullsoftInst', 8, 'latin1');
  h.writeUInt32LE(16, 20);
  h.writeUInt32LE(length, 24);
  return h;
}

/** Uninstaller data whose CRC was computed (like makensis does) for a stub carrying `icon`. */
function uninstallerData(icon: number): Buffer {
  const payload = Buffer.from('uninstaller sections and strings');
  const data = Buffer.concat([firstHeader(1, 28 + payload.length + 4), payload, Buffer.alloc(4)]);
  const crc = zlib.crc32(Buffer.concat([stub(icon), data]).subarray(512, STUB + data.length - 4)) >>> 0;
  data.writeUInt32LE(crc, data.length - 4);
  return data;
}

const block = (data: Buffer): Buffer => {
  const deflated = zlib.deflateRawSync(data);
  const head = Buffer.alloc(4);
  head.writeUInt32LE((deflated.length | 0x80000000) >>> 0, 0);
  return Buffer.concat([head, deflated]);
};

function iconPatch(icon: number): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32LE(ICON_LEN, 0);
  head.writeUInt32LE(ICON_AT, 4);
  return Buffer.concat([head, Buffer.alloc(ICON_LEN, icon), Buffer.alloc(4)]);
}

/** Intermediate installer: installer icon 0xAA in its stub, then [uninstaller data] and optionally [icon patch]. */
function installer(opts: { installerIcon: number; uninstallerIcon: number; withIconBlock: boolean }): Buffer {
  const blocks = [block(uninstallerData(opts.uninstallerIcon)), ...(opts.withIconBlock ? [block(iconPatch(opts.uninstallerIcon))] : [])];
  const body = Buffer.concat(blocks);
  return Buffer.concat([stub(opts.installerIcon), firstHeader(0, 28 + body.length), body]);
}

describe('NSIS uninstaller built without running the intermediate installer', () => {
  it('reads the PE stub size and the NSIS CRC rule (bytes 512..crc)', async () => {
    const m = await load();
    expect(m.peStubSize(stub(0))).toBe(STUB);
    const good = Buffer.concat([stub(0xbb), uninstallerData(0xbb)]);
    expect(m.nsisIntegrity(good).ok).toBe(true);
    const damaged = Buffer.from(good);
    damaged[ICON_AT] ^= 0xff;
    expect(m.nsisIntegrity(damaged).ok).toBe(false);
    // the first 512 bytes (PE checksum, signature directory) are outside the CRC
    const signedHeader = Buffer.from(good);
    signedHeader[0x80 + 24 + 64] = 0x12;
    expect(m.nsisIntegrity(signedHeader).ok).toBe(true);
  });

  it('patches the uninstaller icon into the stub like NSIS WriteUninstaller (the 0.9.0 bug)', async () => {
    const m = await load();
    const src = installer({ installerIcon: 0xaa, uninstallerIcon: 0xbb, withIconBlock: true });
    // what electron-builder's UninstallerReader produced: stub as-is + data -> integrity check fails
    const naive = Buffer.concat([src.subarray(0, STUB), uninstallerData(0xbb)]);
    expect(m.nsisIntegrity(naive).ok).toBe(false);

    const { bytes, method } = m.buildUninstaller(src);
    expect(method).toBe('icon-patched');
    expect(m.nsisIntegrity(bytes).ok).toBe(true);
    expect(bytes.subarray(ICON_AT, ICON_AT + ICON_LEN).every((b) => b === 0xbb)).toBe(true);
  });

  it('keeps the stub when both icons are the same', async () => {
    const m = await load();
    const { bytes, method } = m.buildUninstaller(installer({ installerIcon: 0xcc, uninstallerIcon: 0xcc, withIconBlock: true }));
    expect(method).toBe('as-is');
    expect(m.nsisIntegrity(bytes).ok).toBe(true);
  });

  it('without icon data the CRC is rewritten for the bytes as written - never an invalid uninstaller', async () => {
    const m = await load();
    const { bytes, method } = m.buildUninstaller(installer({ installerIcon: 0xaa, uninstallerIcon: 0xbb, withIconBlock: false }));
    expect(method).toBe('crc-rewritten');
    expect(m.nsisIntegrity(bytes).ok).toBe(true);
  });

  it('accepts only icon lists that end with a zero size and stay inside the stub', async () => {
    const m = await load();
    expect(m.parseIconPatches(iconPatch(1), STUB)).toHaveLength(1);
    expect(m.parseIconPatches(iconPatch(1), ICON_AT + 4)).toBeNull();
    expect(m.parseIconPatches(Buffer.from('not an icon list at all'), STUB)).toBeNull();
  });

  it('refuses files that are not NSIS installers', async () => {
    const m = await load();
    expect(() => m.buildUninstaller(Buffer.from('plain text'))).toThrow(/MZ/);
    expect(() => m.buildUninstaller(Buffer.concat([stub(0), Buffer.alloc(64)]))).toThrow(/NSIS header/);
  });
});
