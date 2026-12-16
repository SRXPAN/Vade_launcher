/** Three-way merge of plain JSON values: keeps an editor's unsaved changes when the saved copy changes underneath. */

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Structural equality of JSON values (key order ignored, `undefined` fields = missing). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!jsonEqual(a[k], b[k])) return false;
    return true;
  }
  return false;
}

/** The list's items by their string / number `id`, or null when the items cannot be told apart by id. */
function byId(list: unknown[]): Map<string | number, Obj> | null {
  const map = new Map<string | number, Obj>();
  for (const item of list) {
    const id = isObj(item) ? item.id : undefined;
    if ((typeof id !== 'string' && typeof id !== 'number') || map.has(id)) return null;
    map.set(id, item as Obj);
  }
  return map;
}

/**
 * Applies the changes `base -> mine` on top of `theirs`. Only one side changed a value: that change is taken. Both did:
 * objects merge field by field, lists of items with an `id` merge item by item (an item edited on one side survives its
 * deletion on the other), anything else keeps `mine`: the person at the keyboard wins.
 */
export function merge3<T>(base: T, mine: T, theirs: T): T {
  if (jsonEqual(mine, theirs) || jsonEqual(mine, base)) return theirs;
  if (jsonEqual(theirs, base)) return mine;

  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = byId(Array.isArray(base) ? base : []);
    const m = byId(mine);
    const t = byId(theirs);
    if (!b || !m || !t) return mine;
    const out: unknown[] = [];
    for (const [id, item] of m) {
      const their = t.get(id);
      const orig = b.get(id);
      if (their) out.push(orig ? merge3(orig, item, their) : item);
      else if (!orig || !jsonEqual(orig, item)) out.push(item);
    }
    for (const [id, item] of t) {
      if (m.has(id)) continue;
      const orig = b.get(id);
      if (!orig || !jsonEqual(orig, item)) out.push(item);
    }
    return out as T;
  }

  if (isObj(mine) && isObj(theirs)) {
    const b: Obj = isObj(base) ? base : {};
    const out: Obj = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = merge3(b[k], (mine as Obj)[k], (theirs as Obj)[k]);
      if (v !== undefined) out[k] = v;
    }
    return out as T;
  }
  return mine;
}
