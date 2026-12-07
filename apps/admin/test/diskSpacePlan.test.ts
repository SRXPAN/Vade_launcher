import { describe, expect, it } from 'vitest';
import type { DiskInfo, InstalledSteamGame } from '@vade/protocol';
import { gameFlags, MOVE_MARGIN_BYTES, moveTargets, planDelete, planMove, steamUsageByDrive, suggestTarget } from '../src/renderer/diskSpacePlan';

const GB = 1024 ** 3;
const disks: DiskInfo[] = [
  { drive: 'C:', freeBytes: 40 * GB, totalBytes: 500 * GB },
  { drive: 'D:', freeBytes: 300 * GB, totalBytes: 1000 * GB },
  { drive: 'E:', freeBytes: 20 * GB, totalBytes: 250 * GB },
];
const libs = ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary', 'E:\\Games', 'C:\\Games2'];
const game = (over: Partial<InstalledSteamGame> = {}): InstalledSteamGame => ({
  appId: 730,
  name: 'Counter-Strike 2',
  libraryPath: 'C:\\Program Files (x86)\\Steam',
  sizeOnDiskBytes: 35 * GB,
  ...over,
});

describe('disk space plan (PC drawer)', () => {
  it('moving to another drive frees the source and fills the target', () => {
    const p = planMove(game(), 'D:\\SteamLibrary', disks);
    expect(p.sameDrive).toBe(false);
    expect(p.source).toEqual({ drive: 'C:', totalBytes: 500 * GB, freeBefore: 40 * GB, freeAfter: 75 * GB });
    expect(p.target).toEqual({ drive: 'D:', totalBytes: 1000 * GB, freeBefore: 300 * GB, freeAfter: 265 * GB });
    expect(p.enoughSpace).toBe(true);
    expect(p.neededBytes).toBe(35 * GB + MOVE_MARGIN_BYTES);
    expect(p.etaSec).toBeGreaterThan(0);
  });

  it('blocks a move that does not fit (game + 2 GB reserve)', () => {
    const p = planMove(game({ sizeOnDiskBytes: 19 * GB }), 'E:\\Games', disks);
    expect(p.enoughSpace).toBe(false);
    expect(planMove(game({ sizeOnDiskBytes: 17 * GB }), 'E:\\Games', disks).enoughSpace).toBe(true);
  });

  it('a move within one drive changes nothing and is instant', () => {
    const p = planMove(game(), 'C:\\Games2', disks);
    expect(p.sameDrive).toBe(true);
    expect(p.source?.freeAfter).toBe(40 * GB);
    expect(p.target?.freeAfter).toBe(40 * GB);
    expect(p.enoughSpace).toBe(true);
    expect(p.etaSec).toBe(0);
  });

  it('deleting frees the game size on its drive', () => {
    expect(planDelete(game(), disks)).toEqual({ drive: 'C:', totalBytes: 500 * GB, freeBefore: 40 * GB, freeAfter: 75 * GB });
    expect(planDelete(game({ libraryPath: 'Z:\\X' }), disks)).toBeNull();
  });

  it('flags games on the system drive (when another drive has a library) and non-club games', () => {
    expect(gameFlags(game(), libs, [730])).toEqual({ alien: false, onSystemDrive: true });
    expect(gameFlags(game(), ['C:\\Program Files (x86)\\Steam'], [])).toEqual({ alien: false, onSystemDrive: false });
    expect(gameFlags(game({ appId: 1 }), libs, [730]).alien).toBe(true);
    expect(gameFlags(game({ libraryPath: 'D:\\SteamLibrary' }), libs, []).onSystemDrive).toBe(false);
  });

  it('suggests another non-system drive with the most free space', () => {
    expect(moveTargets(game(), libs)).toEqual(['D:\\SteamLibrary', 'E:\\Games', 'C:\\Games2']);
    expect(suggestTarget(game(), libs, disks)).toBe('D:\\SteamLibrary');
    expect(suggestTarget(game({ libraryPath: 'D:\\SteamLibrary\\' }), libs, disks)).toBe('E:\\Games');
    expect(suggestTarget(game(), ['C:\\Program Files (x86)\\Steam'], disks)).toBeNull();
  });

  it('sums Steam usage per drive', () => {
    const u = steamUsageByDrive([game(), game({ appId: 570, sizeOnDiskBytes: 5 * GB }), game({ appId: 1, libraryPath: 'D:\\SteamLibrary' })]);
    expect(u.get('C:')).toEqual({ bytes: 40 * GB, count: 2 });
    expect(u.get('D:')).toEqual({ bytes: 35 * GB, count: 1 });
  });
});
