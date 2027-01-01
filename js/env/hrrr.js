// HRRR analyses from the public Zarr copy on AWS (s3://hrrrzarr). The grid is
// stored in squares of 150 x 150 points (450 km), one small file per variable
// and level, so the area round a radar can be read once and then looked up
// from memory. No request limit applies.
import { unblosc } from './blosc.js';

export const HRRR_URL = 'https://hrrrzarr.s3.amazonaws.com';
const LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200];
const SURFACE = [['surface', 'HGT'], ['surface', 'PRES'], ['2m_above_ground', 'TMP'], ['2m_above_ground', 'DPT']];
const HOUR = 3600000, CHUNK = 150, NX = 1799, NY = 1059, STEP = 3000;
const OLDEST = 4; // hours an analysis may lag the time asked for

// Lambert conformal grid of the model (sphere, one standard parallel at 38.5 N)
const RAD = Math.PI / 180, R = 6371229, LAT0 = 38.5 * RAD, LON0 = -97.5;
const N = Math.sin(LAT0);
const F = (Math.cos(LAT0) * Math.tan(Math.PI / 4 + LAT0 / 2) ** N) / N;
const rho = (lat) => (R * F) / Math.tan(Math.PI / 4 + (lat * RAD) / 2) ** N;
const project = (lat, lon) => {
  const a = N * ((((lon - LON0 + 540) % 360) - 180) * RAD);
  return [rho(lat) * Math.sin(a), rho(38.5) - rho(lat) * Math.cos(a)];
};
const [X0, Y0] = project(21.138123, -122.719528); // first grid point

/** Nearest grid point {col, row}, or null outside the model area. */
export function gridPoint(lat, lon) {
  const [x, y] = project(lat, lon);
  const col = Math.round((x - X0) / STEP), row = Math.round((y - Y0) / STEP);
  return col >= 0 && col < NX && row >= 0 && row < NY ? { col, row } : null;
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout?.(30000) });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** 16-bit floats -> 32-bit. */
function widen(half) {
  const out = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) {
    const h = half[i], e = (h >> 10) & 31, m = h & 1023;
    const v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1024 + m) * 2 ** (e - 25);
    out[i] = h & 0x8000 ? -v : v;
  }
  return out;
}

/** Chunk bytes -> the 150 x 150 values. Older analyses are stored in 16 bits. */
export function values(bytes) {
  const raw = unblosc(bytes);
  const n = CHUNK * CHUNK;
  if (raw.length === n * 4) return new Float32Array(raw.buffer, raw.byteOffset, n);
  if (raw.length === n * 2) return widen(new Uint16Array(raw.slice().buffer, 0, n));
  throw new Error('unexpected chunk size');
}

export class Hrrr {
  constructor({ get = download, now = () => Date.now(), onLoad = () => {} } = {}) {
    Object.assign(this, { get, now, onLoad });
    this.days = new Map(); // "sfc/20261231" -> {read, hours: Promise<Set>}
    this.tiles = new Map(); // "hour:cj.ci" -> {tile, promise, failed}
    this.hours = new Map(); // hour -> analysis hour found for it
    this.unready = new Map(); // analysis hour -> when a file of it was last missing
    this.winds = new Map(); // url -> values
  }

