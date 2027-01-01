// Finding, fetching and keeping MRMS grids.
import { listKeys, fetchObject } from '../data/s3.js';
import { rpcWorker } from '../data/rpc.js';
import { folderOf } from './catalog.js';

export function mrmsTime(key) {
  const m = /_(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\./.exec(key);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
}
const day = (t) => new Date(t).toISOString().slice(0, 10).replaceAll('-', '');

/** How old a file may be and still stand for a moment. */
export const maxAge = (p) => (p.every <= 2 ? 20 : p.every <= 10 ? 40 : p.every <= 30 ? 75 : 150) * 60000;

const lists = new Map(); // prefix -> {at, promise}
function list(prefix) {
  const hit = lists.get(prefix);
  if (hit && Date.now() - hit.at < 30000) return hit.promise;
  const promise = listKeys('mrms', prefix).catch((e) => { lists.delete(prefix); throw e; });
  lists.set(prefix, { at: Date.now(), promise });
  if (lists.size > 40) lists.delete(lists.keys().next().value);
  return promise;
}

/** The newest file of a product at or before `time`, or null if none is close enough. */
export async function keyAt(region, p, km, time) {
  const folder = folderOf(p, km);
  for (const t of [time + 60000, time - 86400000]) {
    const keys = (await list(`${region}/${folder}/${day(t)}/`)).filter((k) => mrmsTime(k) <= time + 60000);
    if (!keys.length) continue;
    const key = keys.reduce((a, b) => (mrmsTime(b) > mrmsTime(a) ? b : a));
    return time - mrmsTime(key) <= maxAge(p) ? key : null;
  }
  return null;
}

let worker = null;
const grids = new Map(); // id -> {promise, size, field}
const BUDGET = 160e6; // bytes of decoded grid kept for loops and product switching

/** A decoded grid as a field the map can draw. `forget` frees what was made from old ones. */
export function loadGrid(key, p, widest, forget) {
  const id = `${key}|${widest}`;
  let hit = grids.get(id);
  if (hit) { grids.delete(id); grids.set(id, hit); return hit.promise; }
  hit = { size: 0, field: null };
  hit.promise = fetchObject('mrms', key).then(async (bytes) => {
    worker ??= rpcWorker(new URL('./worker.js', import.meta.url));
    const g = await worker({ args: { bytes, widest } }, [bytes.buffer]);
    hit.field = { ...g, grid: true, time: mrmsTime(key), product: `mrms:${p.id}`, table: p.table, kind: p.table, floor: p.floor };
    hit.size = g.levels.reduce((n, l) => n + l.data.byteLength, 0);
    let total = [...grids.values()].reduce((n, x) => n + x.size, 0);
    for (const [old, x] of grids) {
      if (total <= BUDGET) break;
      if (x === hit || !x.field) continue;
      grids.delete(old);
      total -= x.size;
      forget?.(x.field);
    }
    return hit.field;
  }).catch((e) => { grids.delete(id); throw e; });
  grids.set(id, hit);
  return hit.promise;
}
