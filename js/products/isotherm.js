// Reflectivity on a temperature surface (0, -10 or -20 °C), from every Level II tilt.
// The model gives the height of the surface round the radar; each point then
// takes its value from the two beams that pass just below and above it.
import { sweepField, azimuthLookup, beamHeight, isValid, MISSING } from './field.js';
import { destination, slantRange, groundRange0 } from '../render/geo.js';
import { levelOf } from '../env/profile.js';

const NRAYS = 720, GATE = 250, FIRST = 2000, MAX_RANGE = 300000;
const HALF_BEAM = 0.0083; // radians: how far past the outermost beam still counts
// spacing of the model heights; past REACH the last value is carried outward
const NAZ = 36, NR = 10, DR = 25000, REACH = (NR - 1) * DR;

/**
 * Height of the surface round a radar {lat, lon, alt}, in metres above it:
 * {naz, nr, dr, h, source, valid}. `model` is an Hrrr; where it has nothing at
 * all, `single(lat, lon, time)` gives one profile to use everywhere.
 */
export async function heightGrid(site, time, model, single, temp) {
  await model.preload(site.lat, site.lon, time, REACH / 1000).catch(() => {});
  const h = new Float32Array(NAZ * NR).fill(NaN);
  const above = (profile) => {
    const z = levelOf(profile, temp);
    return z === null ? NaN : z - site.alt;
  };
  const gaps = [];
  let valid = null;
  for (let a = 0; a < NAZ; a++) {
    for (let r = 0; r < NR; r++) {
      const [lat, lon] = destination(site.lat, site.lon, (a * 360) / NAZ, r * DR);
      const { profile } = await model.at(lat, lon, time);
      if (!profile) { gaps.push(a * NR + r); continue; }
      valid ??= profile.valid;
      h[a * NR + r] = above(profile);
    }
  }
  const grid = { naz: NAZ, nr: NR, dr: DR, h, temp, source: 'HRRR', valid };
  if (gaps.length === h.length) {
    const profile = await single(site.lat, site.lon, time);
    h.fill(above(profile));
    return { ...grid, source: 'Open-Meteo', valid: profile.valid };
  }
  const known = h.filter((v) => Number.isFinite(v));
  const mean = known.reduce((s, v) => s + v, 0) / known.length;
  for (const i of gaps) h[i] = mean; // the edge of the model area
  return grid;
}

/** Height (m above the radar) at an azimuth and ground range; NaN if there is none. */
export function surfaceHeight({ naz, nr, dr, h }, az, ground) {
  const a = (((az % 360) + 360) % 360) / (360 / naz), r = Math.min(nr - 1, ground / dr);
  const a0 = Math.floor(a), r0 = Math.min(nr - 2, Math.floor(r)), fa = a - a0, fr = r - r0;
  // where the air is colder all the way down there is no height: average the
  // corners that have one, as long as the point is mostly among them
  let sum = 0, weight = 0;
  for (const [i, j, w] of [[a0, r0, (1 - fa) * (1 - fr)], [a0, r0 + 1, (1 - fa) * fr], [a0 + 1, r0, fa * (1 - fr)], [a0 + 1, r0 + 1, fa * fr]]) {
    const v = h[(i % naz) * nr + j];
    if (Number.isFinite(v)) { sum += v * w; weight += w; }
  }
  return weight >= 0.5 ? sum / weight : NaN;
}

/**
 * The field on the surface. `sweeps` is one reflectivity sweep per tilt, lowest
 * first. It is drawn like a 0° sweep, which maps gates straight onto the ground.
 */
export function onSurface(vol, sweeps, grid) {
  const fields = sweeps.map((s) => sweepField(vol, s, 'REF')).filter(Boolean);
  if (!fields.length) return null;
  const reach = Math.min(MAX_RANGE, Math.max(...fields.map((f) => f.firstGate + f.ngates * f.gateSize)));
  const ngates = Math.ceil((reach - FIRST) / GATE);
  const ground = new Float64Array(ngates);
  for (let g = 0; g < ngates; g++) ground[g] = groundRange0(FIRST + g * GATE);
  // where each beam is over each ground range does not depend on the azimuth
  const beams = fields.map((f) => {
    const gate = new Int32Array(ngates), height = new Float64Array(ngates), range = new Float64Array(ngates);
    for (let g = 0; g < ngates; g++) {
      range[g] = slantRange(ground[g], f.elev);
      height[g] = beamHeight(range[g], f.elev);
      const j = Math.round((range[g] - f.firstGate) / f.gateSize);
      gate[g] = j >= 0 && j < f.ngates ? j : -1;
    }
    return { f, lut: azimuthLookup(f), gate, height, range };
  });

  const az = new Float32Array(NRAYS), data = new Float32Array(NRAYS * ngates).fill(MISSING);
  const rays = new Int32Array(beams.length);
  let gates = 0;
  for (let i = 0; i < NRAYS; i++) {
    az[i] = ((i + 0.5) * 360) / NRAYS;
    beams.forEach((b, k) => { rays[k] = b.lut[Math.floor(az[i] * 10)]; });
    for (let g = 0; g < ngates; g++) {
      const H = surfaceHeight(grid, az[i], ground[g]);
      if (!Number.isFinite(H)) continue;
      let lo = -1, hi = -1;
      for (let k = 0; k < beams.length; k++) {
        if (rays[k] < 0 || beams[k].gate[g] < 0) continue;
        if (beams[k].height[g] <= H) lo = k; else { hi = k; break; }
      }
      const read = (k) => beams[k].f.data[rays[k] * beams[k].f.ngates + beams[k].gate[g]];
      let value = MISSING;
      if (lo >= 0 && hi >= 0) {
        const w = (H - beams[lo].height[g]) / (beams[hi].height[g] - beams[lo].height[g]);
        const a = read(lo), b = read(hi);
        if (isValid(a) && isValid(b)) value = a + w * (b - a);
        else if (isValid(a) && w <= 0.5) value = a; // echo on one side only: the nearer beam decides
        else if (isValid(b) && w >= 0.5) value = b;
      } else {
        const k = Math.max(lo, hi);
        if (k >= 0 && Math.abs(H - beams[k].height[g]) <= beams[k].range[g] * HALF_BEAM) value = read(k);
      }
      if (!isValid(value)) continue;
      data[i * ngates + g] = value;
      gates++;
    }
  }
  return {
    kind: 'REF', az, azWidth: 360 / NRAYS, data, nrays: NRAYS, ngates, firstGate: FIRST, gateSize: GATE, elev: 0,
    time: vol.time, lat: vol.site.lat, lon: vol.site.lon, alt: vol.site.alt, vcp: vol.vcp,
    nyquist: 0, nyq: new Float32Array(NRAYS), iso: grid, gates,
  };
}
