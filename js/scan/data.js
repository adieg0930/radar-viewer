// Collects the storm cell and mesocyclone volumes of the last hour and fills in
// everything the SCAN tables show.
import { listL3, latest, fetchObject, keyTime } from '../data/s3.js';
import { parseLevel3 } from '../decode/level3.js';
import { loadLightning } from '../lightning/layers.js';
import { destination } from '../render/geo.js';
import { readProduct, parseCells, parseMesos } from './products.js';
import { vilGrid, vilAround, probabilities, countyAt } from './tables.js';
import { ModelPoints } from './env.js';

const NM = 1852, CG_RADIUS = 10000;
export const HOUR = 3600000, QUARTER = 900000;

/** Time window of the trend graphs: one hour, ending on the next quarter hour. */
export function trendWindow(time) {
  const end = Math.ceil(time / QUARTER) * QUARTER;
  return { start: end - HOUR, end };
}

/** Cloud-to-ground strikes per minute within 10 km, from [lon, lat, flashes/km²/min, ...]. */
export function strikeRate(cells, lat, lon) {
  const kmPerDeg = 111.195, k = Math.cos((lat * Math.PI) / 180);
  const reach = CG_RADIUS / 1000;
  let rate = 0;
  for (let i = 0; i < cells.length; i += 3) {
    const dy = (cells[i + 1] - lat) * kmPerDeg;
    if (Math.abs(dy) > reach) continue;
    const dx = (cells[i] - lon) * kmPerDeg * k;
    if (dx * dx + dy * dy <= reach * reach) rate += cells[i + 2] * (0.01 * kmPerDeg) ** 2 * k;
  }
  return rate;
}

const nearest = (keys, t, within) => {
  let best = null;
  for (const k of keys) if (Math.abs(keyTime(k) - t) <= within && (!best || Math.abs(keyTime(k) - t) < Math.abs(keyTime(best) - t))) best = k;
  return best;
};

export const SERVICES = {
  keys: (site, code, time, count) => latest((t) => listL3(site, code, t), time, count),
  bytes: (key) => fetchObject('l3', key),
  lightning: (time, lon) => loadLightning('cg5', { time, lon }),
  counties: async () => {
    const res = await fetch(new URL('../../data/county_names.json', import.meta.url));
    if (!res.ok) throw new Error('Missing data/county_names.json');
    return res.json();
  },
  model: new ModelPoints(),
  now: () => Date.now(),
};

export class ScanData {
  constructor(services = SERVICES) {
    this.s = services;
    this.seq = 0;
    this.raw = new Map(); // NCR key -> Promise<volume as the radar reports it>
    this.done = new Map(); // NCR key -> volume with model, lightning and county values
  }

  /**
   * Load the volume shown at `time` and the hour before it.
   * `onUpdate({current, history, loading, problems})` runs as data arrives.
   */
  async load(site, time, onUpdate) {
    const seq = ++this.seq;
    const live = () => seq === this.seq;
    // product files are stamped when made, several minutes after the volume starts
    const [ncr, nmd, dvl] = await Promise.all([
      this.s.keys(site, 'NCR', time + 8 * 60000, 24),
      this.s.keys(site, 'NMD', time + 8 * 60000, 24),
      this.s.keys(site, 'DVL', time + 8 * 60000, 24),
    ]);
    if (!live()) return;
    let i = ncr.length - 1, current = null;
    while (i >= 0 && !current) {
      const v = await this.volume(ncr[i], nmd, dvl);
      if (!live()) return;
      if (v.time <= time + 90000) current = v; else i--;
    }
    if (!current || time - current.time > HOUR / 2) {
      onUpdate({ current: null, history: [], loading: false, problems: [] });
      return;
    }
    const problems = new Set();
    const history = [];
    const report = (loading) => live() && onUpdate({ current: history[history.length - 1], history: history.slice(), loading, problems: [...problems] });
    // newest first: the table can be read while the older volumes fill in
    const { start } = trendWindow(current.time);
    for (let k = i; k >= 0; k--) {
      const key = ncr[k];
      if (keyTime(key) < start) break;
      let v;
      try {
        // older volumes only feed the graphs, so they may share a nearby model point
        v = await this.complete(key, await this.volume(key, nmd, dvl), problems, k === i ? 0 : 0.25);
      } catch (e) {
        if (k === i) throw e;
        problems.add('some older volumes could not be read');
        continue;
      }
      if (!live()) return;
      history.unshift(v);
      if (k === i || (i - k) % 4 === 0) report(true);
    }
    report(false);
  }

