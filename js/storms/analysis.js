// Two looks inside each storm, from Level II dual polarization.
//
// Inflow arrow: from the middle of the heavy KDP area (lots of rain) to the
// middle of the high ZDR arc (a few big drops), lowest tilt. Its direction
// against storm motion tends to be near a right angle in tornadic supercells
// (Loeffler and Kumjian 2018; Loeffler et al. 2020).
//
// ZDR column: how far ZDR of 1 dB or more reaches above the 0 °C level, a sign
// of the updraft holding liquid drops aloft (after Snyder et al. 2015).
import { sweepField, resample, beamHeight, isValid, MISSING } from '../products/field.js';
import { kdp } from '../products/derived.js';
import { surfaceHeight } from '../products/isotherm.js';
import { inverse, slantRange } from '../render/geo.js';

const RAD = Math.PI / 180, KFT = 3.28084 / 1000;

export const INFLOW = {
  minDbz: 45,      // storms weaker than this are left alone
  maxRange: 100,   // km from the radar; farther out the lowest beam is too high
  reach: 20,       // km around the storm centre
  minCC: 0.93, step: 0.5,
  // thresholds rise from `start` while one solid patch of at least `area` km² is left
  zdr: { start: 2.0, top: 4.5, area: 4 },
  kdp: { start: 1.0, top: 4.5, area: 8 },
  minApart: 1, maxApart: 20, // km between the two centres
};
export const COLUMN = {
  zdr: 1.0, minDbz: 25, minCC: 0.8,
  maxRange: 150000, gate: 500, rays: 360,
  reach: 12,       // km around the storm centre
  area: 1,         // km²: a storm's depth must be reached over at least this much
  least: 1,        // kft: shallower than this is not drawn
};

/** East and north of the radar (km) for each storm centre. */
function places(vol, storms) {
  return storms.map((s) => {
    const { s: d, az } = inverse(vol.site.lat, vol.site.lon, s.lat, s.lon);
    return { x: (d / 1000) * Math.sin(az * RAD), y: (d / 1000) * Math.cos(az * RAD), range: d / 1000 };
  });
}
/** The storm a point belongs to: the nearest one, if within `reach` km; else -1. */
function owner(at, x, y, reach) {
  let best = -1, dist = reach * reach;
  for (let i = 0; i < at.length; i++) {
    const d = (at[i].x - x) ** 2 + (at[i].y - y) ** 2;
    if (d <= dist) { dist = d; best = i; }
  }
  return best;
}
const median = (a) => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };

/** Median of each gate and its eight neighbours; needs five of the nine. */
function smooth({ nrays, ngates, data }) {
  const out = new Float32Array(data.length).fill(MISSING), box = [];
  for (let r = 0; r < nrays; r++) {
    for (let g = 0; g < ngates; g++) {
      if (!isValid(data[r * ngates + g])) continue;
      box.length = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dg = -1; dg <= 1; dg++) {
          const v = g + dg >= 0 && g + dg < ngates ? data[((r + dr + nrays) % nrays) * ngates + g + dg] : MISSING;
          if (isValid(v)) box.push(v);
        }
      }
      if (box.length >= 5) out[r * ngates + g] = median(box);
    }
  }
  return out;
}

/** The connected patch of largest area among gates (index -> {x, y, v, km2}) at or over `cut`. */
function largestPatch(gates, cut, nrays, ngates) {
  const seen = new Set();
  let best = { km2: 0, list: [] };
  for (const [start, gate] of gates) {
    if (seen.has(start) || gate.v < cut) continue;
    const list = [], todo = [start];
    let km2 = 0;
    seen.add(start);
    while (todo.length) {
      const i = todo.pop(), here = gates.get(i), r = Math.floor(i / ngates), g = i % ngates;
      list.push(here); km2 += here.km2;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dg = -1; dg <= 1; dg++) {
          if (g + dg < 0 || g + dg >= ngates) continue;
          const j = ((r + dr + nrays) % nrays) * ngates + g + dg;
          if (!seen.has(j) && gates.get(j)?.v >= cut) { seen.add(j); todo.push(j); }
        }
      }
    }
    if (km2 > best.km2) best = { km2, list };
  }
  return best;
}

/** The middle of the patch at the highest threshold that still leaves a big enough one. */
function strongest(gates, { start, top, area }, nrays, ngates) {
  let chosen = null;
  for (let cut = start; cut <= top; cut += INFLOW.step) {
    const patch = largestPatch(gates, cut, nrays, ngates);
    if (patch.km2 < area) break;
    chosen = { cut, ...patch };
  }
  return chosen && { x: median(chosen.list.map((g) => g.x)), y: median(chosen.list.map((g) => g.y)), cut: chosen.cut, km2: chosen.km2 };
}

/** Angle of KDP -> ZDR clockwise from the direction of travel, -180..180. */
export function separation(kdpAt, zdrAt, motionFrom) {
  const dx = zdrAt.x - kdpAt.x, dy = zdrAt.y - kdpAt.y;
  const angle = ((((Math.atan2(dx, dy) / RAD - (motionFrom + 180)) % 360) + 540) % 360) - 180;
  return { km: Math.hypot(dx, dy), angle };
}

