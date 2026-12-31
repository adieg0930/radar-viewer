// SCAN CELL and MESO table definitions, laid out the way AWIPS presents them:
// column order, coloring thresholds, sort direction, number format and trend
// graph ranges, plus the derived values. Written from the published behavior of
// AWIPS II; no AWIPS source is included.

export const COLORS = {
  upper: 'rgb(187,34,34)', mid: 'rgb(221,221,34)', lower: 'rgb(222,222,222)',
  none: 'rgb(153,153,153)', ident: 'rgb(153,136,102)', tvs: 'rgb(255,0,255)',
};

// thr: [low, mid, upper]; graph: [min, range, y interval]; dec: decimals shown
const col = (key, sort, extra = {}) => ({ key, sort, ...extra });
export const CELL_COLUMNS = [
  col('ident', 1, { text: true }),
  col('azm', 1, { graph: [0, 360.1, 30], units: 'deg' }),
  col('rng', 1, { graph: [0, 200.1, 20], units: 'nmi' }),
  col('tvs', 0, { text: true }),
  col('mdaSR', -1, { thr: [1, 3, 5] }),
  col('posh', -1, { thr: [20, 35, 50], graph: [0, 100.1, 10], units: '%' }),
  col('poh', -1, { thr: [20, 40, 70], graph: [0, 100.1, 10], units: '%' }),
  col('hSize', -1, { thr: [0.75, 1.5, 2], graph: [0, 2.76, 0.5], units: 'in', dec: 2 }),
  col('vil', -1, { thr: [15, 30, 50], graph: [0, 70.1, 10], units: 'kg/m²' }),
  col('dbz', -1, { thr: [30, 52, 60], graph: [30, 36.1, 4], units: 'dBZ' }),
  col('dbzHt', 1, { graph: [0, 30.1, 5], units: 'kft', dec: 2, beam: true }),
  col('top', -1, { thr: [28, 34, 40], graph: [0, 50.1, 5], units: 'kft', dec: 2, beam: true }),
  col('dir', 1, { graph: [0, 360.1, 30], units: 'deg' }),
  col('spd', -1, { graph: [0, 50, 5], units: 'kts' }),
  col('polh', -1, { thr: [20, 40, 60], graph: [0, 100.1, 10], units: '%' }),
  col('svrwx', -1, { thr: [20, 40, 60], graph: [0, 100.1, 10], units: '%' }),
  col('hvyPr', -1, { thr: [20, 40, 60], graph: [0, 100.1, 10], units: '%' }),
  col('pPos', -1, { thr: [50, 70, 90], graph: [0, 100.1, 10], units: '%', missing: 'N/A' }),
  col('cgRate', -1, { thr: [1, 2, 6], graph: [0, 8.1, 1], units: '/min', dec: 2 }),
  col('cape', -1, { thr: [800, 1500, 3000], graph: [0, 5000.1, 500], units: 'J/kg', dec: 2, missing: 'N/A' }),
  col('sreh', -1, { thr: [50, 150, 250], graph: [-200, 800.1, 100], units: 'm²/s²', dec: 2, missing: 'N/A' }),
  col('county', 1, { text: true }),
];

export const MESO_COLUMNS = [
  col('strmID', 1, { text: true }),
  col('ident', 1, { text: true }),
  col('azm', 1, { graph: [0, 360.1, 30], units: 'deg' }),
  col('rng', 1, { graph: [0, 200.1, 20], units: 'nmi' }),
  col('mdaSR', -1, { thr: [1, 3, 5] }),
  col('llVr', -1, { thr: [35, 40, 58], graph: [0, 130.1, 10], units: 'kts' }),
  col('llgtg', -1, { thr: [19, 38, 77], graph: [0, 253.1, 50], units: 'kts' }),
  col('base', 1, { graph: [0, 16.5, 3.8], units: 'kft' }),
  col('depth', -1, { thr: [6.5, 9.8, 16.5], graph: [0, 27.1, 6.5], units: 'kft' }),
  col('relDep', -1, { thr: [30, 50, 75], graph: [0, 100.1, 10], units: '%' }),
  col('maxVr', -1, { thr: [35, 40, 58], graph: [0, 126.6, 10], units: 'kts' }),
  col('htMxVr', 1, { graph: [0, 40.1, 5], units: 'kft' }),
  col('tvs', 0, { text: true }),
  col('dir', 1, { graph: [0, 360.1, 30], units: 'deg' }),
  col('spd', -1, { graph: [0, 100.1, 10], units: 'kts' }),
  col('msi', -1, { thr: [2000, 2300, 3600], graph: [0, 10000.1, 2000] }),
  col('county', 1, { text: true }),
];

