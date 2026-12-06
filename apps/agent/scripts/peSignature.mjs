// Removes the stale Authenticode signature that `node --build-sea` leaves in VadeAgent.exe.
//
// The single executable is node.exe + a new resource section. node.exe is signed by the Node.js project; after the
// injection that signature is no longer valid, AND the PE "security" data directory still points at the old file
// offset, which is now inside the new .rsrc section (the old certificate bytes end up as an overlay at the end).
// signtool then refuses the file with 0x800700C1 (bad exe format). The Node docs recommend `signtool remove /s`
// before injecting; this does the same after the build, in plain Node, without the Windows SDK:
//   • zero the security data directory;
//   • cut the old certificate table off the end of the file (only if it really is one, at the very end);
//   • recompute the PE checksum.
// Afterwards the file is a normal unsigned exe that signtool / Azure Trusted Signing can sign.
import fs from 'node:fs';

const SECURITY_DIR = 4;

function peLayout(buf) {
  if (buf.length < 0x40 || buf.toString('latin1', 0, 2) !== 'MZ') throw new Error('not a PE file (no MZ)');
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 24 > buf.length || buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file (no PE signature)');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error(`unknown optional header magic 0x${magic.toString(16)}`);
  const numberOfRvaAndSizes = buf.readUInt32LE(opt + (magic === 0x20b ? 108 : 92));
  const dataDirs = opt + (magic === 0x20b ? 112 : 96);
  const nsec = buf.readUInt16LE(pe + 6);
  const sections = opt + buf.readUInt16LE(pe + 20);
  let rawEnd = 0;
  for (let i = 0; i < nsec; i++) {
    const s = sections + i * 40;
    rawEnd = Math.max(rawEnd, buf.readUInt32LE(s + 20) + buf.readUInt32LE(s + 16));
  }
  return { checksumOffset: opt + 64, securityOffset: numberOfRvaAndSizes > SECURITY_DIR ? dataDirs + SECURITY_DIR * 8 : -1, rawEnd };
}

/** The standard PE checksum (as CheckSumMappedFile computes it): 16-bit one's-complement sum + file length. */
export function peChecksum(buf, checksumOffset) {
  let sum = 0;
  const words = Math.floor(buf.length / 2);
  for (let i = 0; i < words; i++) {
    const at = i * 2;
    if (at === checksumOffset || at === checksumOffset + 2) continue;
    sum += buf.readUInt16LE(at);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  if (buf.length % 2) {
    sum += buf[buf.length - 1];
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  sum = (sum & 0xffff) + (sum >>> 16);
  return (sum + buf.length) >>> 0;
}

/** A WIN_CERTIFICATE table of exactly `size` bytes starting at `at` (dwLength, revision 2.0, PKCS#7). */
function isCertificateTable(buf, at, size) {
  return size >= 8 && at + size === buf.length && buf.readUInt32LE(at) <= size && buf.readUInt32LE(at) >= 8 && buf.readUInt16LE(at + 4) === 0x0200 && buf.readUInt16LE(at + 6) === 0x0002;
}

/** Pure version for tests: returns the cleaned bytes (or the same buffer when there is nothing to do). */
export function stripStaleSignatureBytes(input) {
  const { checksumOffset, securityOffset, rawEnd } = peLayout(input);
  if (securityOffset < 0) return { buf: input, stripped: false, removedBytes: 0 };
  const at = input.readUInt32LE(securityOffset);
  const size = input.readUInt32LE(securityOffset + 4);
  if (at === 0 && size === 0) return { buf: input, stripped: false, removedBytes: 0 };

  // Only ever cut bytes AFTER the last section's raw data and after the headers: a stale pointer into section data
  // (where the embedded agent lives) must never truncate the file, whatever those bytes look like.
  const safeToCut = (from) => from >= rawEnd && from > securityOffset + 8;
  let keep = input.length;
  if (safeToCut(at) && isCertificateTable(input, at, size)) keep = at; // a signature where it belongs: drop it
  else if (input.length - rawEnd === size && safeToCut(rawEnd) && isCertificateTable(input, rawEnd, size)) keep = rawEnd; // moved to the end by --build-sea
  // Anything else is not ours to judge: keep the bytes, only drop the dangling pointer.

  const buf = Buffer.from(input.subarray(0, keep));
  buf.writeUInt32LE(0, securityOffset);
  buf.writeUInt32LE(0, securityOffset + 4);
  buf.writeUInt32LE(peChecksum(buf, checksumOffset), checksumOffset);
  return { buf, stripped: true, removedBytes: input.length - keep };
}

export function stripStaleSignature(file) {
  const r = stripStaleSignatureBytes(fs.readFileSync(file));
  if (r.stripped) fs.writeFileSync(file, r.buf);
  return { stripped: r.stripped, removedBytes: r.removedBytes };
}