/**
 * One entry per storm {lat, lon, dbz, dir}: null where it cannot be told, else
 * {kdp: {lat, lon, cut}, zdr: {lat, lon, cut}, km, angle}.
 * `sweep` is a low dual-pol sweep.
 */
export function inflow(vol, sweep, storms) {
  const zdr = sweepField(vol, sweep, 'ZDR'), phi = sweepField(vol, sweep, 'PHI');
  const rho = sweepField(vol, sweep, 'RHO'), ref = sweepField(vol, sweep, 'REF');
  if (!zdr || !phi || !rho || !ref) return storms.map(() => null);
  const cc = resample(rho, zdr), z = resample(ref, zdr), zd = smooth(zdr);
  const k = kdp(phi, resample(ref, phi), resample(rho, phi));
  const kd = resample({ ...phi, data: k }, zdr);
  const sector = (2 * Math.PI) / zdr.nrays, long = zdr.gateSize / 1000;

  const at = places(vol, storms);
  const wanted = at.map((p, i) => storms[i].dbz >= INFLOW.minDbz && p.range <= INFLOW.maxRange);
  const found = storms.map(() => ({ zdr: new Map(), kdp: new Map() }));
  for (let r = 0; r < zdr.nrays; r++) {
    const sin = Math.sin(zdr.az[r] * RAD), cos = Math.cos(zdr.az[r] * RAD);
    for (let g = 0; g < zdr.ngates; g++) {
      const i = r * zdr.ngates + g;
      if (!(cc[i] >= INFLOW.minCC) || !(z[i] >= 20)) continue;
      const d = (zdr.firstGate + g * zdr.gateSize) / 1000;
      if (d > INFLOW.maxRange + INFLOW.reach) break;
      const high = isValid(zd[i]) && zd[i] >= INFLOW.zdr.start && z[i] >= 30 && z[i] <= 55;
      const heavy = isValid(kd[i]) && kd[i] >= INFLOW.kdp.start && z[i] >= 35;
      if (!high && !heavy) continue;
      const x = d * sin, y = d * cos, s = owner(at, x, y, INFLOW.reach);
      if (s < 0 || !wanted[s]) continue;
      const km2 = d * sector * long;
      if (high) found[s].zdr.set(i, { x, y, v: zd[i], km2 });
      if (heavy) found[s].kdp.set(i, { x, y, v: kd[i], km2 });
    }
  }
  const back = (p) => { // km east/north of the radar -> lat/lon (flat is plenty at this size)
    const lat = vol.site.lat + p.y / 111.195;
    return { lat, lon: vol.site.lon + p.x / (111.195 * Math.cos(vol.site.lat * RAD)), cut: p.cut };
  };
  return storms.map((storm, i) => {
    if (!wanted[i] || !Number.isFinite(storm.dir)) return null;
    const a = strongest(found[i].kdp, INFLOW.kdp, zdr.nrays, zdr.ngates);
    const b = strongest(found[i].zdr, INFLOW.zdr, zdr.nrays, zdr.ngates);
    if (!a || !b) return null;
    const v = separation(a, b, storm.dir);
    if (v.km < INFLOW.minApart || v.km > INFLOW.maxApart) return null;
    return { kdp: back(a), zdr: back(b), ...v };
  });
}

/**
 * Depth of the ZDR column (kft above the 0 °C level) on a polar grid. `sweeps` is
 * one dual-pol sweep per tilt, lowest first; `level0` the heights of 0 °C.
 */
