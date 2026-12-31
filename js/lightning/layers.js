// Lightning layers: which files cover a time window, loading them, and drawing.
import { rpcWorker } from '../data/rpc.js';
import { listKeys, fetchObject } from '../data/s3.js';

export const LIGHTNING = [
  { id: 'glm', name: 'GLM flashes (total lightning, satellite)', short: 'GLM flashes' },
  { id: 'cg1', name: 'Cloud-to-ground density, 1 min (NLDN)', short: 'CG density 1 min', minutes: 1 },
  { id: 'cg5', name: 'Cloud-to-ground density, 5 min (NLDN)', short: 'CG density 5 min', minutes: 5 },
  { id: 'cg15', name: 'Cloud-to-ground density, 15 min (NLDN)', short: 'CG density 15 min', minutes: 15 },
  { id: 'cg30', name: 'Cloud-to-ground density, 30 min (NLDN)', short: 'CG density 30 min', minutes: 30 },
];

/** GOES satellite number that serves a longitude at a given time. */
export function glmSatellite(lon, time) {
  if (lon < -106) return time < Date.UTC(2023, 0, 4) ? 17 : 18;
  return time < Date.UTC(2025, 3, 7) ? 16 : 19;
}

/** Start time of a GLM file from its "_sYYYYDDDHHMMSSt" field. */
export function glmTime(key) {
  const m = /_s(\d{4})(\d{3})(\d\d)(\d\d)(\d\d)(\d)_/.exec(key);
  return m ? Date.UTC(+m[1], 0, +m[2], +m[3], +m[4], +m[5], +m[6] * 100) : 0;
}
const mrmsTime = (key) => {
  const m = /_(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\./.exec(key);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
};

let worker;
const decode = (type, bytes) => {
  worker ??= rpcWorker(new URL('./worker.js', import.meta.url));
  return worker({ type, args: { bytes } });
};

const cache = new Map(); // key -> Promise<decoded>
function load(bucket, key, type) {
  let p = cache.get(key);
  if (!p) {
    p = fetchObject(bucket, key).then((b) => decode(type, b)).catch((e) => { cache.delete(key); throw e; });
    cache.set(key, p);
    if (cache.size > 600) cache.delete(cache.keys().next().value);
  }
  return p;
}

const listCache = new Map(); // prefix -> {at, promise}
function list(bucket, prefix) {
  const hit = listCache.get(bucket + prefix);
  if (hit && Date.now() - hit.at < 20000) return hit.promise;
  const promise = listKeys(bucket, prefix).catch((e) => { listCache.delete(bucket + prefix); throw e; });
  listCache.set(bucket + prefix, { at: Date.now(), promise });
  if (listCache.size > 60) listCache.delete(listCache.keys().next().value);
  return promise;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

async function glmWindow(time, minutes, lon) {
  const bucket = `glm${glmSatellite(lon, time)}`;
  const from = time - minutes * 60000;
  const prefixes = new Set([from, time].map((t) => {
    const d = new Date(t), day = Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
    return `GLM-L2-LCFA/${d.getUTCFullYear()}/${pad(day, 3)}/${pad(d.getUTCHours())}/`;
  }));
  const keys = (await Promise.all([...prefixes].map((p) => list(bucket, p)))).flat()
    .filter((k) => glmTime(k) > from - 20000 && glmTime(k) <= time);
  const files = [];
  for (let i = 0; i < keys.length; i += 6) { // a few downloads at a time
    files.push(...await Promise.all(keys.slice(i, i + 6).map(async (k) => ({ t: glmTime(k), xy: await load(bucket, k, 'glm') }))));
  }
  const newest = keys.length ? Math.max(...keys.map(glmTime)) + 20000 : 0;
  return { type: 'glm', files, end: time, from, newest, count: files.reduce((n, f) => n + f.xy.length / 2, 0) };
}

async function cgGrid(time, minutes) {
  const name = `NLDN_CG_${pad(minutes, 3)}min_AvgDensity_00.00`;
  const day = (t) => new Date(t).toISOString().slice(0, 10).replaceAll('-', '');
  let keys = [];
  for (const t of [time, time - 86400000]) {
    keys = (await list('mrms', `CONUS/${name}/${day(t)}/`)).filter((k) => mrmsTime(k) <= time);
    if (keys.length) break;
  }
  const key = keys.sort().pop();
  // anything older than 10 minutes would be misleading next to the radar
  if (!key || time - mrmsTime(key) > 600000) return { type: 'cg', cells: new Float32Array(0), valid: 0, count: 0 };
  const cells = await load('mrms', key, 'grib');
  return { type: 'cg', cells, valid: mrmsTime(key), count: cells.length / 3 };
}

export function loadLightning(id, { time, lon, glmMinutes }) {
  const layer = LIGHTNING.find((l) => l.id === id);
  return id === 'glm' ? glmWindow(time, glmMinutes, lon) : cgGrid(time, layer.minutes);
}

const hhmm = (t) => new Date(t).toISOString().slice(11, 16);
export function describe(data) {
  if (!data) return 'loading…';
  if (data.error) return data.error;
  if (data.type === 'glm') return data.newest ? `${data.count} · ${hhmm(data.from)}–${hhmm(data.end)}Z` : 'no data';
  return data.valid ? `${data.count} cells · ${hhmm(data.valid)}Z` : 'no data';
}

/** project(lon, lat) -> [x, y] in CSS pixels. */
export function drawLightning(ctx, rect, data, project, zoom) {
  if (!data || data.error) return;
  const inside = (x, y) => x >= rect.x - 4 && x <= rect.x + rect.w + 4 && y >= rect.y - 4 && y <= rect.y + rect.h + 4;
  if (data.type === 'glm') {
    const r = zoom < 6 ? 2.5 : 4;
    // oldest first so the newest flashes sit on top
    for (const file of [...data.files].sort((a, b) => a.t - b.t)) {
      const age = (data.end - file.t) / 60000;
      ctx.strokeStyle = age < 1 ? '#ffffff' : age < 3 ? '#fff23a' : age < 5 ? '#ff9a1f' : '#ff3b30';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < file.xy.length; i += 2) {
        const [x, y] = project(file.xy[i], file.xy[i + 1]);
        if (!inside(x, y)) continue;
        ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
      }
      ctx.stroke();
    }
    return;
  }
  const c = data.cells;
  for (let i = 0; i < c.length; i += 3) {
    const [x, y] = project(c[i] - 0.005, c[i + 1] + 0.005);
    const [x2, y2] = project(c[i] + 0.005, c[i + 1] - 0.005);
    if (!inside(x, y)) continue;
    const v = c[i + 2];
    ctx.fillStyle = v < 0.1 ? '#ffe94a' : v < 0.3 ? '#ff9a1f' : v < 0.7 ? '#ff3b30' : '#ff3bf0';
    const w = Math.max(3, x2 - x), h = Math.max(3, y2 - y);
    ctx.fillRect((x + x2 - w) / 2, (y + y2 - h) / 2, w, h);
  }
}
