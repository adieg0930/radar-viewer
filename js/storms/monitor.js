// Keeps the storm analysis of the last few volumes: storm positions and motion
// from the radar's own storm table, everything else from Level II.
import { latest, keyTime } from '../data/s3.js';
import { readProduct, parseCells } from '../scan/products.js';
import { destination, inverse } from '../render/geo.js';

export const SCANS = 4; // volumes behind the updraft pulse
const MINUTE = 60000, NM = 1852, RAD = Math.PI / 180;

/** Storms without a motion take the average of the others, else `fallback` (degrees from). */
export function fillMotion(cells, fallback) {
  let x = 0, y = 0;
  for (const c of cells) {
    if (c.dir === null) continue;
    x += Math.sin(c.dir * RAD) * c.spd; y += Math.cos(c.dir * RAD) * c.spd;
  }
  const mean = x || y ? { dir: (Math.atan2(x, y) / RAD + 360) % 360, spd: Math.hypot(x, y) / cells.filter((c) => c.dir !== null).length } : fallback;
  return cells.map((c) => (c.dir === null ? { ...c, ...mean, assumed: true } : c));
}

/** The same storm on every scan: same ID, not jumped more than 25 km. */
function historyOf(scans, s) {
  return scans.map((scan) => {
    const was = scan.storms.find((x) => x.ident === s.ident);
    return { time: scan.time, storm: was && inverse(was.lat, was.lon, s.lat, s.lon).s < 25000 ? was : null };
  });
}

/** Column depth of the newest scan's storms against the scan before. `scans` run oldest to newest. */
export function pulses(scans) {
  const now = scans.at(-1);
  if (!now) return [];
  return now.storms.filter((s) => s.column.kft !== null).map((s) => {
    const history = historyOf(scans, s).map((h) => ({ time: h.time, kft: h.storm?.column.kft ?? null }));
    const before = history.at(-2);
    const known = before && before.kft !== null && now.time - before.time <= 12 * MINUTE;
    return {
      ident: s.ident, lat: s.lat, lon: s.lon, kft: s.column.kft, atLeast: s.column.atLeast,
      change: known ? s.column.kft - before.kft : null, minutes: known ? Math.round((now.time - before.time) / MINUTE) : null,
      history: history.map((h) => h.kft),
    };
  }).filter((p) => p.history.some((v) => v > 0));
}

// what counts as a signal: this viewer's choices, apart from the microburst and MARC wind values
export const COLLAPSE = { drop: 1500, vilDrop: 10, minVil: 30, marc: 25, outflow: 20 }; // m, kg/m², m/s

/**
 * Storms of the newest scan with a falling core, mid-level convergence or strong
 * spreading wind at the ground. A core has fallen when both its 50 dBZ top and
 * its VIL are well below the highest of the two scans before.
 */
export function collapses(scans) {
  const now = scans.at(-1);
  if (!now) return [];
  return now.storms.filter((s) => s.core).map((s) => {
    const before = historyOf(scans, s).slice(-3, -1)
      .filter((h) => h.storm?.core && now.time - h.time <= 16 * MINUTE).map((h) => h.storm.core);
    const core = s.core;
    // a top above the highest beam is not known, so no drop can be measured from it
    const seen = before.filter((c) => !c.open && c.vil >= COLLAPSE.minVil && c.top50 > 0);
    let drop = 0, vilDrop = 0;
    if (seen.length && !core.open) {
      drop = Math.max(...seen.map((c) => c.top50)) - core.top50;
      vilDrop = Math.max(...seen.map((c) => c.vil)) - core.vil;
    }
    return {
      ident: s.ident, lat: s.lat, lon: s.lon, drop, vilDrop,
      falling: drop >= COLLAPSE.drop && vilDrop >= COLLAPSE.vilDrop,
      marc: core.marc >= COLLAPSE.marc ? core.marc : null,
      outflow: core.outflow >= COLLAPSE.outflow ? core.outflow : null,
    };
  }).filter((c) => c.falling || c.marc || c.outflow);
}

export class StormMonitor {
  /**
   * list2(site, time) / list3(site, code, time): keys of a day. bytes3(key).
   * analyze(key, storms) -> {time, storms}. motion() -> {dir, spd}.
   */
  constructor({ list2, list3, bytes3, analyze, motion, onChange }) {
    Object.assign(this, { list2, list3, bytes3, analyze, motion, onChange });
    this.done = new Map(); // Level II key -> Promise<result>
    this.tables = new Map(); // Level III key -> Promise<product>
    this.token = 0;
    this.clear();
  }

  clear() {
    this.token++;
    Object.assign(this, { site: null, scans: [], busy: false, error: '', request: '', next: null });
  }

  /** The storm table made for the volume that started at `time`, or null. */
  async cells(site, time) {
    const keys = await latest((t) => this.list3(site, 'NCR', t), time + 12 * MINUTE, 6);
    for (const key of keys.filter((k) => keyTime(k) >= time - MINUTE)) {
      let table = this.tables.get(key);
      if (!table) {
        table = this.bytes3(key).then(readProduct);
        this.tables.set(key, table);
        table.catch(() => this.tables.delete(key));
      }
      const product = await table;
      if (Math.abs(product.time - time) > 150000) continue;
      return parseCells(product).map((c) => {
        const [lat, lon] = destination(product.lat, product.lon, c.azm, c.rng * NM);
        return { ...c, lat, lon };
      });
    }
    return null;
  }

  scan(site, key) {
    let p = this.done.get(key);
    if (!p) {
      p = this.cells(site, keyTime(key)).then((cells) => (cells ? this.analyze(key, fillMotion(cells, this.motion())) : null));
      this.done.set(key, p);
      // nothing yet (a table still on its way) or a failure: ask again later
      p.then((r) => r || this.done.delete(key), () => this.done.delete(key));
      if (this.done.size > 40) this.done.delete(this.done.keys().next().value);
    }
    return p;
  }

  /** Analyze the newest `count` volumes at or before `time`, newest first. */
  async update(site, time, count) {
    const request = `${site}:${Math.floor(time / MINUTE)}:${count}`;
    if (site !== this.site) this.clear();
    // one pass at a time; the latest request made meanwhile runs next
    else if (this.busy) { this.next = request === this.request ? null : [site, time, count]; return; }
    if (request === this.request) return;
    const token = ++this.token;
    Object.assign(this, { site, request, busy: true, error: '' });
    this.onChange();
    try {
      const keys = await latest((t) => this.list2(site, t), time, count);
      if (token !== this.token) return;
      if (!keys.length || time - keyTime(keys.at(-1)) > 30 * MINUTE) throw new Error('no volume near that time');
      const scans = [];
      for (const key of [...keys].reverse()) {
        const result = await this.scan(site, key);
        if (token !== this.token) return;
        if (result) scans.unshift(result);
        // wait for the whole set before replacing what is shown, unless nothing is
        if (result && (this.scans.length === 0 || scans.length >= this.scans.length)) { this.scans = [...scans]; this.onChange(); }
      }
      this.scans = scans;
      if (!scans.length) throw new Error('no storm table for that time');
    } catch (e) {
      if (token !== this.token) return;
      this.error = e.message;
      this.scans = [];
      this.request = ''; // try again on the next call
    }
    this.busy = false;
    this.onChange();
    const next = this.next;
    this.next = null;
    if (next) await this.update(...next);
  }
}
