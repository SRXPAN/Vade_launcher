// Builds the NSIS uninstaller out of electron-builder's intermediate installer WITHOUT running that installer.
//
// electron-builder makes the uninstaller by running a freshly built, unsigned installer once (NSIS WriteUninstaller).
// Windows 11 Smart App Control blocks that, so scripts/dist.mjs extracts the uninstaller from the file instead.
// electron-builder's own extractor (UninstallerReader) skips one step of WriteUninstaller: patching the
// uninstaller icon into the copied exe stub. The NSIS CRC covers the stub, so such an uninstaller never passed its
// integrity check ("Installer integrity check has failed" on uninstall, and upgrades aborted on the old uninstaller).
//
// Here the whole WriteUninstaller is done: exe stub + uninstaller icon patch + uninstaller data, and the result is
// checked with the NSIS CRC rule before it is used. Nothing invalid is ever written.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

/** NSIS firstheader: flags, 0xDEADBEEF, "NullsoftInst", length_of_header, length_of_all_following_data. */
const FIRST_HEADER_SIZE = 28;
const FH_SIG = 0xdeadbeef;
const FH_NAME = 'NullsoftInst';
/** exehead looks for the first header in 512-byte steps; its CRC skips the first 512 bytes (PE checksum, signature dir). */
const NSIS_CHUNK = 512;

function isFirstHeader(buf, at) {
  return (
    at + FIRST_HEADER_SIZE <= buf.length &&
    (buf.readUInt32LE(at) & ~0xf) === 0 &&
    buf.readUInt32LE(at + 4) === FH_SIG &&
    buf.toString('latin1', at + 8, at + 20) === FH_NAME
  );
}

/** Size of the PE image on disk (end of the last section's raw data): where NSIS puts its data. */
export function peStubSize(buf) {
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error("not an exe (no 'MZ')");
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error("not a PE file (no 'PE' signature)");
  const sections = buf.readUInt16LE(pe + 6);
  const optionalHeaderSize = buf.readUInt16LE(pe + 20);
  const table = pe + 24 + optionalHeaderSize;
  let end = 0;
  for (let i = 0; i < sections; i++) {
    const s = table + i * 40;
    end = Math.max(end, buf.readUInt32LE(s + 20) + buf.readUInt32LE(s + 16));
  }
  return end;
}

/**
 * The integrity check the NSIS exe runs at start: the first header is searched in 512-byte steps and the CRC32 stored
 * in the last 4 bytes of its data must equal the CRC32 of everything from byte 512 up to those 4 bytes.
 */
export function nsisIntegrity(buf) {
  let at = 0;
  while (at + FIRST_HEADER_SIZE <= buf.length && !isFirstHeader(buf, at)) at += NSIS_CHUNK;
  if (!isFirstHeader(buf, at)) return { ok: false, reason: 'no NSIS header' };
  const length = buf.readUInt32LE(at + 24);
  const crcAt = at + length - 4;
  if (length < FIRST_HEADER_SIZE + 4 || crcAt + 4 > buf.length) return { ok: false, reason: 'NSIS data is cut short', headerAt: at };
  const stored = buf.readUInt32LE(crcAt);
  const actual = zlib.crc32(buf.subarray(NSIS_CHUNK, crcAt)) >>> 0;
  return { ok: stored === actual, headerAt: at, crcAt, stored, actual };
}

/** Data blocks that follow an installer's first header: [u32 size | 0x80000000 when deflated][bytes]... */
function* dataBlocks(buf, firstHeaderAt) {
  let p = firstHeaderAt + FIRST_HEADER_SIZE;
  while (p + 4 <= buf.length) {
    const raw = buf.readUInt32LE(p);
    const size = raw & 0x7fffffff;
    p += 4;
    if (size === 0 || p + size > buf.length) return;
    const bytes = buf.subarray(p, p + size);
    p += size;
    if (raw & 0x80000000) {
      try {
        yield zlib.inflateRawSync(bytes);
      } catch {
        // not a deflate stream (another compressor or stored data): not one of ours
      }
    } else {
      yield bytes;
    }
  }
}