export function zdrColumns(vol, sweeps, level0) {
  const tilts = sweeps.map((s) => {
    const zdr = sweepField(vol, s, 'ZDR'), ref = sweepField(vol, s, 'REF'), rho = sweepField(vol, s, 'RHO');
    return zdr && ref && rho ? { zdr, z: resample(ref, zdr), cc: resample(rho, zdr) } : null;
  }).filter(Boolean);
  if (!tilts.length) return null;
  const { rays, gate, maxRange } = COLUMN;
  const ngates = Math.floor(maxRange / gate);
  const first = gate / 2;
  // beam heights and gate numbers do not depend on the azimuth
  const beams = tilts.map(({ zdr, z, cc }) => {
    const index = new Int32Array(ngates), height = new Float64Array(ngates);
    for (let g = 0; g < ngates; g++) {
      const r = slantRange(first + g * gate, zdr.elev);
      height[g] = beamHeight(r, zdr.elev);
      const j = Math.round((r - zdr.firstGate) / zdr.gateSize);
      index[g] = j >= 0 && j < zdr.ngates ? j : -1;
    }
    const lut = new Int32Array(3600).fill(-1);
    const near = new Float32Array(3600).fill(1e9);
    for (let i = 0; i < zdr.nrays; i++) {
      for (let k = Math.floor((zdr.az[i] - 0.7) * 10); k <= Math.ceil((zdr.az[i] + 0.7) * 10); k++) {
        const d = Math.abs(k / 10 + 0.05 - zdr.az[i]), j = ((k % 3600) + 3600) % 3600;
        if (d <= 0.7 && d < near[j]) { near[j] = d; lut[j] = i; }
      }
    }
    return { zdr, z, cc, index, height, lut };
  });

  const az = new Float32Array(rays), depth = new Float32Array(rays * ngates).fill(MISSING);
  const open = new Uint8Array(rays * ngates); // still there on the highest beam
  const n = beams.length;
  const h = new Float64Array(n), v = new Float64Array(n); // one column: heights, and ZDR or NaN
  for (let i = 0; i < rays; i++) {
    az[i] = ((i + 0.5) * 360) / rays;
    const ray = beams.map((b) => b.lut[Math.floor(az[i] * 10)]);
    for (let g = 0; g < ngates; g++) {
      const H = surfaceHeight(level0, az[i], first + g * gate);
      if (!Number.isFinite(H)) continue;
      let count = 0;
      for (let k = 0; k < n; k++) {
        const b = beams[k];
        if (ray[k] < 0 || b.index[g] < 0) continue;
        const j = ray[k] * b.zdr.ngates + b.index[g];
        h[count] = b.height[g];
        v[count] = b.z[j] >= COLUMN.minDbz && b.cc[j] >= COLUMN.minCC && isValid(b.zdr.data[j]) ? b.zdr.data[j] : NaN;
        count++;
      }
      let k = 0;
      while (k < count && h[k] <= H) k++;
      if (k === count || !(v[k] >= COLUMN.zdr)) continue; // nothing on the first beam above 0 °C
      // the column has to start at the freezing level, not hang somewhere above it
      if (k > 0 && Number.isFinite(v[k - 1])) {
        if (v[k - 1] + ((H - h[k - 1]) / (h[k] - h[k - 1])) * (v[k] - v[k - 1]) < COLUMN.zdr) continue;
      } else if (h[k] - H > 1500) continue;
      while (k + 1 < count && v[k + 1] >= COLUMN.zdr) k++;
      let top = h[k];
      const cell = i * ngates + g;
      if (k + 1 === count) open[cell] = 1;
      else top += (Number.isFinite(v[k + 1]) ? (v[k] - COLUMN.zdr) / (v[k] - v[k + 1]) : 0.5) * (h[k + 1] - h[k]);
      const kft = (top - H) * KFT;
      if (kft >= COLUMN.least) depth[cell] = kft;
    }
  }
  // a lone point is noise: ask for two neighbours
  const data = new Float32Array(depth);
  let gates = 0;
  for (let i = 0; i < rays; i++) {
    for (let g = 0; g < ngates; g++) {
      if (!isValid(depth[i * ngates + g])) continue;
      let near = -1;
      for (let di = -1; di <= 1; di++) {
        for (let dg = -1; dg <= 1; dg++) {
          if (g + dg >= 0 && g + dg < ngates && isValid(depth[((i + di + rays) % rays) * ngates + g + dg])) near++;
        }
      }
      if (near < 2) data[i * ngates + g] = MISSING; else gates++;
    }
  }
  return {
    kind: 'ZDRC', az, azWidth: 360 / rays, data, open, nrays: rays, ngates, firstGate: first, gateSize: gate, elev: 0,
    time: vol.time, lat: vol.site.lat, lon: vol.site.lon, alt: vol.site.alt, vcp: vol.vcp,
    nyquist: 0, nyq: new Float32Array(rays), iso: level0, gates, topElev: tilts[tilts.length - 1].zdr.elev,
  };
}

/**
 * The column depth of each storm: {kft, atLeast}; kft 0 where there is none and
 * null where the radar cannot see one (too far, or too close to look up at).
 */
export function stormDepths(vol, field, storms) {
  const at = places(vol, storms);
  const found = storms.map(() => []);
  for (let i = 0; i < field.nrays; i++) {
    const sin = Math.sin(field.az[i] * RAD), cos = Math.cos(field.az[i] * RAD);
    for (let g = 0; g < field.ngates; g++) {
      const cell = i * field.ngates + g;
      if (!isValid(field.data[cell])) continue;
      const d = (field.firstGate + g * field.gateSize) / 1000;
      const s = owner(at, d * sin, d * cos, COLUMN.reach);
      if (s >= 0) found[s].push({ kft: field.data[cell], open: field.open[cell], km2: d * ((2 * Math.PI) / field.nrays) * (field.gateSize / 1000) });
    }
  }
  return storms.map((_, i) => {
    const p = at[i], d = p.range * 1000;
    const H = surfaceHeight(field.iso, (Math.atan2(p.x, p.y) / RAD + 360) % 360, d);
    const ceiling = beamHeight(slantRange(d, field.topElev), field.topElev);
    if (d > COLUMN.maxRange) return { kft: null, why: 'too far' };
    if (!(ceiling > H + 1000)) return { kft: null, why: Number.isFinite(H) ? 'too close' : 'no 0 °C level' };
    let km2 = 0;
    for (const c of found[i].sort((a, b) => b.kft - a.kft)) {
      km2 += c.km2;
      if (km2 >= COLUMN.area) return { kft: c.kft, atLeast: !!c.open };
    }
    return { kft: 0, atLeast: false };
  });
}
