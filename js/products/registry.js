// Product list and the code that turns a Level II volume into a displayable field.
// To add a custom product: add an entry to L2_PRODUCTS, give it a colour table kind
// in color/defaults.js and compute it in computeL2().
import { sweepField, resample, beamHeight, MISSING, isValid } from './field.js';
import { inverse, slantRange } from '../render/geo.js';
import { dealias } from './dealias.js';
import { srv, llsd, kdp, tds } from './derived.js';
import { onSurface } from './isotherm.js';
import { gustField, columns } from './column.js';
import { cores } from '../storms/collapse.js';
import { inflow, zdrColumns, stormDepths } from '../storms/analysis.js';

export const L2_PRODUCTS = [
  { id: 'Z', name: 'Reflectivity', table: 'REF', needs: 'REF' },
  { id: 'V', name: 'Velocity', table: 'VEL', needs: 'VEL' },
  { id: 'SRV', name: 'Storm relative velocity', table: 'SRV', needs: 'VEL' },
  { id: 'SW', name: 'Spectrum width', table: 'SW', needs: 'SW' },
  { id: 'ZDR', name: 'Differential reflectivity', table: 'ZDR', needs: 'ZDR' },
  { id: 'CC', name: 'Correlation coefficient', table: 'RHO', needs: 'RHO' },
  { id: 'PHI', name: 'Differential phase', table: 'PHI', needs: 'PHI' },
  { id: 'KDP', name: 'Specific differential phase (computed)', table: 'KDP', needs: 'PHI' },
  { id: 'ROT', name: 'Azimuthal shear', table: 'ROT', needs: 'VEL' },
  { id: 'NROT', name: 'Normalized rotation', table: 'NROT', needs: 'VEL' },
  { id: 'DIV', name: 'Radial divergence', table: 'DIV', needs: 'VEL' },
  { id: 'TDS', name: 'Tornado debris signature', table: 'TDS', needs: 'VEL' },
  // made from the whole volume, so it has no tilts
  { id: 'Z0C', label: 'Z 0°C', name: 'Reflectivity at 0 °C', table: 'REF', needs: 'REF', volume: true, temp: 0 },
  { id: 'Z10C', label: 'Z −10°C', name: 'Reflectivity at −10 °C', table: 'REF', needs: 'REF', volume: true, temp: -10 },
  { id: 'Z20C', label: 'Z −20°C', name: 'Reflectivity at −20 °C', table: 'REF', needs: 'REF', volume: true, temp: -20 },
  { id: 'GUST', label: 'Gust', name: 'Downdraft gust estimate', table: 'GUST', needs: 'REF', volume: true, wind: true },
  { id: 'ZDRC', label: 'ZDR col', name: 'ZDR column depth above 0 °C', table: 'ZDRC', needs: 'ZDR', volume: true, temp: 0 },
];

// Level III: AWIPS mnemonic suffix per tilt. Tilt prefixes N0, NA, N1, NB, N2, N3.
export const L3_TILTS = [
  { id: 'N0', angle: 0.5, label: '0.5°' }, { id: 'NA', angle: 0.9, label: '0.9°' }, { id: 'N1', angle: 1.4, label: '1.3/1.5°' },
  { id: 'NB', angle: 1.8, label: '1.8°' }, { id: 'N2', angle: 2.4, label: '2.4°' }, { id: 'N3', angle: 3.3, label: '3.1/3.4°' },
];
export const L3_PRODUCTS = [
  { id: 'Z', name: 'Reflectivity (super res)', suffix: 'B', table: 'REF', tilts: true },
  // super res velocity only exists on the lowest tilts; higher ones use product 99 ("U")
  { id: 'V', name: 'Velocity', suffix: (t) => (['N0', 'NA', 'N1'].includes(t) ? 'G' : 'U'), table: 'VEL', tilts: true },
  { id: 'SRM', name: 'Storm relative motion', suffix: 'S', table: 'SRV', tilts: ['N0', 'N1', 'N2', 'N3'] },
  { id: 'ZDR', name: 'Differential reflectivity', suffix: 'X', table: 'ZDR', tilts: true },
  { id: 'CC', name: 'Correlation coefficient', suffix: 'C', table: 'RHO', tilts: true },
  { id: 'KDP', name: 'Specific differential phase', suffix: 'K', table: 'KDP', tilts: true },
  { id: 'HC', name: 'Hydrometeor classification', suffix: 'H', table: 'HC', tilts: true },
  { id: 'HHC', name: 'Hybrid hydrometeor class', code: 'HHC', table: 'HC' },
  { id: 'EET', name: 'Enhanced echo tops', code: 'EET', table: 'EET' },
  { id: 'VIL', name: 'Digital VIL', code: 'DVL', table: 'VIL' },
  { id: 'OHA', name: 'One hour precip', code: 'OHA', table: 'PRECIP' },
  { id: 'DAA', name: 'One hour precip (digital)', code: 'DAA', table: 'PRECIP' },
  { id: 'STA', name: 'Storm total precip', code: 'DTA', table: 'PRECIP' },
];

