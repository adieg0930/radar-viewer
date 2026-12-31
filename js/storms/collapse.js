// Core collapse: what each storm's heavy core is doing now (VIL, height), and the
// two velocity signatures that go with a downburst, mid-level convergence and
// spreading wind near the ground. The change between scans is in monitor.js.
import { sweepField, resample, beamHeight, isValid, MISSING } from '../products/field.js';
import { dealias } from '../products/dealias.js';
import { inverse, slantRange } from '../render/geo.js';

export const CORE = {
  reach: 8000, // m around the storm's position
  maxRange: 180000,
  mid: [3000, 7000], midSpan: 6000, // m above the radar; m along the beam
  low: 1500, lowSpan: 4000,
  minDbz: 20,
};
const RAD = Math.PI / 180;

/** VIL, core height and 50 dBZ top around one storm, from columns(). */
export function coreOf(cols, ground, az) {
  const { nrays, ngates, gate, vil, core, high, highOpen } = cols;
  const x = ground * Math.sin(az * RAD), y = ground * Math.cos(az * RAD);
  const near = [];
  const half = ground > CORE.reach ? Math.ceil(Math.asin(CORE.reach / ground) / RAD) + 1 : 180;
  const g0 = Math.max(0, Math.floor((ground - CORE.reach) / gate)), g1 = Math.min(ngates - 1, Math.ceil((ground + CORE.reach) / gate));
  for (let k = -half; k < half; k++) {
    const i = ((Math.floor(az) + k) % nrays + nrays) % nrays, a = (i + 0.5) * (360 / nrays) * RAD;
    for (let g = g0; g <= g1; g++) {
      const r = (g + 0.5) * gate;
      if (Math.hypot(r * Math.sin(a) - x, r * Math.cos(a) - y) <= CORE.reach) near.push(i * ngates + g);
    }
  }
  let peak = 0, top50 = 0, open = false;
  for (const c of near) {
    if (vil[c] > peak) peak = vil[c];
    if (high[c] > top50) top50 = high[c];
    if (highOpen[c]) open = true;
  }
  let sum = 0, weight = 0; // height of the liquid, in the strongest columns
  for (const c of near) if (vil[c] >= peak / 2 && vil[c] > 0) { sum += core[c] * vil[c]; weight += vil[c]; }
  return { vil: peak, top50, height: weight ? sum / weight : 0, open };
}

/**
 * The largest wind change along the beam near a point: outbound-ahead-of-inbound
 * (`sign` 1, convergence) or the reverse (-1, divergence). It has to show on
 * three neighbouring radials, which throws out lone bad velocities.
 */
export function radialDelta(vel, ref, ground, az, span, sign) {
  const { nrays, ngates, data } = vel;
  const cos = Math.cos(vel.elev * RAD);
  const r = ground / cos;
  const half = Math.ceil((Math.asin(Math.min(1, CORE.reach / ground)) / RAD) / (360 / nrays));
  let centre = 0, miss = 360;
  for (let i = 0; i < nrays; i++) {
    const d = Math.abs(((vel.az[i] - az + 540) % 360) - 180);
    if (d < miss) { miss = d; centre = i; }
  }
  const g0 = Math.max(2, Math.floor((r - CORE.reach - vel.firstGate) / vel.gateSize));
  const g1 = Math.min(ngates - 3, Math.ceil((r + CORE.reach - vel.firstGate) / vel.gateSize));
  if (g1 <= g0) return null;
  const reachGates = Math.round(span / vel.gateSize);
  const best = [];
  const box = [];
  for (let k = -half; k <= half; k++) {
    const i = ((centre + k) % nrays + nrays) % nrays, o = i * ngates;
    const line = new Float32Array(g1 - g0 + 1).fill(NaN);
    for (let g = g0; g <= g1; g++) { // median of 5 gates, where there is echo
      if (!(ref[o + g] >= CORE.minDbz)) continue;
      box.length = 0;
      for (let d = -2; d <= 2; d++) if (isValid(data[o + g + d])) box.push(data[o + g + d]);
      if (box.length >= 3) line[g - g0] = box.sort((a, b) => a - b)[box.length >> 1];
    }
    let most = 0;
    for (let a = 0; a < line.length; a++) {
      for (let b = a + 1; b < line.length && b - a <= reachGates; b++) {
        const d = sign * (line[a] - line[b]);
        if (d > most) most = d;
      }
    }
    best.push(most);
  }
  let out = 0;
  for (let k = 0; k + 2 < best.length; k++) out = Math.max(out, Math.min(best[k], best[k + 1], best[k + 2]));
  return out;
}

/**
 * For each storm {lat, lon}: {vil, top50, height, open, marc, outflow} or null
 * beyond range. `cols` is columns() of the volume, `velocity` one sweep with
 * velocity and reflectivity per tilt, lowest first. Winds are in m/s, null
 * where no beam passes through that layer.
 */
export function cores(vol, cols, velocity, storms) {
  const at = storms.map((s) => inverse(vol.site.lat, vol.site.lon, s.lat, s.lon));
  const out = at.map(({ s, az }) => (cols && s <= CORE.maxRange ? { ...coreOf(cols, s, az), marc: null, outflow: null } : null));
  velocity.forEach((sweep, tilt) => {
    const heights = at.map(({ s }) => beamHeight(slantRange(s, sweep.elev), sweep.elev));
    const wanted = out.map((c, i) => c && {
      mid: heights[i] >= CORE.mid[0] && heights[i] <= CORE.mid[1],
      low: tilt === 0 && heights[i] <= CORE.low,
    });
    if (!wanted.some((w) => w && (w.mid || w.low))) return;
    const raw = sweepField(vol, sweep, 'VEL'), z = sweepField(vol, sweep, 'REF');
    if (!raw || !z) return;
    const vel = { ...raw, data: dealias(raw) };
    const ref = resample(z, raw);
    for (let i = 0; i < ref.length; i++) if (!isValid(ref[i])) ref[i] = MISSING;
    wanted.forEach((w, i) => {
      if (!w) return;
      const { s, az } = at[i];
      for (const [layer, key, span, sign] of [['mid', 'marc', CORE.midSpan, 1], ['low', 'outflow', CORE.lowSpan, -1]]) {
        if (!w[layer]) continue;
        const d = radialDelta(vel, ref, s, az, span, sign);
        if (d !== null) out[i][key] = Math.max(out[i][key] ?? 0, d);
      }
    });
  });
  return out;
}
