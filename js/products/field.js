// A "field" is one product on one tilt in polar coordinates:
// { kind, az[nrays], azWidth, data[nrays*ngates], nrays, ngates, firstGate(m),
//   gateSize(m), elev(deg), time(ms), lat, lon, alt(m), nyquist(m/s) }
export const MISSING = -9999;
export const RF = -8888;
export const isValid = (v) => v > -8000;

/** Build a field for one moment of a Level II sweep. */
export function sweepField(vol, sweep, moment) {
  const rads = sweep.radials.filter((r) => r.moments[moment]).sort((a, b) => a.az - b.az);
  if (!rads.length) return null;
  let ngates = 0;
  for (const r of rads) ngates = Math.max(ngates, r.moments[moment].ngates);
  const m0 = rads[0].moments[moment];
  const nrays = rads.length;
  const data = new Float32Array(nrays * ngates).fill(MISSING);
  const az = new Float32Array(nrays), nyq = new Float32Array(nrays);
  rads.forEach((r, i) => {
    const m = r.moments[moment];
    az[i] = r.az; nyq[i] = r.nyquist;
    const o = i * ngates;
    for (let g = 0; g < m.ngates; g++) {
      const v = m.raw[g];
      data[o + g] = v === 0 ? MISSING : v === 1 ? RF : (v - m.offset) / m.scale;
    }
  });
  return {
    kind: moment, az, azWidth: nrays > 500 ? 0.5 : 1, data, nrays, ngates,
    firstGate: m0.first, gateSize: m0.size, elev: sweep.elev, time: sweep.time,
    lat: vol.site.lat, lon: vol.site.lon, alt: vol.site.alt, vcp: vol.vcp,
    nyquist: sweep.nyquist, nyq,
  };
}

/** 3600-entry table: azimuth (0.1 deg bins) -> ray index or -1. */
export function azimuthLookup(field) {
  const lut = new Int16Array(3600).fill(-1);
  const dist = new Float32Array(3600).fill(1e9);
  const half = field.azWidth * 0.5 + 0.15;
  for (let i = 0; i < field.nrays; i++) {
    const a = field.az[i];
    for (let k = Math.floor((a - half) * 10); k <= Math.ceil((a + half) * 10); k++) {
      const d = Math.abs(k / 10 + 0.05 - a);
      const j = ((k % 3600) + 3600) % 3600;
      if (d <= half && d < dist[j]) { dist[j] = d; lut[j] = i; }
    }
  }
  return lut;
}

/** Sample field `src` onto the geometry of field `dst` (nearest neighbour). */
export function resample(src, dst) {
  const lut = azimuthLookup(src);
  const out = new Float32Array(dst.nrays * dst.ngates).fill(MISSING);
  for (let i = 0; i < dst.nrays; i++) {
    const ray = lut[Math.floor((dst.az[i] % 360) * 10) % 3600];
    if (ray < 0) continue;
    for (let g = 0; g < dst.ngates; g++) {
      const r = dst.firstGate + g * dst.gateSize;
      const j = Math.round((r - src.firstGate) / src.gateSize);
      if (j >= 0 && j < src.ngates) out[i * dst.ngates + g] = src.data[ray * src.ngates + j];
    }
  }
  return out;
}

const RE43 = (6371000 * 4) / 3;
/** Beam centre height above the radar (m) at slant range r (m), 4/3 earth model. */
export function beamHeight(r, elevDeg) {
  const e = (elevDeg * Math.PI) / 180;
  return Math.sqrt(r * r + RE43 * RE43 + 2 * r * RE43 * Math.sin(e)) - RE43;
}