const speedMs = (kt) => kt * 0.514444;

/** The newest sweep able to make `product` on every tilt, lowest first. */
export const sweepsFor = (vol, product) => vol.tilts.map((t) => cutsFor(t, product).at(-1)).filter(Boolean);

/** For each storm: its inflow arrow, ZDR column depth and core. */
export function analyzeStorms(vol, storms, iso) {
  const dual = sweepsFor(vol, 'ZDR');
  const field = iso && dual.length ? zdrColumns(vol, dual, iso) : null;
  const arrows = dual.length ? inflow(vol, dual[0], storms) : storms.map(() => null);
  const depths = field ? stormDepths(vol, field, storms) : storms.map(() => ({ kft: null, why: 'no 0 °C level' }));
  const velocity = vol.tilts.map((t) => cutsFor(t, 'V').at(-1)).filter((s) => s?.moments.includes('REF'));
  const heavy = cores(vol, columns(vol, sweepsFor(vol, 'Z')), velocity, storms);
  return { time: vol.time, storms: storms.map((s, i) => ({ ...s, inflow: arrows[i], column: depths[i], core: heavy[i] })) };
}

/** Return the sweeps at a tilt that can produce `product` (oldest first). */
export function cutsFor(tilt, product) {
  const p = L2_PRODUCTS.find((x) => x.id === product);
  if (p.volume) return [];
  let cuts = tilt.sweeps.filter((s) => s.moments.includes(p.needs));
  // In split cuts, prefer the surveillance sweep for reflectivity
  if (p.needs === 'REF') {
    const surv = cuts.filter((s) => !s.moments.includes('VEL') || s.moments.includes('ZDR'));
    if (surv.length) cuts = surv;
  }
  return cuts;
}

const nearest = (tilt, moment, time) => tilt.sweeps
  .filter((s) => s.moments.includes(moment))
  .sort((a, b) => Math.abs(a.time - time) - Math.abs(b.time - time))[0];

/** Companion moment from the same tilt, resampled onto `grid`. */
function companion(vol, tilt, moment, grid) {
  const s = nearest(tilt, moment, grid.time);
  return s ? resample(sweepField(vol, s, moment), grid) : null;
}

