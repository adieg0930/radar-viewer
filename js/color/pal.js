// Colour tables: GRLevelX style .pal files and AWIPS .cmap XML.
const rgb = (a, i) => [a[i], a[i + 1], a[i + 2]];

export function parsePal(text) {
  const t = { stops: [], units: '', scale: null, even: false, end: null, offset: 0, rf: [119, 0, 125, 255], nd: null };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, '').trim();
    const m = /^([A-Za-z0-9]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'units') { t.units = m[2].trim(); continue; }
    const n = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (key === 'scale') t.scale = n[0];
    else if (key === 'even') t.even = n[0] === 1;
    else if (key === 'end') t.end = Number.isFinite(n[0]) ? n[0] : null;
    else if (key === 'offset') t.offset = n[0] || 0;
    else if (key === 'rf') t.rf = [...rgb(n, 0), n[3] ?? 255];
    else if (key === 'nd') t.nd = [...rgb(n, 0), n[3] ?? 255];
    else if (['color', 'color4', 'solidcolor', 'solidcolor4'].includes(key)) {
      const alpha = key.endsWith('4');
      const w = alpha ? 4 : 3;
      if (n.length < 1 + w || n.some(Number.isNaN)) continue;
      const c1 = [...rgb(n, 1), alpha ? n[4] : 255];
      const c2 = n.length >= 1 + 2 * w ? [...rgb(n, 1 + w), alpha ? n[8] : 255] : null;
      t.stops.push({ v: n[0], c1, c2, solid: key.startsWith('solid') });
    }
  }
  if (!t.stops.length) throw new Error('No "Color:" lines found in color table');
  t.stops.sort((a, b) => a.v - b.v);
  return t;
}

/** AWIPS colormap XML: evenly spaced colours with 0..1 components, stretched over [min, max]. */
export function parseCmap(text, min, max) {
  const colors = [...text.matchAll(/<color\b([^>]*?)\/?>/gi)].map(([, attrs]) => {
    const get = (k, d) => {
      const m = new RegExp(`\\b${k}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
      return Math.round((m ? Number(m[1]) : d) * 255);
    };
    return [get('r', 0), get('g', 0), get('b', 0), get('a', 1)];
  });
  if (!colors.length) throw new Error('No <color> entries found in colormap');
  const step = (max - min) / colors.length;
  return {
    stops: colors.map((c, i) => ({ v: min + i * step, c1: c, c2: null, solid: true })),
    units: '', scale: 1, offset: 0, rf: [119, 0, 125, 255], nd: null, max,
  };
}

/** Colour at value v (in table units), or null when below the table. */
export function colorAt(table, v) {
  const s = table.stops;
  if (v < s[0].v) return null;
  let i = 0;
  while (i + 1 < s.length && s[i + 1].v <= v) i++;
  const a = s[i], next = s[i + 1];
  if (a.solid || !next) return !next && a.c2 ? a.c2 : a.c1;
  const to = a.c2 || next.c1;
  const f = (v - a.v) / (next.v - a.v || 1);
  return a.c1.map((c, k) => Math.round(c + (to[k] - c) * f));
}

export const LUT_SIZE = 2048;

const MAX_BREAKS = 32; // the size of the shaders' list

/** Where value v falls along a lookup (0 to 1), or -1 below it. Same rule as the shaders. */
export function lutPosition({ min, max, breaks, blocks }, v) {
  if (!blocks) return v < min ? -1 : Math.min(1, (v - min) / (max - min));
  v += Math.abs(v) * 1e-6;
  if (v < breaks[0]) return -1;
  let k = 0;
  while (k + 1 < blocks && breaks[k + 1] <= v) k++;
  const f = k + 1 < breaks.length ? (v - breaks[k]) / (breaks[k + 1] - breaks[k]) : 0.5;
  // kept inside its own step, so a value right on an edge never picks the colour below it
  const edge = blocks / LUT_SIZE;
  return (k + Math.max(edge, Math.min(1 - edge, f))) / blocks;
}

/** An "Even: 1" table: every step gets the same width, so log-like scales keep their detail. */
function buildEven(table) {
  const s = table.stops, blocks = s.length;
  const breaks = s.map((stop) => stop.v);
  if (table.end !== null) breaks.push(table.end);
  const lut = new Uint8Array(LUT_SIZE * 4);
  for (let i = 0; i < LUT_SIZE; i++) {
    const at = ((i + 0.5) / LUT_SIZE) * blocks, k = Math.floor(at);
    const a = s[k], to = a.solid ? null : a.c2 || s[k + 1]?.c1;
    lut.set(to ? a.c1.map((c, j) => Math.round(c + (to[j] - c) * (at - k))) : a.c1, i * 4);
  }
  return { lut, min: breaks[0], max: breaks[breaks.length - 1], breaks, blocks };
}

/** Bake a table into an RGBA lookup over [min, max] table units. */
export function buildLut(table) {
  const s = table.stops;
  if (table.even && s.length < MAX_BREAKS) return buildEven(table);
  const min = s[0].v;
  let max = table.max ?? s[s.length - 1].v;
  if (table.max === undefined) max += s.length > 1 ? (max - s[s.length - 2].v) * 0.25 : 1;
  const lut = new Uint8Array(LUT_SIZE * 4);
  for (let i = 0; i < LUT_SIZE; i++) {
    const c = colorAt(table, min + ((i + 0.5) / LUT_SIZE) * (max - min));
    if (c) lut.set(c, i * 4);
  }
  return { lut, min, max };
}

/** Factor that converts native data units into the table's units. */
export function unitFactor(table, kind) {
  if (table.scale) return table.scale;
  const u = table.units.toUpperCase();
  if (kind === 'VEL' || kind === 'SW') {
    if (/^(KT|KTS|KNOTS)$/.test(u)) return 1.943844;
    if (u === 'MPH') return 2.236936;
    if (u === 'KMH' || u === 'KM/H') return 3.6;
    return u ? 1 : 1.943844;
  }
  if (kind === 'RHO' && table.stops[table.stops.length - 1].v > 2) return 100;
  return 1;
}
