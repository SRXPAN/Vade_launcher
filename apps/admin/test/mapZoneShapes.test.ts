import { describe, expect, it } from 'vitest';
import { defaultMapLayout, zoneContainsCell, type MapLayout } from '@vade/protocol';
import {
  moveGroup,
  moveZone,
  moveZoneTag,
  paintZoneCells,
  resetZoneShape,
  resetZoneTag,
  resizeZone,
  transformLayout,
  zoneBoxAt,
} from '../src/renderer/map/mapEdit';

function withZone(extra: Partial<MapLayout['zones'][number]> = {}): MapLayout {
  return {
    ...defaultMapLayout(),
    cols: 10,
    rows: 8,
    pcs: [],
    walls: [],
    landmarks: [],
    labels: [],
    zones: [{ id: 'z', name: 'Bootcamp', color: '#10b981', x: 1, y: 1, w: 2, h: 2, ...extra }],
  };
}

const zone = (l: MapLayout) => l.zones[0];

describe('map editor: zones of any shape and a movable name', () => {
  it('painting cells turns the rectangle into an L; removing them shrinks it; a full rectangle drops the list', () => {
    let l = paintZoneCells(withZone(), 'z', [{ x: 1, y: 3 }, { x: 1, y: 4 }], 'add');
    expect(zone(l)).toMatchObject({ x: 1, y: 1, w: 2, h: 4 });
    expect(zone(l).cells).toEqual([[1, 1], [2, 1], [1, 2], [2, 2], [1, 3], [1, 4]]);
    expect(zoneBoxAt(l, 2, 3)).toBeUndefined(); // inside the box, not in the zone
    expect(zoneBoxAt(l, 1, 4)).toBe('Bootcamp');

    l = paintZoneCells(l, 'z', [{ x: 1, y: 3 }, { x: 1, y: 4 }], 'remove');
    expect(zone(l)).toEqual({ id: 'z', name: 'Bootcamp', color: '#10b981', x: 1, y: 1, w: 2, h: 2 });
  });

  it('never removes the last cell and ignores cells outside the grid', () => {
    let l = paintZoneCells(withZone({ x: 0, y: 0, w: 1, h: 1 }), 'z', [{ x: 0, y: 0 }], 'remove');
    expect(zone(l)).toMatchObject({ x: 0, y: 0, w: 1, h: 1 });
    l = paintZoneCells(l, 'z', [{ x: 99, y: 0 }], 'add');
    expect(zone(l)).toMatchObject({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('moving a zone moves its cells and its name; the name moves on its own and goes back', () => {
    const shaped = paintZoneCells(withZone(), 'z', [{ x: 3, y: 1 }], 'add');
    let l = moveZoneTag(shaped, 'z', 5.26, 0.1);
    expect(zone(l)).toMatchObject({ tagX: 5.5, tagY: 0 });
    l = moveZone(l, 'z', 2, 3);
    expect(zone(l)).toMatchObject({ x: 2, y: 3, tagX: 6.5, tagY: 2 });
    expect(zoneContainsCell(zone(l), 4, 3)).toBe(true);
    l = moveGroup(l, [{ type: 'zone', id: 'z' }, { type: 'zone', id: 'nope' }], 1, 0);
    expect(zone(l)).toMatchObject({ x: 3, tagX: 7.5 });
    l = resetZoneTag(l, 'z');
    expect(zone(l).tagX).toBeUndefined();
    l = resetZoneShape(l, 'z');
    expect(zone(l).cells).toBeUndefined();
    expect(zone(l)).toMatchObject({ x: 3, y: 3, w: 3, h: 2 });
  });

  it('rectangle handles do not reshape a zone of its own cells', () => {
    const shaped = paintZoneCells(withZone(), 'z', [{ x: 3, y: 1 }], 'add');
    expect(resizeZone(shaped, 'z', { x: 0, y: 0, w: 5, h: 5 })).toBe(shaped);
    expect(zone(resizeZone(withZone(), 'z', { x: 0, y: 0, w: 5, h: 5 }))).toMatchObject({ w: 5, h: 5 });
  });

  it('rotating the map turns the cells with it', () => {
    const shaped = paintZoneCells(withZone(), 'z', [{ x: 3, y: 1 }], 'add'); // cells x 1..3 on row 1, x 1..2 on row 2
    const r = transformLayout(shaped, 'rot90'); // (x, y) cell -> (rows - 1 - y, x)
    expect(zoneContainsCell(zone(r), 8 - 1 - 1, 3)).toBe(true); // was (3, 1)
    expect(zoneContainsCell(zone(r), 8 - 1 - 2, 3)).toBe(false); // (3, 2) was not in the zone
    expect(zone(r).cells).toHaveLength(5);
  });
});
