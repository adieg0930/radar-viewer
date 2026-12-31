// Rotation measured between two points (A and B) picked on a velocity field.
import { inverse } from '../render/geo.js';

export const MS_TO_KT = 1.943844;
const NM = 1852;

// Share of tornadoes (%) by EF rating for each 10 kt bin of Vrot: 0-9.9, 10-19.9, ... 100-109.9.
// Values provided by Bryan Smith and Rich Thompson (SPC), as published in SHARPpy
// (sharppy/databases/inset_data.py, BSD licence, (c) the SHARPpy authors).
const EF23 = [0, 1.0, 4.7, 9.0, 19.3, 36.5, 51.1, 62.8, 65.1, 50.0, 25.0];
const EF45 = [0, 0, 0, 0, 0.5, 1.6, 6.8, 8.1, 18.6, 44.4, 75.0];

/** Chance of EF2+ and EF4+, given that a tornado is occurring. null above the table. */
export function intensityOdds(vrotKt) {
  const i = Math.floor(vrotKt / 10);
  if (!(i >= 0 && i < EF23.length)) return null;
  return { ef2: EF23[i] + EF45[i], ef4: EF45[i], bin: `${i * 10}-${i * 10 + 9.9}` };
}

/**
 * radar: {lat, lon}, elev in degrees. a, b: {lat, lon, value (m/s), height (m ARL), ground (m)}.
 * Velocities come back in kt, separation in nm, shear in 1e-3 /s.
 */
export function measure(radar, elev, a, b) {
  const sep = inverse(a.lat, a.lon, b.lat, b.lon);
  const dvMs = Math.abs(b.value - a.value);
  const va = a.value * MS_TO_KT, vb = b.value * MS_TO_KT;
  const out = {
    va, vb, inbound: Math.min(va, vb), outbound: Math.max(va, vb),
    dv: dvMs * MS_TO_KT, vrot: (dvMs * MS_TO_KT) / 2,
    diameter: sep.s / NM,
    shear: sep.s > 1 ? (dvMs / sep.s) * 1000 : null,
    height: (a.height + b.height) / 2,
    warnings: [],
  };
  // angle between the A-B line and the beam through its middle
  const mid = inverse(radar.lat, radar.lon, (a.lat + b.lat) / 2, (a.lon + b.lon) / 2);
  const off = Math.abs(((sep.az - mid.az + 540) % 180) - 90); // 0 = along the beam, 90 = across it
  const fromBeam = 90 - off;

  if (out.inbound >= 0 || out.outbound <= 0) out.warnings.push('no inbound/outbound pair');
  if (sep.s > 1 && fromBeam < 45) out.warnings.push('A-B lies along the beam (con/divergence)');
  if (out.diameter > 5) out.warnings.push('points more than 5 nm apart');
  if (elev > 0.9) out.warnings.push('not the lowest tilt');
  if (out.height * 3.28084 > 10000) out.warnings.push('beam above 10,000 ft');
  if (Math.max(a.ground, b.ground) > 101 * NM) out.warnings.push('beyond 101 nm');
  return out;
}