/** Attributes graphed together when the cell ID is right clicked. */
export const TREND_SETS = { CELL: ['dbz', 'vil', 'cgRate'], MESO: ['llVr', 'llgtg', 'maxVr'] };

export function format(column, row) {
  const v = row[column.key];
  if (v === null || v === undefined || v === '') return column.missing ?? 'NONE';
  if (column.text) return String(v);
  const text = column.dec ? v.toFixed(column.dec) : String(Math.round(v));
  return column.key === 'mdaSR' ? text + (row.srSuffix ?? '') : text;
}

/** Background color of a value: threshold color for graded columns. */
export function level(column, value) {
  if (!column.thr || value === null || value === undefined) return COLORS.none;
  const v = column.dec ? Math.round(value * 10) / 10 : Math.round(value);
  const [low, mid, upper] = column.thr;
  return v >= upper ? COLORS.upper : v >= mid ? COLORS.mid : v >= low ? COLORS.lower : COLORS.none;
}

export function cellColor(column, row) {
  if (column.key === 'ident' || column.key === 'strmID') return COLORS.ident;
  if (column.key === 'tvs') {
    const v = String(row.tvs);
    if (v.endsWith('TVS')) return COLORS.tvs;
    return v === 'Y' ? COLORS.upper : COLORS.none;
  }
  return level(column, row[column.key]);
}

/**
 * Rows ordered by one column. `reverse` flips the column's natural direction;
 * with no column the radar's own ranking is kept. Missing values go last.
 */
export function sortRows(rows, column, reverse = false) {
  if (!column || !column.sort) return rows.slice();
  const dir = column.sort * (reverse ? -1 : 1);
  return rows.slice().sort((a, b) => {
    const x = a[column.key], y = b[column.key];
    const nx = x === null || x === undefined, ny = y === null || y === undefined;
    if (nx || ny) return nx - ny;
    return dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true }));
  });
}

/* ---------- derived values ---------- */

// VIL-only percentages AWIPS falls back to: [min VIL, hail, severe]
const BY_VIL = [[70, 99, 99], [50, 22, 40], [40, 10, 29], [30, 4, 21], [20, 0, 12], [10, 0, 8], [5, 0, 4], [-1, 0, 8]];
const percent = (v) => Math.trunc(Math.max(0, Math.min(100, v)));

/**
 * Hail, severe and heavy rain probabilities from gridded VIL around a cell.
 * The eastern regression is used east of 85 W. The western one as published in
 * AWIPS code gives near 0% hail and 100% severe for ordinary storms when fed a
 * freezing level in meters, so cells farther west use the VIL-only values.
 */
export function probabilities({ maxvil, isvg20 }, lon, env) {
  if (maxvil === null || maxvil === undefined) return { polh: null, svrwx: null, hvyPr: null, vilOnly: false };
  const hvyPr = percent(Math.max(0, Math.min(40, 3 + (maxvil - 4) * 2.19)));
  if (lon > -85 && env && env.spd700 !== null && env.frz !== null) {
    const svr = -16.37 + 2.33 * isvg20 + 1.02 * env.spd700 + 0.646 * maxvil;
    const hail = maxvil === 10
      ? 14.22 + maxvil * (0.03 * maxvil - 0.0031 * env.frz)
      : maxvil * (14.22 + 10 * (0.3 - 0.0031 * (env.frz / 1000))) * 0.1;
    return { polh: percent(hail), svrwx: percent(svr), hvyPr, vilOnly: false };
  }
  const [, polh, svrwx] = BY_VIL.find(([min]) => maxvil >= min);
  return { polh, svrwx, hvyPr, vilOnly: true };
}

