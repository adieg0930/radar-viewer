// Products computed from Level II moments.
import { MISSING, isValid, beamHeight } from './field.js';

/** Storm-relative velocity. motion: {dirFrom (deg), speed (m/s)}. */
export function srv(vel, motion) {
  const toward = ((motion.dirFrom + 180) * Math.PI) / 180;
  const out = Float32Array.from(vel.data);
  for (let r = 0; r < vel.nrays; r++) {
    const radial = motion.speed * Math.cos((vel.az[r] * Math.PI) / 180 - toward);
    for (let g = 0; g < vel.ngates; g++) {
      const i = r * vel.ngates + g;
      if (isValid(out[i])) out[i] -= radial;
    }
  }
  return out;
}

function median3(src, nrays, ngates) {
  const out = Float32Array.from(src), buf = new Float64Array(9);
  for (let r = 0; r < nrays; r++) {
    for (let g = 1; g < ngates - 1; g++) {
      if (!isValid(src[r * ngates + g])) continue;
      let n = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const row = ((r + dr + nrays) % nrays) * ngates;
        for (let dg = -1; dg <= 1; dg++) {
          const v = src[row + g + dg];
          if (!isValid(v)) continue;
          let k = n++;
          while (k > 0 && buf[k - 1] > v) { buf[k] = buf[k - 1]; k--; }
          buf[k] = v;
        }
      }
      out[r * ngates + g] = buf[n >> 1];
    }
  }
  return out;
}

/**
 * Linear least squares derivatives (LLSD) of dealiased velocity.
 * Returns azimuthal shear and radial divergence in s^-1.
 * Positive azimuthal shear is cyclonic (northern hemisphere).
 */
export function llsd(vel, data, { halfWidth = 1250, halfLength = 750, ref = null, minDbz = 20 } = {}) {
  const { nrays, ngates, firstGate, gateSize } = vel;
  const v = median3(data, nrays, ngates);
  const shear = new Float32Array(nrays * ngates).fill(MISSING);
  const div = new Float32Array(nrays * ngates).fill(MISSING);
  const daz = ((360 / nrays) * Math.PI) / 180;
  const ng = Math.max(1, Math.round(halfLength / gateSize));
  for (let g = 0; g < ngates; g++) {
    const range = firstGate + g * gateSize;
    if (range < 2000) continue;
    const na = Math.max(1, Math.min(12, Math.round(halfWidth / (range * daz))));
    for (let r = 0; r < nrays; r++) {
      const i = r * ngates + g;
      if (!isValid(v[i]) || (ref && !(ref[i] >= minDbz))) continue;
      let n = 0, sx = 0, sy = 0, sv = 0, sxx = 0, syy = 0, sxy = 0, sxv = 0, syv = 0, total = 0;
      for (let dr = -na; dr <= na; dr++) {
        const row = ((r + dr + nrays) % nrays) * ngates;
        for (let dg = -ng; dg <= ng; dg++) {
          total++;
          const gg = g + dg;
          if (gg < 0 || gg >= ngates) continue;
          const val = v[row + gg];
          if (!isValid(val)) continue;
          const x = (firstGate + gg * gateSize) * dr * daz, y = dg * gateSize;
          n++; sx += x; sy += y; sv += val; sxx += x * x; syy += y * y; sxy += x * y; sxv += x * val; syv += y * val;
        }
      }
      if (n < 5 || n < total * 0.6) continue;
      const a = sxx - (sx * sx) / n, b = sxy - (sx * sy) / n, c = syy - (sy * sy) / n;
      const p = sxv - (sx * sv) / n, q = syv - (sy * sv) / n;
      const det = a * c - b * b;
      if (det <= 1e-3) continue;
      shear[i] = (p * c - q * b) / det;
      div[i] = (q * a - p * b) / det;
    }
  }
  return { shear, div };
}