  /** Hours of a day that have an analysis in one of the two file sets. */
  listed(set, day) {
    const key = `${set}/${day}`;
    let entry = this.days.get(key);
    if (!entry || this.now() - entry.read > 180000) {
      const hours = this.get(`${HRRR_URL}/?list-type=2&prefix=${key}/&delimiter=/`)
        .then((b) => new Set([...new TextDecoder().decode(b ?? new Uint8Array()).matchAll(/_(\d\d)z_anl\.zarr\//g)].map((m) => +m[1])));
      entry = { read: this.now(), hours };
      this.days.set(key, entry);
      hours.catch(() => this.days.delete(key));
    }
    return entry.hours;
  }

  /** Newest analysis (hours since 1970) at or before the hour of `time`, or null. */
  async analysis(time) {
    const want = Math.round(time / HOUR);
    for (let h = want; h >= want - OLDEST; h--) {
      if (h * HOUR > this.now() || this.now() - this.unready.get(h) < 180000) continue;
      const d = new Date(h * HOUR).toISOString();
      const day = d.slice(0, 10).replaceAll('-', ''), hour = +d.slice(11, 13);
      const [a, b] = await Promise.all([this.listed('sfc', day), this.listed('prs', day)]);
      if (a.has(hour) && b.has(hour)) return h;
    }
    return null;
  }

  path(hour, set, level, name, chunk) {
    const d = new Date(hour * HOUR).toISOString();
    const day = d.slice(0, 10).replaceAll('-', '');
    return `${HRRR_URL}/${set}/${day}/${day}_${d.slice(11, 13)}z_anl.zarr/${level}/${name}/${level}/${name}/${chunk}`;
  }

  /** All values for one square of one analysis; throws if any file is missing. */
  async read(hour, chunk) {
    const wanted = [
      ...SURFACE.map(([level, name]) => ({ id: `${level}.${name}`, url: this.path(hour, 'sfc', level, name, chunk) })),
      ...LEVELS.flatMap((p) => ['TMP', 'DPT', 'HGT'].map((name) => ({ id: `${p}.${name}`, url: this.path(hour, 'prs', `${p}mb`, name, chunk) }))),
    ];
    const tile = {};
    let next = 0, broken = false;
    const worker = async () => {
      while (next < wanted.length && !broken) {
        const { id, url } = wanted[next++];
        try {
          const bytes = await this.get(url);
          if (!bytes) throw new Error('not there yet');
          tile[id] = values(bytes);
        } catch (e) { broken = true; throw e; }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    return tile;
  }

  /** The stored square for an analysis, starting to read it if need be. */
  square(hour, chunk) {
    const id = `${hour}:${chunk}`;
    let s = this.tiles.get(id);
    if (s?.failed && this.now() - s.failed > 180000) s = null;
    if (s) { this.tiles.delete(id); this.tiles.set(id, s); } // last used goes to the back
    if (!s) {
      s = { tile: null, failed: 0 };
      s.promise = this.read(hour, chunk).then((tile) => { s.tile = tile; }, (e) => {
        s.failed = this.now();
        // an analysis is listed as soon as its first file arrives, minutes
        // before its last one: pass over it and take the one before
        if (e.message === 'not there yet') { this.unready.set(hour, this.now()); this.hours.clear(); }
      }).then(() => this.onLoad());
      this.tiles.set(id, s);
      // a square is about 6 MB once unpacked
      if (this.tiles.size > 10) this.tiles.delete(this.tiles.keys().next().value);
    }
    return s;
  }

  /** Which analysis serves `time`; remembered so the cursor can look it up at once. */
  find(time) {
    const want = Math.round(time / HOUR);
    let f = this.hours.get(want);
    // a newer analysis may have arrived since the last look
    if (!f || (f.hour !== want && !f.pending && this.now() - f.read > 180000)) {
      f = { hour: f?.hour, read: this.now(), pending: true };
      this.hours.set(want, f);
      f.promise = this.analysis(time).then((h) => h, () => null).then((h) => {
        f.pending = false;
        f.hour = h;
        this.onLoad();
      });
    }
    return f;
  }

  /**
   * The profile at a place from what is in memory: {profile}, {loading: true}
   * while its square is on the way, or {none: true} where HRRR cannot help.
   */
  peek(lat, lon, time) {
    const at = gridPoint(lat, lon);
    if (!at) return { none: true };
    const f = this.find(time);
    if (f.hour === undefined) return { loading: true };
    if (f.hour === null) return { none: true };
    const chunk = `${Math.floor(at.row / CHUNK)}.${Math.floor(at.col / CHUNK)}`;
    let s = this.square(f.hour, chunk);
    if (!s.tile) return s.failed ? { none: true } : { loading: true };
    const profile = this.column(s.tile, (at.row % CHUNK) * CHUNK + (at.col % CHUNK), f.hour * HOUR);
    return profile ? { profile } : { none: true };
  }

  /** peek(), after waiting for whatever has to be read. */
  async at(lat, lon, time) {
    let p = this.peek(lat, lon, time);
    for (let i = 0; p.loading && i < 6; i++) {
      const f = this.find(time);
      if (f.hour === undefined) await f.promise;
      else {
        const { row, col } = gridPoint(lat, lon);
        await this.square(f.hour, `${Math.floor(row / CHUNK)}.${Math.floor(col / CHUNK)}`).promise;
      }
      p = this.peek(lat, lon, time);
    }
    return p;
  }

  column(tile, i, valid) {
    const v = (id) => { const x = tile[id][i]; return x > -9000 ? x : NaN; };
    const elev = v('surface.HGT');
    const levels = [{ z: elev + 2, p: v('surface.PRES') / 100, t: v('2m_above_ground.TMP') - 273.15, td: v('2m_above_ground.DPT') - 273.15 }];
    for (const p of LEVELS) {
      const z = v(`${p}.HGT`);
      if (z > elev + 2) levels.push({ z, p, t: v(`${p}.TMP`) - 273.15, td: v(`${p}.DPT`) - 273.15 });
    }
    const good = levels.filter((l) => Number.isFinite(l.z + l.p + l.t + l.td)).sort((a, b) => a.z - b.z);
    return good.length < 3 ? null : { elev, valid, levels: good, source: 'HRRR' };
  }

  /**
   * Mean wind speed (m/s) from the ground to 5000 ft above it at a place:
   * {speed, valid}, or null where HRRR cannot help.
   */
  async lowWind(lat, lon, time) {
    const { profile } = await this.at(lat, lon, time);
    if (!profile) return null;
    const { hour } = this.find(time);
    const at = gridPoint(lat, lon);
    const chunk = `${Math.floor(at.row / CHUNK)}.${Math.floor(at.col / CHUNK)}`;
    const i = (at.row % CHUNK) * CHUNK + (at.col % CHUNK);
    const speed = async (set, level) => {
      const [u, v] = await Promise.all(['UGRD', 'VGRD'].map((name) => this.wind(this.path(hour, set, level, name, chunk))));
      return Math.hypot(u[i], v[i]);
    };
    const levels = profile.levels.filter((l) => LEVELS.includes(l.p) && l.z <= profile.elev + 1524);
    const speeds = await Promise.all([speed('sfc', '10m_above_ground'), ...levels.map((l) => speed('prs', `${l.p}mb`))]);
    const good = speeds.filter((s) => s < 200);
    return good.length ? { speed: good.reduce((a, b) => a + b, 0) / good.length, valid: hour * HOUR } : null;
  }

  /**
   * Some fields over the square reaching `km` from a place, read file by file:
   * {lat, lon, valid, get(name, lat, lon)}, or null where HRRR cannot help.
   * `wanted` is [set, level folder, variable] for each.
   */
  async area(lat, lon, time, km, wanted) {
    const at = gridPoint(lat, lon);
    if (!at) return null;
    const f = this.find(time);
    if (f.pending) await f.promise;
    const { hour } = f;
    if (hour === null || hour === undefined) return null;
    const reach = Math.ceil((km * 1000) / STEP);
    const range = (mid, n) => {
      const a = Math.floor(Math.max(0, mid - reach) / CHUNK), b = Math.floor(Math.min(n - 1, mid + reach) / CHUNK);
      return Array.from({ length: b - a + 1 }, (_, i) => a + i);
    };
    const squares = new Map();
    await Promise.all(range(at.row, NY).flatMap((j) => range(at.col, NX).map(async (i) => {
      const got = await Promise.all(wanted.map(([set, level, name]) => this.wind(this.path(hour, set, level, name, `${j}.${i}`))));
      squares.set(`${j}.${i}`, Object.fromEntries(wanted.map(([, , name], k) => [name, got[k]])));
    })));
    return {
      lat,
      lon,
      valid: hour * HOUR,
      get(name, la, lo) {
        const p = gridPoint(la, lo);
        const square = p && squares.get(`${Math.floor(p.row / CHUNK)}.${Math.floor(p.col / CHUNK)}`);
        const x = square ? square[name][(p.row % CHUNK) * CHUNK + (p.col % CHUNK)] : NaN;
        return x > -9000 ? x : NaN;
      },
    };
  }

  /** One file of one field, kept once read. */
  wind(url) {
    let p = this.winds.get(url);
    if (!p) {
      p = this.get(url).then((bytes) => {
        if (!bytes) throw new Error('not there yet');
        return values(bytes);
      });
      this.winds.set(url, p);
      p.catch(() => this.winds.delete(url));
      if (this.winds.size > 120) this.winds.delete(this.winds.keys().next().value);
    }
    return p;
  }

  /** Read the squares within `km` of a place in the background. */
  async preload(lat, lon, time, km = 150) {
    const f = this.find(time);
    await f.promise;
    if (f.hour === null || f.hour === undefined) return;
    const dLat = km / 111, dLon = km / (111 * Math.cos(lat * RAD));
    const chunks = new Set();
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
      const at = gridPoint(lat + a * dLat, lon + b * dLon);
      if (at) chunks.add(`${Math.floor(at.row / CHUNK)}.${Math.floor(at.col / CHUNK)}`);
    }
    for (const chunk of chunks) { // one at a time
      await this.square(f.hour, chunk).promise;
      if (this.unready.has(f.hour) && this.now() - this.unready.get(f.hour) < 180000) return; // the next look takes an older one
    }
  }
}
