import fs from 'node:fs';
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

// Minimal PE32+: DOS header -> PE header at 0x40 -> optional header (240 bytes, 16 data directories) -> one section
// with raw data at 0x200..0x400.
const PE = 0x40;
const OPT = PE + 24;
const CHECKSUM = OPT + 64;
const SECURITY = OPT + 112 + 4 * 8;
const SECTION_END = 0x400;

function certTable(size: number): Buffer {
  const c = Buffer.alloc(size, 0xab);
  c.writeUInt32LE(size, 0);
  c.writeUInt16LE(0x0200, 4);
  c.writeUInt16LE(0x0002, 6);
  return c;
}

function fakePe(security?: { at: number; size: number }, tail: Buffer = Buffer.alloc(0)): Buffer {
  const b = Buffer.alloc(SECTION_END, 0x11);
  b.fill(0, 0, 0x200);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(PE, 0x3c);
  b.write('PE\0\0', PE, 'latin1');
  b.writeUInt16LE(0x8664, PE + 4);
  b.writeUInt16LE(1, PE + 6);
  b.writeUInt16LE(240, PE + 20);
  b.writeUInt16LE(0x20b, OPT);
  b.writeUInt32LE(0x1234, CHECKSUM);
  b.writeUInt32LE(16, OPT + 108);
  if (security) {
    b.writeUInt32LE(security.at, SECURITY);
    b.writeUInt32LE(security.size, SECURITY + 4);
  }
  const sec = OPT + 240;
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