/** Specific differential phase (deg/km, one way) from differential phase. */
export function kdp(phi, ref, rho) {
  const { nrays, ngates, gateSize } = phi;
  const out = new Float32Array(nrays * ngates).fill(MISSING);
  const half = Math.max(3, Math.round(2000 / gateSize));
  const line = new Float32Array(ngates), sm = new Float32Array(ngates);
  for (let r = 0; r < nrays; r++) {
    const o = r * ngates;
    // keep meteorological gates and unfold the 0..360 wrap along the ray
    let prev = null, offset = 0;
    for (let g = 0; g < ngates; g++) {
      let v = phi.data[o + g];
      if (!isValid(v) || (rho && !(rho[o + g] >= 0.85))) { line[g] = MISSING; continue; }
      v += offset;
      if (prev !== null) {
        while (v - prev < -180) { v += 360; offset += 360; }
        while (v - prev > 180) { v -= 360; offset -= 360; }
      }
      line[g] = prev = v;
    }
    for (let g = 0; g < ngates; g++) {
      const win = [];
      for (let k = Math.max(0, g - 4); k <= Math.min(ngates - 1, g + 4); k++) if (line[k] !== MISSING) win.push(line[k]);
      sm[g] = win.length >= 3 ? win.sort((a, b) => a - b)[win.length >> 1] : MISSING;
    }
    for (let g = 0; g < ngates; g++) {
      if (sm[g] === MISSING || (ref && !(ref[o + g] >= 10))) continue;
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let k = Math.max(0, g - half); k <= Math.min(ngates - 1, g + half); k++) {
        if (sm[k] === MISSING) continue;
        const x = ((k - g) * gateSize) / 1000;
        n++; sx += x; sy += sm[k]; sxx += x * x; sxy += x * sm[k];
      }
      if (n < half) continue;
      const den = n * sxx - sx * sx;
      if (den > 1e-6) out[o + g] = (n * sxy - sx * sy) / den / 2;
    }
  }
  return out;
}

export const TDS_DEFAULTS = { minDbz: 35, maxCC: 0.82, maxZdr: 3.5, minShear: 0.006, maxHeight: 3500, searchRadius: 1500 };

/**
 * Tornado debris signature: high Z, low CC, near-zero ZDR, collocated with rotation
 * low to the ground. All inputs share one polar grid. Returns CC at flagged gates.
 */
export function tds(grid, { ref, rho, zdr, shear }, options = {}) {
  const opts = { ...TDS_DEFAULTS, ...options };
  const { nrays, ngates, firstGate, gateSize, elev } = grid;
  const cand = new Uint8Array(nrays * ngates);
  const daz = ((360 / nrays) * Math.PI) / 180;
  const ng = Math.round(opts.searchRadius / gateSize);
  for (let r = 0; r < nrays; r++) {
    for (let g = 0; g < ngates; g++) {
      const i = r * ngates + g;
      const range = firstGate + g * gateSize;
      if (range < 3000 || beamHeight(range, elev) > opts.maxHeight) continue;
      if (!(ref[i] >= opts.minDbz) || !(rho[i] > 0 && rho[i] <= opts.maxCC)) continue;
      if (zdr && isValid(zdr[i]) && Math.abs(zdr[i]) > opts.maxZdr) continue;
      const na = Math.max(1, Math.min(8, Math.round(opts.searchRadius / (range * daz))));
      let rot = false;
      for (let dr = -na; dr <= na && !rot; dr++) {
        const row = ((r + dr + nrays) % nrays) * ngates;
        for (let dg = -ng; dg <= ng; dg++) {
          const s = shear[row + g + dg];
          if (g + dg >= 0 && g + dg < ngates && isValid(s) && Math.abs(s) >= opts.minShear) { rot = true; break; }
        }
      }
      if (rot) cand[i] = 1;
    }
  }
  // despeckle: require at least two flagged neighbours
  const out = new Float32Array(nrays * ngates).fill(MISSING);
  for (let r = 0; r < nrays; r++) {
    for (let g = 1; g < ngates - 1; g++) {
      const i = r * ngates + g;
      if (!cand[i]) continue;
      let n = -1;
      for (let dr = -1; dr <= 1; dr++) {
        const row = ((r + dr + nrays) % nrays) * ngates;
        for (let dg = -1; dg <= 1; dg++) n += cand[row + g + dg];
      }
      if (n >= 2) out[i] = rho[i];
    }
  }
  return out;
}