  volume(key, nmdKeys, dvlKeys) {
    let p = this.raw.get(key);
    if (!p) {
      p = this.readVolume(key, nmdKeys, dvlKeys);
      this.raw.set(key, p);
      // a file still on its way for the newest volume: read it again next time
      p.then((v) => v.partial && this.raw.delete(key), () => this.raw.delete(key));
      if (this.raw.size > 80) this.raw.delete(this.raw.keys().next().value);
    }
    return p;
  }

  async readVolume(key, nmdKeys, dvlKeys) {
    const ncr = readProduct(await this.s.bytes(key));
    const place = (row) => {
      const [lat, lon] = destination(ncr.lat, ncr.lon, row.azm, row.rng * NM);
      return Object.assign(row, { lat, lon });
    };
    const t = keyTime(key);
    // the same volume's meso and VIL files are stamped within a few minutes
    const read = async (k) => {
      if (!k) return null;
      try { return await this.s.bytes(k); } catch { return null; }
    };
    const [nmdBytes, dvlBytes] = await Promise.all([read(nearest(nmdKeys, t, 150000)), read(nearest(dvlKeys, t, 150000))]);
    let mesos = null, grid = null;
    if (nmdBytes) {
      const nmd = readProduct(nmdBytes);
      if (Math.abs(nmd.time - ncr.time) < 120000) mesos = parseMesos(nmd).map(place);
    }
    if (dvlBytes) {
      try {
        const field = parseLevel3(dvlBytes);
        if (field && Math.abs(field.time - ncr.time) < 120000) grid = vilGrid(field);
      } catch { /* unreadable: the table shows no VIL based values */ }
    }
    const partial = (!mesos || !grid) && this.s.now() - ncr.time < 900000;
    return { time: ncr.time, vcp: ncr.vcp, lat: ncr.lat, lon: ncr.lon, cells: parseCells(ncr).map(place), mesos, grid, partial };
  }

  /** Add model, lightning and county values to a volume. */
  async complete(key, volume, problems, near = 0) {
    const cached = this.done.get(key);
    if (cached) return cached;
    let ok = true;
    const attempt = async (what, run) => {
      try { return await run(); } catch (e) {
        ok = false;
        problems.add(/request limit/.test(e.message) ? e.message : `${what} unavailable`);
        return null;
      }
    };
    const places = volume.cells;
    const [env, lightning, counties] = await Promise.all([
      places.length ? attempt('model values', () => this.s.model.at(places, volume.time, near)) : [],
      places.length ? attempt('lightning', () => this.s.lightning(Math.min(volume.time + 300000, this.s.now()), volume.lon)) : null,
      attempt('county names', () => (this.counties ??= this.s.counties().catch((e) => { this.counties = null; throw e; }))),
    ]);
    const county = (r) => (counties ? countyAt(counties, r.lat, r.lon) : null);
    const cells = volume.cells.map((c, n) => {
      const around = volume.grid ? vilAround(volume.grid, c.azm, c.rng) : { maxvil: null, isvg20: null };
      const e = env?.[n] ?? null;
      return {
        ...c,
        ...probabilities(around, c.lon, e),
        cape: e?.cape ?? null,
        sreh: e?.sreh ?? null,
        pPos: null, // no public source for strike polarity
        cgRate: lightning?.valid ? strikeRate(lightning.cells, c.lat, c.lon) : null,
        county: county(c),
      };
    });
    if (!volume.grid) problems.add('no VIL grid for some volumes');
    const out = {
      time: volume.time, vcp: volume.vcp, lat: volume.lat, lon: volume.lon,
      cells, mesos: volume.mesos?.map((m) => ({ ...m, county: county(m) })) ?? null,
    };
    if (ok && !volume.partial) this.done.set(key, out); // otherwise try again next time
    if (this.done.size > 80) this.done.delete(this.done.keys().next().value);
    return out;
  }

  cancel() { this.seq++; }
}