export function computeL2(vol, tiltIndex, product, cutIndex = -1, opts = {}) {
  const p = L2_PRODUCTS.find((x) => x.id === product);
  if (p.volume) {
    const sweeps = sweepsFor(vol, product === 'ZDRC' ? 'ZDR' : 'Z');
    const field = p.wind ? gustField(vol, sweeps, opts.wind)
      : opts.iso && (product === 'ZDRC' ? zdrColumns : onSurface)(vol, sweeps, opts.iso);
    return field ? { ...field, product, table: p.table, cut: 0, ncuts: 0 } : null;
  }
  const tilt = vol.tilts[tiltIndex];
  const cuts = tilt ? cutsFor(tilt, product) : [];
  if (!cuts.length) return null;
  const sweep = cuts[cutIndex < 0 || cutIndex >= cuts.length ? cuts.length - 1 : cutIndex];
  const base = sweepField(vol, sweep, p.needs);
  const extra = { product, table: p.table, cut: cuts.indexOf(sweep), ncuts: cuts.length };

  if (['Z', 'SW', 'ZDR', 'CC', 'PHI'].includes(product)) return { ...base, ...extra };
  if (product === 'KDP') {
    const data = kdp(base, companion(vol, tilt, 'REF', base), companion(vol, tilt, 'RHO', base));
    return { ...base, ...extra, data };
  }
  // everything below is velocity based
  const unfolded = opts.dealias === false && product === 'V' ? base.data : dealias(base);
  if (product === 'V') return { ...base, ...extra, data: unfolded };
  const motion = { dirFrom: opts.stormDir ?? 240, speed: speedMs(opts.stormSpeed ?? 30) };
  if (product === 'SRV') return { ...base, ...extra, data: srv({ ...base, data: unfolded }, motion), motion };

  const ref = companion(vol, tilt, 'REF', base);
  const minDbz = opts.minDbz ?? 20;
  const scaled = (a, k) => { for (let i = 0; i < a.length; i++) if (isValid(a[i])) a[i] *= k; return a; };
  if (product === 'ROT') return { ...base, ...extra, data: scaled(llsd(base, unfolded, { ref, minDbz }).shear, 1000) };
  if (product === 'DIV') return { ...base, ...extra, data: scaled(llsd(base, unfolded, { ref, minDbz }).div, 1000) };
  if (product === 'NROT') {
    // tight kernel so that couplets stand out, normalised by 0.01 s^-1
    const s = llsd(base, unfolded, { ref, minDbz, halfWidth: 700, halfLength: 500 }).shear;
    return { ...base, ...extra, data: scaled(s, 100) };
  }
  if (product === 'TDS') {
    const rho = companion(vol, tilt, 'RHO', base);
    if (!ref || !rho) return { ...base, ...extra, data: new Float32Array(base.data.length).fill(MISSING) };
    const zdr = companion(vol, tilt, 'ZDR', base);
    const shear = llsd(base, unfolded, { ref, minDbz, halfWidth: 700, halfLength: 500 }).shear;
    const data = tds(base, { ref, rho, zdr, shear }, { ...opts.tds });
    return { ...base, ...extra, data, gates: data.reduce((n, v) => n + (isValid(v) ? 1 : 0), 0) };
  }
  return null;
}

/** Highest height (m above radar) of `threshold` dBZ in the column over lat/lon. */
export function echoTop(vol, lat, lon, threshold = 50) {
  const { s, az } = inverse(vol.site.lat, vol.site.lon, lat, lon);
  const samples = [];
  for (const tilt of vol.tilts) {
    const sweep = cutsFor(tilt, 'Z').at(-1);
    if (!sweep) continue;
    let rad = null, best = 1.5; // degrees
    for (const r of sweep.radials) {
      const d = Math.abs(((r.az - az + 540) % 360) - 180);
      if (d < best && r.moments.REF) { best = d; rad = r; }
    }
    if (!rad) continue;
    const m = rad.moments.REF, range = slantRange(s, sweep.elev);
    const g = Math.round((range - m.first) / m.size);
    if (g < 0 || g >= m.ngates) continue;
    const dbz = m.raw[g] > 1 ? (m.raw[g] - m.offset) / m.scale : null;
    samples.push({ h: beamHeight(range, sweep.elev), dbz, elev: sweep.elev });
  }
  samples.sort((a, b) => a.h - b.h);
  const max = samples.reduce((v, x) => (x.dbz !== null && x.dbz > v ? x.dbz : v), -99);
  let i = samples.length - 1;
  while (i >= 0 && !(samples[i].dbz >= threshold)) i--;
  if (i < 0) return { top: null, max: samples.length ? max : null };
  const lo = samples[i], hi = samples[i + 1];
  if (!hi) return { top: lo.h, atLeast: true, max }; // still there on the highest beam
  // interpolate up to the next beam; with no echo there, stop half way
  const f = hi.dbz === null ? 0.5 : (lo.dbz - threshold) / (lo.dbz - hi.dbz);
  return { top: lo.h + f * (hi.h - lo.h), max };
}
