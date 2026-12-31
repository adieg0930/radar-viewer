// Column products on a 1° x 1 km polar grid: vertically integrated liquid (VIL),
// echo tops and the Stewart (1991) downdraft gust estimate made from the two.
import { sweepField, beamHeight, isValid, MISSING } from './field.js';
import { slantRange } from '../render/geo.js';

export const GRID = { nrays: 360, gate: 1000, maxRange: 200000 };
const MIN_DBZ = 18, CAP_DBZ = 56, TOP_DBZ = 18.5; // the WSR-88D values
const CORE_DBZ = 50; // what counts as the heavy core
const KT = 1.943844;

/**
 * VIL (kg/m²), echo top (m above the radar) and core height (m, the liquid-
 * weighted mean) of every grid cell, and `high`, the top of 50 dBZ (0 where
 * there is none). `sweeps` is one reflectivity sweep per tilt, lowest first.
 * `open` marks cells whose echo reaches the highest beam, where the top, and so
 * the VIL, is not all seen; `highOpen` the same for the 50 dBZ top.
 */
export function columns(vol, sweeps) {
  const { nrays, gate, maxRange } = GRID;
  const fields = sweeps.map((s) => sweepField(vol, s, 'REF')).filter(Boolean);
  if (!fields.length) return null;
  const ngates = Math.floor(maxRange / gate), cells = nrays * ngates, n = fields.length;
  const dbz = new Float32Array(n * cells).fill(NaN); // NaN: beam missing; -99: no echo
  const height = new Float64Array(n * ngates);
  fields.forEach((f, k) => {
    // the strongest gate in each cell, as the radar's own grid VIL takes it
    const best = dbz.subarray(k * cells, (k + 1) * cells);
    const cell = new Int32Array(f.ngates);
    const cos = Math.cos((f.elev * Math.PI) / 180);
    for (let j = 0; j < f.ngates; j++) {
      const g = Math.floor(((f.firstGate + j * f.gateSize) * cos) / gate);
      cell[j] = g < ngates ? g : -1;
    }
    for (let i = 0; i < f.nrays; i++) {
      const ray = Math.floor((((f.az[i] % 360) + 360) % 360) * (nrays / 360)) % nrays;
      for (let j = 0; j < f.ngates; j++) {
        if (cell[j] < 0) continue;
        const c = ray * ngates + cell[j];
        const v = isValid(f.data[i * f.ngates + j]) ? f.data[i * f.ngates + j] : -99;
        if (!(best[c] >= v)) best[c] = v;
      }
    }
    for (let g = 0; g < ngates; g++) height[k * ngates + g] = beamHeight(slantRange((g + 0.5) * gate, f.elev), f.elev);
  });

  const vil = new Float32Array(cells), top = new Float32Array(cells), core = new Float32Array(cells);
  const high = new Float32Array(cells);
  const open = new Uint8Array(cells), highOpen = new Uint8Array(cells);
  const h = new Float64Array(n), v = new Float64Array(n);
  for (let c = 0; c < cells; c++) {
    const g = c % ngates;
    let m = 0;
    for (let k = 0; k < n; k++) {
      const value = dbz[k * cells + c];
      if (!Number.isNaN(value)) { h[m] = height[k * ngates + g]; v[m] = value; m++; }
    }
    if (!m) continue;
    const z = (x) => (x >= MIN_DBZ ? 10 ** (Math.min(x, CAP_DBZ) / 10) : 0);
    let liquid = 0, moment = 0;
    const layer = (from, to, zz) => {
      if (!zz || !(to > from)) return;
      const w = 3.44e-6 * zz ** (4 / 7) * (to - from);
      liquid += w; moment += w * (from + to) / 2;
    };
    layer(0, h[0], z(v[0])); // the lowest beam stands for everything under it
    for (let k = 0; k + 1 < m; k++) layer(h[k], h[k + 1], (z(v[k]) + z(v[k + 1])) / 2);
    vil[c] = liquid;
    core[c] = liquid ? moment / liquid : 0;
    // highest height of `level` dBZ, part way up to the next beam
    const topOf = (level, out, unseen) => {
      let k = m - 1;
      while (k >= 0 && !(v[k] >= level)) k--;
      if (k < 0) return;
      if (k === m - 1) { out[c] = h[k]; unseen[c] = 1; return; }
      const f = v[k + 1] <= -99 ? 0.5 : (v[k] - level) / (v[k] - v[k + 1]);
      out[c] = h[k] + f * (h[k + 1] - h[k]);
    };
    topOf(TOP_DBZ, top, open);
    topOf(CORE_DBZ, high, highOpen);
  }
  return { nrays, ngates, gate, vil, top, core, high, open, highOpen };
}

/** Stewart's maximum downdraft (m/s) from VIL (kg/m²) and echo top (m). */
export const stewart = (vil, top) => Math.sqrt(Math.max(0, 20.628571 * vil - 3.125e-6 * top * top));

/**
 * Gust estimate (kt) as a field. `wind` is the mean model wind (m/s) of the
 * lowest 5000 ft, a third of which Stewart adds; null when there is none.
 */
export function gustField(vol, sweeps, wind) {
  const c = columns(vol, sweeps);
  if (!c) return null;
  const { nrays, ngates, gate } = c;
  const extra = wind ? wind.speed / 3 : 0;
  const data = new Float32Array(nrays * ngates).fill(MISSING);
  let gates = 0;
  for (let i = 0; i < data.length; i++) {
    // where the top is out of sight the estimate would be a guess
    if (c.open[i]) continue;
    const w = stewart(c.vil[i], c.top[i]);
    const kt = (w + extra) * KT;
    if (w > 0 && kt >= 25) { data[i] = kt; gates++; }
  }
  const az = Float32Array.from({ length: nrays }, (_, i) => ((i + 0.5) * 360) / nrays);
  return {
    kind: 'GUST', az, azWidth: 360 / nrays, data, nrays, ngates, firstGate: gate / 2, gateSize: gate, elev: 0,
    time: vol.time, lat: vol.site.lat, lon: vol.site.lon, alt: vol.site.alt, vcp: vol.vcp,
    nyquist: 0, nyq: new Float32Array(nrays), surface: true, wind, gates,
  };
}
