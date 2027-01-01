// NOAA/CIMSS ProbSevere: a GeoJSON of storm outlines and next-hour probabilities, about every
// two minutes, CONUS only, in the public MRMS bucket.
import { listKeys, fetchObject, keyTime } from '../data/s3.js';

export const MAX_AGE = 10 * 60000; // older than this, a file says nothing about the frame on screen

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
const lines = (model) => Object.keys(model ?? {}).filter((k) => /^LINE\d+$/.test(k)).sort()
  .map((k) => String(model[k] ?? '').trim()).filter(Boolean);

/** The storms of one file. A probability the file does not give stays null. */
export function parseProbSevere(json) {
  const storms = [];
  for (const f of json.features ?? []) {
    const g = f.geometry;
    const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
    const rings = polys.map((p) => p?.[0]).filter((r) => r?.length > 2);
    if (!rings.length) continue;
    const prob = (model, property) => num(f.models?.[model]?.PROB) ?? num(f.properties?.[property]);
    const box = rings.flat().reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [180, 90, -180, -90]);
    storms.push({
      id: f.properties?.ID ?? null, rings, box,
      severe: prob('probsevere', 'ProbSevere'), hail: prob('probhail', 'ProbHail'),
      wind: prob('probwind', 'ProbWind'), tor: prob('probtor', 'ProbTor'),
      text: lines(f.models?.probsevere), torText: lines(f.models?.probtor),
    });
  }
  return storms;
}

/** The newest key at or just after `time` (a minute of slack), or null if none is recent enough. */
export function pickKey(keys, time) {
  let best = null;
  for (const k of keys) {
    const t = keyTime(k);
    if (k.endsWith('.json') && t <= time + 60000 && t >= time - MAX_AGE && (!best || t > keyTime(best))) best = k;
  }
  return best;
}

const day = (t) => new Date(t).toISOString().slice(0, 10).replaceAll('-', '');

async function unpack(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

export class ProbSevereFeed {
  constructor() { this.days = new Map(); this.files = new Map(); }

  async keys(d) {
    const hit = this.days.get(d);
    // today's folder keeps growing; a finished day does not
    if (hit && (Date.now() - hit.read < 30000 || (d < day(Date.now() - 3600000) && hit.keys.length))) return hit.keys;
    const keys = await listKeys('mrms', `ProbSevere/${d}/`);
    this.days.set(d, { keys, read: Date.now() });
    return keys;
  }

  /** {time, storms} for the frame at `time`, or null when NOAA has no file near it. */
  async at(time) {
    const days = [...new Set([day(time - MAX_AGE), day(time)])];
    const key = pickKey((await Promise.all(days.map((d) => this.keys(d)))).flat(), time);
    if (!key) return null;
    if (!this.files.has(key)) {
      const read = fetchObject('mrms', key).then(unpack).then((s) => ({ time: keyTime(key), storms: parseProbSevere(JSON.parse(s)) }));
      read.catch(() => this.files.delete(key));
      this.files.set(key, read);
      if (this.files.size > 60) this.files.delete(this.files.keys().next().value);
    }
    return this.files.get(key);
  }
}
