import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

type Strip = { buf: Buffer; stripped: boolean; removedBytes: number };
type PeModule = {
  stripStaleSignatureBytes: (b: Buffer) => Strip;
  peChecksum: (b: Buffer, checksumOffset: number) => number;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const load = async () => (await import(pathToFileURL(path.resolve(here, '../scripts/peSignature.mjs')).href)) as PeModule;

type SeaModule = {
  buildSeaExecutable: (o: { main: string; output: string; configFile: string; exec: (file: string, args: string[], opts: unknown) => unknown }) => {
    stripped: boolean;
    removedBytes: number;
  };
};
const loadSea = async () => (await import(pathToFileURL(path.resolve(here, '../scripts/sea.mjs')).href)) as SeaModule;

// Minimal PE: DOS header -> PE header at 0x40 -> optional header (PE32+: 240 bytes, PE32: 224 bytes; 16 data
// directories) -> one section with raw data at 0x200..0x400.
const PE = 0x40;
const OPT = PE + 24;
const CHECKSUM = OPT + 64;
const SECURITY = OPT + 112 + 4 * 8;
const SECURITY_PE32 = OPT + 96 + 4 * 8;
const SECTION_END = 0x400;

/** Independent oracle: plain sum of all 16-bit words except the checksum field, folded at the end, + length. */
function referenceChecksum(b: Buffer, checksumOffset: number): number {
  let sum = 0;
  for (let i = 0; i + 1 < b.length; i += 2) if (i !== checksumOffset && i !== checksumOffset + 2) sum += b.readUInt16LE(i);
  if (b.length % 2) sum += b[b.length - 1];
  while (sum > 0xffff) sum = (sum & 0xffff) + Math.floor(sum / 0x10000);
  return sum + b.length;
}

function certTable(size: number): Buffer {
  const c = Buffer.alloc(size, 0xab);
  c.writeUInt32LE(size, 0);
  c.writeUInt16LE(0x0200, 4);
  c.writeUInt16LE(0x0002, 6);
  return c;
}

function fakePe(security?: { at: number; size: number }, tail: Buffer = Buffer.alloc(0), pe32 = false): Buffer {
  const b = Buffer.alloc(SECTION_END, 0x11);
  b.fill(0, 0, 0x200);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(PE, 0x3c);
  b.write('PE\0\0', PE, 'latin1');
  b.writeUInt16LE(pe32 ? 0x14c : 0x8664, PE + 4);
  b.writeUInt16LE(1, PE + 6);
  const optSize = pe32 ? 224 : 240;
  b.writeUInt16LE(optSize, PE + 20);
  b.writeUInt16LE(pe32 ? 0x10b : 0x20b, OPT);
  b.writeUInt32LE(0x1234, CHECKSUM);
  b.writeUInt32LE(16, OPT + (pe32 ? 92 : 108));
  if (security) {
    const dir = pe32 ? SECURITY_PE32 : SECURITY;
    b.writeUInt32LE(security.at, dir);
    b.writeUInt32LE(security.size, dir + 4);
  }
  const sec = OPT + optSize;
  b.write('.rsrc', sec, 'latin1');
  b.writeUInt32LE(0x200, sec + 16);
  b.writeUInt32LE(0x200, sec + 20);
  return Buffer.concat([b, tail]);
}

describe('stale node.exe signature in VadeAgent.exe (node --build-sea)', () => {
  it('drops the dangling security entry and the old certificate moved to the end, then fixes the checksum', async () => {
    const { stripStaleSignatureBytes, peChecksum } = await load();
    // what --build-sea produces: the entry points into the new section, the certificate sits after it
    const input = fakePe({ at: 0x200, size: 24 }, certTable(24));
    const r = stripStaleSignatureBytes(input);
    expect(r.stripped).toBe(true);
    expect(r.removedBytes).toBe(24);
    expect(r.buf.length).toBe(SECTION_END);
    expect(r.buf.readUInt32LE(SECURITY)).toBe(0);
    expect(r.buf.readUInt32LE(SECURITY + 4)).toBe(0);
    expect(r.buf.readUInt32LE(CHECKSUM)).toBe(peChecksum(r.buf, CHECKSUM));
    // the section data is untouched
    expect(r.buf.subarray(0x200, SECTION_END).equals(input.subarray(0x200, SECTION_END))).toBe(true);
    // second pass: nothing left to do
    expect(stripStaleSignatureBytes(r.buf).stripped).toBe(false);
  });

  it('removes a regular (now invalid) signature at the end of the file', async () => {
    const { stripStaleSignatureBytes } = await load();
    const r = stripStaleSignatureBytes(fakePe({ at: SECTION_END, size: 32 }, certTable(32)));
    expect(r).toMatchObject({ stripped: true, removedBytes: 32 });
    expect(r.buf.length).toBe(SECTION_END);
  });

  it('keeps unknown trailing data: only the dangling pointer goes', async () => {
    const { stripStaleSignatureBytes } = await load();
    const tail = Buffer.from('not a certificate table');
    const r = stripStaleSignatureBytes(fakePe({ at: 0x200, size: 24 }, tail));
    expect(r).toMatchObject({ stripped: true, removedBytes: 0 });
    expect(r.buf.subarray(SECTION_END).equals(tail)).toBe(true);
    expect(r.buf.readUInt32LE(SECURITY + 4)).toBe(0);
  });

  it('never truncates section data, even when a stale pointer lands on bytes that look like a certificate table', async () => {
    const { stripStaleSignatureBytes } = await load();
    // the section (= the embedded agent) runs to the end of the file; at 0x300 its bytes happen to look like a
    // WIN_CERTIFICATE of 0x100 bytes that ends exactly at EOF
    const input = fakePe({ at: 0x300, size: 0x100 });
    certTable(0x100).copy(input, 0x300);
    const r = stripStaleSignatureBytes(input);
    expect(r).toMatchObject({ stripped: true, removedBytes: 0 });
    expect(r.buf.length).toBe(input.length);
    expect(r.buf.subarray(0x200).equals(input.subarray(0x200))).toBe(true);
    expect(r.buf.readUInt32LE(SECURITY)).toBe(0);
    expect(r.buf.readUInt32LE(SECURITY + 4)).toBe(0);
  });

  it('handles PE32 (magic 0x10b) images: its own data-directory offsets and checksum', async () => {
    const { stripStaleSignatureBytes, peChecksum } = await load();
    const input = fakePe({ at: 0x200, size: 24 }, certTable(24), true);
    const r = stripStaleSignatureBytes(input);
    expect(r).toMatchObject({ stripped: true, removedBytes: 24 });
    expect(r.buf.length).toBe(SECTION_END);
    expect(r.buf.readUInt32LE(SECURITY_PE32)).toBe(0);
    expect(r.buf.readUInt32LE(SECURITY_PE32 + 4)).toBe(0);
    // the PE32+ position of the security entry (inside PE32's directory table: the debug entry) is untouched
    expect(r.buf.readUInt32LE(SECURITY)).toBe(input.readUInt32LE(SECURITY));
    expect(r.buf.readUInt32LE(CHECKSUM)).toBe(peChecksum(r.buf, CHECKSUM));
    expect(r.buf.readUInt32LE(CHECKSUM)).toBe(referenceChecksum(r.buf, CHECKSUM));
    // a regular signature at the end of a PE32 file
    expect(stripStaleSignatureBytes(fakePe({ at: SECTION_END, size: 16 }, certTable(16), true))).toMatchObject({ stripped: true, removedBytes: 16 });
  });

  it('the checksum matches an independent reference, for even and odd file lengths', async () => {
    const { peChecksum } = await load();
    for (const b of [fakePe(), fakePe(undefined, Buffer.from([0xff, 0xfe, 0x7f])), fakePe(undefined, Buffer.alloc(4097, 0xff), true)]) {
      expect(peChecksum(b, CHECKSUM)).toBe(referenceChecksum(b, CHECKSUM));
    }
  });

  it('leaves an unsigned exe as it is and refuses non-PE files', async () => {
    const { stripStaleSignatureBytes } = await load();
    const clean = fakePe();
    const r = stripStaleSignatureBytes(clean);
    expect(r.stripped).toBe(false);
    expect(r.buf).toBe(clean);
    expect(() => stripStaleSignatureBytes(Buffer.from('#!/bin/sh\necho hi\n'.padEnd(128, ' ')))).toThrow(/PE/);
  });

  it('computes the same checksum as the one stored in a signed Windows node.exe', async () => {
    const { peChecksum } = await load();
    if (process.platform !== 'win32') return;
    const exe = fs.readFileSync(process.execPath);
    const opt = exe.readUInt32LE(0x3c) + 24;
    const stored = exe.readUInt32LE(opt + 64);
    if (stored === 0) return; // a custom node build without a checksum
    expect(peChecksum(exe, opt + 64)).toBe(stored);
  });
});

describe('agent build: the SEA step strips the stale signature', () => {
  it('buildSeaExecutable runs `node --build-sea` with our config and cleans the produced exe', async () => {
    const { buildSeaExecutable } = await loadSea();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-sea-'));
    try {
      const output = path.join(tmp, 'VadeAgent.exe');
      const configFile = path.join(tmp, 'sea-config.json');
      const calls: Array<{ file: string; args: string[] }> = [];
      const exec = (file: string, args: string[]) => {
        calls.push({ file, args });
        // what node --build-sea leaves behind: the security entry points into the new section, old cert at the end
        fs.writeFileSync(output, fakePe({ at: 0x200, size: 24 }, certTable(24)));
        return Buffer.alloc(0);
      };
      const r = buildSeaExecutable({ main: path.join(tmp, 'agent.cjs'), output, configFile, exec });
      expect(calls).toEqual([{ file: process.execPath, args: ['--build-sea', configFile] }]);
      expect(JSON.parse(fs.readFileSync(configFile, 'utf8'))).toEqual({
        main: path.join(tmp, 'agent.cjs'),
        output,
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: false,
      });
      expect(r).toEqual({ stripped: true, removedBytes: 24 });
      const written = fs.readFileSync(output);
      expect(written.length).toBe(SECTION_END);
      expect(written.readUInt32LE(SECURITY + 4)).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('buildSeaExecutable embeds assets (the VadeShot.exe screenshot helper) through the SEA config', async () => {
    const { buildSeaExecutable } = await loadSea();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-sea-'));
    try {
      const output = path.join(tmp, 'VadeAgent.exe');
      const configFile = path.join(tmp, 'sea-config.json');
      const exec = () => {
        fs.writeFileSync(output, fakePe({ at: 0x200, size: 24 }, certTable(24)));
        return Buffer.alloc(0);
      };
      const assets = { 'VadeShot.exe': path.join(tmp, 'VadeShot.exe') };
      (buildSeaExecutable as (o: unknown) => unknown)({ main: path.join(tmp, 'agent.cjs'), output, configFile, assets, exec });
      expect(JSON.parse(fs.readFileSync(configFile, 'utf8')).assets).toEqual(assets);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('build.mjs embeds the screenshot helper compiled from native/VadeShot.cs', () => {
    const src = fs.readFileSync(path.resolve(here, '../scripts/build.mjs'), 'utf8');
    expect(src).toMatch(/compileShotHelper\(/);
    expect(src).toMatch(/assets: \{ \[SHOT_HELPER_ASSET\]: shotHelper \}/);
    expect(fs.existsSync(path.resolve(here, '../native/VadeShot.cs'))).toBe(true);
  });

  it('build.mjs builds VadeAgent.exe through buildSeaExecutable (no direct --build-sea call)', () => {
    const src = fs.readFileSync(path.resolve(here, '../scripts/build.mjs'), 'utf8');
    expect(src).toMatch(/import \{ buildSeaExecutable \} from '\.\/sea\.mjs'/);
    expect(src).toMatch(/buildSeaExecutable\(\{[^}]*output: path\.join\(out, 'VadeAgent\.exe'\)/);
    expect(src).not.toContain('--build-sea');
  });
});