// classic 16 level VIL product steps on its 4 km grid
const VIL_STEPS = [0, 1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70];
const BOX = 4000, HALF = 58, SIDE = HALF * 2;

/** Resample a digital VIL field (polar, 1 km) to the 4 km grid of the old product. */
export function vilGrid(field) {
  const grid = new Float32Array(SIDE * SIDE);
  for (let r = 0; r < field.nrays; r++) {
    const a = (field.az[r] * Math.PI) / 180, sin = Math.sin(a), cos = Math.cos(a);
    for (let g = 0; g < field.ngates; g++) {
      const v = field.data[r * field.ngates + g];
      if (!(v > 0) || v > 200) continue; // missing and flag values
      const s = field.firstGate + g * field.gateSize;
      const i = Math.floor((s * sin) / BOX) + HALF, j = Math.floor((s * cos) / BOX) + HALF;
      if (i < 0 || j < 0 || i >= SIDE || j >= SIDE) continue;
      const k = j * SIDE + i;
      if (v > grid[k]) grid[k] = v;
    }
  }
  for (let k = 0; k < grid.length; k++) {
    let step = 0;
    for (const s of VIL_STEPS) if (grid[k] >= s) step = s;
    grid[k] = step;
  }
  return grid;
}

/** Largest VIL in the 3x3 boxes on a cell and the count over 20 in the 7x7 around it. */
export function vilAround(grid, azm, rngNm) {
  const s = rngNm * 1852, a = (azm * Math.PI) / 180;
  const i = Math.floor((s * Math.sin(a)) / BOX) + HALF, j = Math.floor((s * Math.cos(a)) / BOX) + HALF;
  if (i < 0 || j < 0 || i >= SIDE || j >= SIDE) return { maxvil: null, isvg20: null };
  let maxvil = 0, isvg20 = 0;
  for (let dj = -3; dj <= 3; dj++) {
    for (let di = -3; di <= 3; di++) {
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) continue;
      const v = grid[y * SIDE + x];
      if (v > 20) isvg20++;
      if (Math.abs(di) <= 1 && Math.abs(dj) <= 1 && v > maxvil) maxvil = v;
    }
  }
  return { maxvil, isvg20 };
}

/**
 * 0-3 km storm relative helicity (m²/s²) using the Bunkers right-moving storm.
 * `levels` are {z: m above ground, u, v: m/s} from the surface upward.
 */
export function helicity(levels) {
  if (levels.length < 3 || levels[levels.length - 1].z < 5500) return null;
  const at = (z) => {
    let k = 1;
    while (k < levels.length - 1 && levels[k].z < z) k++;
    const a = levels[k - 1], b = levels[k];
    const f = Math.max(0, Math.min(1, (z - a.z) / (b.z - a.z)));
    return { u: a.u + (b.u - a.u) * f, v: a.v + (b.v - a.v) * f };
  };
  const mean = (from, to, step) => {
    let u = 0, v = 0, n = 0;
    for (let z = from; z <= to; z += step) { const w = at(z); u += w.u; v += w.v; n++; }
    return { u: u / n, v: v / n };
  };
  const all = mean(0, 6000, 250), low = mean(0, 500, 100), high = mean(5500, 6000, 100);
  const du = high.u - low.u, dv = high.v - low.v, len = Math.hypot(du, dv) || 1;
  const storm = { u: all.u + (7.5 * dv) / len, v: all.v - (7.5 * du) / len };
  let srh = 0, prev = at(0);
  for (let z = 100; z <= 3000; z += 100) {
    const w = at(z);
    srh += (w.u - storm.u) * (prev.v - storm.v) - (prev.u - storm.u) * (w.v - storm.v);
    prev = w;
  }
  return srh;
}

/** County name for a point, from [[name, rings], ...] polygons. */
export function countyAt(counties, lat, lon) {
  for (const c of counties) {
    const [name, rings] = c;
    const box = c.box ??= rings.flat().reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)],
      [180, 90, -180, -90]);
    if (lon < box[0] || lon > box[2] || lat < box[1] || lat > box[3]) continue;
    let inside = false;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    if (inside) return name;
  }
  return null;
}