/**
 * WriteUninstaller's icon data: [u32 size][u32 offset][size bytes]... ended by a zero size; every offset lies inside
 * the exe stub. Returns null when `block` is not such a list.
 */
export function parseIconPatches(block, stubSize) {
  const patches = [];
  let p = 0;
  while (p + 4 <= block.length) {
    const size = block.readUInt32LE(p);
    if (size === 0) return patches.length > 0 && block.subarray(p + 4).every((b) => b === 0) ? patches : null;
    if (p + 8 + size > block.length) return null;
    const offset = block.readUInt32LE(p + 4);
    if (offset < NSIS_CHUNK || offset + size > stubSize) return null;
    patches.push({ offset, bytes: block.subarray(p + 8, p + 8 + size) });
    p += 8 + size;
  }
  return null;
}

/**
 * The uninstaller written by `installer` (electron-builder's intermediate installer built with BUILD_UNINSTALLER).
 * method: 'as-is' (stub already carries the uninstaller icon), 'icon-patched' (what NSIS itself writes), or
 * 'crc-rewritten' (no icon data found: the stored CRC is replaced by the CRC of the bytes as written - valid, just
 * with the installer icon). Throws when the result would not pass the NSIS integrity check.
 */
export function buildUninstaller(installer) {
  const stubSize = peStubSize(installer);
  if (stubSize % NSIS_CHUNK !== 0) throw new Error(`exe stub of ${stubSize} bytes is not 512-aligned`);
  if (!isFirstHeader(installer, stubSize)) throw new Error('no NSIS header after the exe stub');

  let inner = null;
  const iconCandidates = [];
  for (const block of dataBlocks(installer, stubSize)) {
    if (block.length >= FIRST_HEADER_SIZE && isFirstHeader(block, 0) && (block.readUInt32LE(0) & 1) === 1) {
      if (inner) throw new Error('more than one uninstaller data block');
      inner = block;
      continue;
    }
    const patches = parseIconPatches(block, stubSize);
    if (patches) iconCandidates.push(patches);
  }
  if (!inner) throw new Error('uninstaller data block not found');
  if (inner.readUInt32LE(24) !== inner.length) throw new Error('uninstaller data block has a wrong length');

  const stub = installer.subarray(0, stubSize);
  const asIs = Buffer.concat([stub, inner]);
  if (nsisIntegrity(asIs).ok) return { bytes: asIs, method: 'as-is' };

  for (const patches of iconCandidates) {
    const patched = Buffer.from(stub);
    for (const { offset, bytes } of patches) bytes.copy(patched, offset);
    const candidate = Buffer.concat([patched, inner]);
    if (nsisIntegrity(candidate).ok) return { bytes: candidate, method: 'icon-patched' };
  }

  const check = nsisIntegrity(asIs);
  if (check.crcAt === undefined) throw new Error(`uninstaller is not a valid NSIS exe: ${check.reason}`);
  asIs.writeUInt32LE(check.actual, check.crcAt);
  if (!nsisIntegrity(asIs).ok) throw new Error('uninstaller CRC could not be made valid');
  return { bytes: asIs, method: 'crc-rewritten' };
}

/** Reads the intermediate installer, writes a verified uninstaller to `uninstallerPath`, returns the method used. */
export async function writeUninstaller(installerPath, uninstallerPath) {
  const { bytes, method } = buildUninstaller(await fs.readFile(installerPath));
  await fs.writeFile(uninstallerPath, bytes);
  const written = nsisIntegrity(await fs.readFile(uninstallerPath));
  if (!written.ok) throw new Error(`written uninstaller fails the NSIS integrity check (${uninstallerPath})`);
  return method;
}
